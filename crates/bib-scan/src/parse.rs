use crate::{FileIssue, SourceFile};
use oxc::{
    allocator::Allocator,
    ast::{AstKind, ast::*},
    parser::Parser,
    semantic::{Semantic, SemanticBuilder, SymbolId},
    span::{SourceType, Span},
};

pub(crate) const NOT_CODE: &str = "X12: We read JavaScript and TypeScript only.";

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
    if text.len() > crate::FILE_BYTES {
        return false;
    }
    // Count operations between statement boundaries, including line breaks:
    // e.g. "new new ..." and "a +\nb + ..." don't need nested parentheses.
    // Remember the enclosing chain. Sibling arguments or object properties
    // are shallow, but repeated calls such as f(a,b)(c,d) keep nesting.
    let mut enclosing = Vec::new();
    let mut operations = 0;
    let mut unary = 0;
    // Ignore comment decorations, but never let a URL or a quoted
    // comment marker hide code later on the same line.
    let mut comment = false;
    let bytes = text
        .split_inclusive('\n')
        .filter(|line| {
            let line = line.trim();
            if comment || line.starts_with("/*") {
                if let Some((_, tail)) = line.split_once("*/") {
                    comment = false;
                    return !tail.trim().is_empty();
                }
                comment = true;
                if line.starts_with(['*', '/']) {
                    return false;
                }
            }
            !(line.starts_with("//") || line.starts_with("---") && line.ends_with("----"))
        })
        .flat_map(str::bytes);
    let mut word = String::new();
    let mut prev = b' ';
    let mut last = b' ';
    for b in bytes {
        if b.is_ascii_alphabetic() || b == b'_' || b == b'$' {
            prev = b;
            last = b;
            if word.len() < 16 {
                word.push(b as char);
            }
            continue;
        }
        // New declarations within a function are siblings too.
        if matches!(
            word.as_str(),
            "export"
                | "function"
                | "const"
                | "var"
                | "let"
                | "class"
                | "interface"
                | "return"
                | "throw"
        ) {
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
                // Starting another statement block does not extend the
                // previous if or method. An object operand still can.
                let block = b == b'{' && matches!(last, b')' | b'>');
                enclosing.push((operations, unary, block));
                (operations, unary) = (0, 0);
            }
            b')' | b'}' | b']' => {
                if let Some((ops, words, block)) = enclosing.pop() {
                    (operations, unary) = if block { (0, 0) } else { (ops, words) };
                }
            }
            b';' | b',' => (operations, unary) = (0, 0),
            // A JSX end tag or self-closing tag finishes one child.
            b'/' if prev == b'<' => (operations, unary) = (0, 0),
            b'>' if prev == b'/' => {
                (operations, unary) = (0, 0);
            }
            b'.' | b'?' | b'!' | b'+' | b'-' | b'~' | b'=' | b'*' | b'&' | b'|' | b'<' | b'>'
            | b'/' | b'^' | b'%' | b':' => operations += 1,
            _ => {}
        }
        prev = b;
        if !b.is_ascii_whitespace() {
            last = b;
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
    pub fn is_test(&self) -> bool {
        let path = self.file.path.to_ascii_lowercase();
        let mut parts = path.rsplit(['/', '\\']);
        let stem = parts
            .next()
            .and_then(|s| s.rsplit_once('.'))
            .map_or("", |(s, _)| s);
        if matches!(stem.rsplit('.').next(), Some("test" | "spec" | "e2e"))
            || parts.any(|part| {
                matches!(
                    part,
                    "test" | "tests" | "__tests__" | "__mocks__" | "fixtures" | "e2e" | "cypress"
                )
            })
        {
            return true;
        }
        // A pasted file may have lost its name. Look for test definitions,
        // never a word in a comment, a string or a regular expression test.
        self.sem.nodes().iter().any(|n| match n.kind() {
            AstKind::ImportDeclaration(d) => matches!(
                d.source.value.as_str(),
                Some("vitest" | "node:test" | "@jest/globals" | "mocha" | "@playwright/test")
            ),
            AstKind::CallExpression(c)
                if let Expression::Identifier(i) = &c.callee
                    && matches!(i.name.as_str(), "it" | "test" | "describe")
                    && self.symbol(i).is_none()
                    && matches!(
                        c.arguments.first(),
                        Some(Argument::StringLiteral(_) | Argument::TemplateLiteral(_))
                    )
                    && matches!(
                        c.arguments.last(),
                        Some(
                            Argument::ArrowFunctionExpression(_) | Argument::FunctionExpression(_)
                        )
                    ) =>
            {
                true
            }
            _ => false,
        })
    }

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

    /// Only a named value import is the Forge tag. A local helper called
    /// "route" can append a query that is invisible in the template.
    pub fn is_forge_route(&self, tag: &Expression<'_>) -> bool {
        let Expression::Identifier(id) = tag.get_inner_expression() else {
            return false;
        };
        let Some(AstKind::ImportSpecifier(spec)) = self.decl(id) else {
            return false;
        };
        spec.imported.name() == "route"
            && spec.import_kind == ImportOrExportKind::Value
            && matches!(self.sem.nodes().parent_kind(spec.node_id.get()),
                AstKind::ImportDeclaration(d) if d.source.value == "@forge/api"
                    && d.import_kind == ImportOrExportKind::Value)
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
    read_file(file, run).ok()
}

pub(crate) fn read_file<T>(
    file: &SourceFile,
    run: impl FnOnce(&Parsed<'_>) -> T,
) -> Result<T, (FileIssue, String)> {
    let kind = source_type(file).ok_or_else(|| (FileIssue::Skipped, NOT_CODE.into()))?;
    if !within_limits(&file.text) {
        return Err((
            FileIssue::CutShort,
            "X12: The code nests too deep to read.".into(),
        ));
    }
    let broken = |error: &oxc::diagnostics::OxcDiagnostic| {
        let at = error
            .labels
            .iter()
            .map(|s| s.offset())
            .max()
            .unwrap_or_default();
        let line = 1 + file
            .text
            .bytes()
            .take(at as usize)
            .filter(|&b| b == b'\n')
            .count();
        (
            FileIssue::Failed,
            format!("X12: The code is broken at line {line}."),
        )
    };
    let arena = Allocator::default();
    let result = Parser::new(&arena, &file.text, kind).parse();
    if let Some(error) = result.diagnostics.first() {
        return Err(broken(error));
    }
    if result.fatal_error {
        return Err((
            FileIssue::Failed,
            format!(
                "X12: The code is incomplete on line {}.",
                file.text.lines().count().max(1)
            ),
        ));
    }
    let built = SemanticBuilder::new()
        .with_build_nodes(true)
        .with_check_syntax_error(true)
        .build(&result.program);
    if let Some(error) = built.diagnostics.first() {
        return Err(broken(error));
    }
    let mut starts = vec![0];
    starts.extend(file.text.match_indices('\n').map(|(i, _)| i as u32 + 1));
    Ok(run(&Parsed {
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
    for prefix in [
        "const url='https://example.org';",
        "const start='/*';",
        "/* end */",
    ] {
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
