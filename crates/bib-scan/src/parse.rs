use crate::SourceFile;
use oxc::{
    allocator::Allocator,
    ast::{AstKind, ast::*},
    parser::Parser,
    semantic::{Semantic, SemanticBuilder, SymbolId},
    span::{SourceType, Span},
};

pub(crate) fn is_manifest(file: &SourceFile) -> bool {
    matches!(
        file.path.rsplit('/').next(),
        Some("manifest.yml" | "manifest.yaml")
    )
}

pub(crate) fn source_type(file: &SourceFile) -> Option<SourceType> {
    let ext = file.path.rsplit_once('.')?.1;
    if !matches!(
        ext,
        "js" | "jsx" | "mjs" | "cjs" | "ts" | "tsx" | "mts" | "cts"
    ) {
        return None;
    }
    let kind = SourceType::from_path(&file.path).ok()?;
    Some(if ext == "js" {
        kind.with_jsx(true)
    } else {
        kind
    })
}

// Bound nesting before entering either recursive pass. Reject ambiguous deep input.
pub(crate) fn within_limits(text: &str) -> bool {
    if text.len() > 204_800 {
        return false;
    }
    // Count operations between statement boundaries, including line breaks:
    // e.g. "new new ..." and "a +\nb + ..." don't need nested parentheses.
    // Remember the enclosing chain. Sibling arguments or object properties
    // are shallow, but repeated calls such as f(a,b)(c,d) keep nesting.
    let mut enclosing = Vec::new();
    let mut operations = 0;
    let mut unary = 0;
    // Count punctuation even inside comments and literals. Only the full
    // parser can decide whether a slash starts a comment, string or regex.
    // Ignore only decorative rule lines. Their hyphens cannot be operators.
    let bytes = text
        .split_inclusive('\n')
        .filter(|line| {
            !line.trim().strip_prefix("//").is_some_and(|s| {
                s.trim()
                    .bytes()
                    .all(|b| matches!(b, b'-' | b'=' | b'/' | b'*'))
            })
        })
        .flat_map(str::bytes);
    let mut word = String::new();
    for b in bytes {
        if b.is_ascii_alphabetic() || b == b'_' || b == b'$' {
            if word.len() < 16 {
                word.push(b as char);
            }
            continue;
        }
        // Consecutive top-level declarations do not nest, even without semicolons.
        if enclosing.is_empty()
            && matches!(
                word.as_str(),
                "export" | "function" | "const" | "var" | "let" | "class" | "interface"
            )
        {
            (operations, unary) = (0, 0);
        }
        if matches!(
            word.as_str(),
            "new"
                | "void"
                | "typeof"
                | "delete"
                | "await"
                | "yield"
                | "keyof"
                | "readonly"
                | "if"
                | "while"
                | "for"
                | "do"
                | "as"
                | "satisfies"
                | "infer"
                | "extends"
                | "using"
                | "in"
                | "instanceof"
        ) {
            unary += 1;
        }
        word.clear();
        match b {
            b'(' | b'{' | b'[' => {
                operations += 1;
                enclosing.push((operations, unary));
            }
            b')' | b'}' | b']' => {
                if let Some(chain) = enclosing.pop() {
                    (operations, unary) = chain;
                }
            }
            b';' | b',' => {
                (operations, unary) = enclosing.last().copied().unwrap_or_default();
            }
            b'.' | b'?' | b'!' | b'+' | b'-' | b'~' | b'=' | b'*' | b'&' | b'|' | b'<' | b'>'
            | b'/' | b'^' | b'%' | b':' => operations += 1,
            _ => {}
        }
        if enclosing.len() > 48 || operations > 192 || unary > 48 {
            return false;
        }
    }
    true
}

pub(crate) struct Parsed<'a> {
    pub file: &'a SourceFile,
    pub sem: Semantic<'a>,
    starts: Vec<u32>,
}
impl<'a> Parsed<'a> {
    pub fn src(&self, s: Span) -> &'a str {
        s.source_text(&self.file.text)
    }
    pub fn line(&self, at: u32) -> usize {
        self.starts.partition_point(|s| *s <= at)
    }
    pub fn symbol(&self, id: &IdentifierReference<'_>) -> Option<SymbolId> {
        self.sem
            .scoping()
            .get_reference(id.reference_id.get()?)
            .symbol_id()
    }
    pub fn decl(&self, id: &IdentifierReference<'_>) -> Option<AstKind<'a>> {
        Some(self.sem.symbol_declaration(self.symbol(id)?).kind())
    }
    pub fn resolve(&self, mut expr: &'a Expression<'a>) -> &'a Expression<'a> {
        for _ in 0..8 {
            let Expression::Identifier(i) = expr.get_inner_expression() else {
                break;
            };
            let Some(AstKind::VariableDeclarator(v)) = self.decl(i) else {
                break;
            };
            if v.id.get_identifier_name().is_none()
                || self
                    .symbol(i)
                    .is_none_or(|s| self.sem.scoping().symbol_is_mutated(s))
            {
                break;
            }
            let Some(value) = &v.init else { break };
            expr = value;
        }
        expr.get_inner_expression()
    }
}

pub(crate) fn with_file<T>(file: &SourceFile, run: impl FnOnce(&Parsed<'_>) -> T) -> Option<T> {
    let kind = source_type(file)?;
    if !within_limits(&file.text) {
        return None;
    }
    let arena = Allocator::default();
    let result = Parser::new(&arena, &file.text, kind).parse();
    if result.fatal_error || !result.diagnostics.is_empty() {
        return None;
    }
    let built = SemanticBuilder::new()
        .with_build_nodes(true)
        .with_check_syntax_error(true)
        .build(&result.program);
    if !built.diagnostics.is_empty() {
        return None;
    }
    let mut starts = vec![0];
    starts.extend(file.text.match_indices('\n').map(|(i, _)| i as u32 + 1));
    Some(run(&Parsed {
        file,
        sem: built.semantic,
        starts,
    }))
}

#[test]
fn reject_recursive_syntax_before_parsing() {
    assert!(within_limits("new Date().getTime();"));
    assert!(within_limits(
        &"export function f() {return a.b;}\n".repeat(200)
    ));
    let fields = (0..300)
        .map(|n| format!("k{n}: box.val({n}),"))
        .collect::<String>();
    assert!(within_limits(&format!("const report = {{{fields}}};")));
    assert!(!within_limits(&format!("x{}", "(a,b)".repeat(500))));
    // A URL or a comment marker inside a string cannot hide the rest of a line.
    for prefix in ["const url='https://example.org';", "const start='/*';"] {
        assert!(!within_limits(
            &(String::from(prefix) + &"!".repeat(2048) + "x")
        ));
    }
    for fragment in [
        "(\n",
        "new ",
        "void ",
        "!\n",
        "a +\n",
        "().x",
        "if(x)\n",
        "[]",
        "a:\n",
        "a => ",
        "x in ",
        "x instanceof ",
    ] {
        assert!(!within_limits(&fragment.repeat(1000)), "{fragment}");
    }
}
