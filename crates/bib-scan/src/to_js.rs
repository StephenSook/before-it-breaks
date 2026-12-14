use crate::{
    SourceFile,
    edit::{self, Edit},
    parse,
};
use oxc::{
    allocator::Allocator,
    ast::{AstKind, ast::Expression},
    codegen::Codegen,
    parser::Parser,
    semantic::SemanticBuilder,
    span::Span,
    transformer::{JsxRuntime, TransformOptions, Transformer},
};
use std::path::Path;

/// Keep source names for the box's entry point. Make local module names exact
/// so the loader never has to guess a suffix. A broken graph gives no program.
pub fn to_js(files: &[SourceFile]) -> Vec<SourceFile> {
    let mut out = vec![];
    for file in files {
        if file.path.ends_with(".json") {
            out.push(file.clone());
            continue;
        }
        if parse::source_type(file).is_none() {
            continue;
        }
        let Some(text) = compile(files, file) else {
            return vec![];
        };
        out.push(SourceFile {
            path: file.path.clone(),
            text,
        });
    }
    out
}

pub(crate) fn resolve<'a>(
    files: &'a [SourceFile],
    from: &str,
    spec: &str,
) -> Option<(String, &'a str)> {
    if !spec.starts_with('.') {
        return None;
    }
    let mut parts: Vec<_> = from.split('/').collect();
    parts.pop();
    for part in spec.split('/') {
        match part {
            "." | "" => {}
            ".." => {
                parts.pop()?;
            }
            _ => parts.push(part),
        }
    }
    let path = parts.join("/");
    let suffixes = [
        "",
        ".js",
        ".mjs",
        ".cjs",
        ".ts",
        ".tsx",
        ".jsx",
        ".mts",
        ".cts",
        ".json",
        "/index.js",
        "/index.ts",
        "/index.tsx",
        "/index.jsx",
    ];
    for suffix in suffixes {
        let target = format!("{path}{suffix}");
        if let Some(f) = files.iter().find(|f| f.path == target) {
            return Some((format!("{spec}{suffix}"), &f.path));
        }
    }
    let (base, ext) = path.rsplit_once('.')?;
    let ext = match ext {
        "js" => "ts",
        "mjs" => "mts",
        "cjs" => "cts",
        "jsx" => "tsx",
        _ => return None,
    };
    let target = format!("{base}.{ext}");
    let f = files.iter().find(|f| f.path == target)?;
    Some((format!("{}.{ext}", spec.rsplit_once('.')?.0), &f.path))
}

fn compile(files: &[SourceFile], file: &SourceFile) -> Option<String> {
    let source = parse::with_file(file, |p| {
        let mut edits = vec![];
        for n in p.sem.nodes().iter() {
            let s = match n.kind() {
                AstKind::ImportDeclaration(d) => &d.source,
                AstKind::ExportAllDeclaration(d) => &d.source,
                AstKind::ExportFromDeclaration(d) => &d.source,
                AstKind::ImportExpression(d) if let Expression::StringLiteral(s) = &d.source => {
                    s.as_ref()
                }
                _ => continue,
            };
            if let Some(spec) = s.value.as_str()
                && let Some((text, _)) = resolve(files, &file.path, spec)
                && text != spec
            {
                edits.push(Edit {
                    span: Span::new(s.span.start + 1, s.span.end - 1),
                    text,
                });
            }
        }
        edit::apply(&file.text, edits)
    })??;
    let arena = Allocator::default();
    let parsed = Parser::new(&arena, &source, parse::source_type(file)?).parse();
    if parsed.fatal_error || !parsed.diagnostics.is_empty() {
        return None;
    }
    let mut ast = parsed.program;
    let built = SemanticBuilder::new().with_enum_eval(true).build(&ast);
    let mut options = TransformOptions::default();
    options.jsx.runtime = JsxRuntime::Classic;
    let done = Transformer::new(&arena, Path::new(&file.path), &options)
        .build_with_scoping(built.semantic.into_scoping(), &mut ast);
    if !done.diagnostics.is_empty() {
        return None;
    }
    Some(Codegen::new().build(&ast).code)
}
