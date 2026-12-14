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
    let (mut depth, mut chain) = (0usize, 0usize);
    for b in text.bytes() {
        match b {
            b'(' | b'{' | b'[' => depth += 1,
            b')' | b'}' | b']' => depth = depth.saturating_sub(1),
            b';' | b'\n' => chain = 0,
            b'.' | b'?' | b'!' | b'+' | b'-' | b'~' | b'=' | b'*' | b'&' | b'|' | b'<' | b'>'
            | b'/' | b'^' | b'%' => chain += 1,
            _ => {}
        }
        if depth > 64 || chain > 192 {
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
