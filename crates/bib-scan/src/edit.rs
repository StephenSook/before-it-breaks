//! All offsets refer to the original UTF-8 bytes, including any BOM.
use crate::{parse::Parsed, *};
use oxc::{
    ast::{AstKind, ast::*},
    span::{GetSpan, Span},
};

pub(crate) struct Edit {
    pub span: Span,
    pub text: String,
}

pub(crate) fn apply(source: &str, mut edits: Vec<Edit>) -> Option<String> {
    edits.sort_by_key(|e| (e.span.start, e.span.end));
    let mut out = String::new();
    let mut at = 0;
    for e in edits {
        out.push_str(source.get(at..e.span.start as usize)?);
        out.push_str(&e.text);
        at = e.span.end as usize;
    }
    out.push_str(source.get(at..)?);
    Some(out)
}

pub(crate) fn target<'a>(p: &Parsed<'a>, id: &str) -> Option<&'a CallExpression<'a>> {
    p.sem.nodes().iter().find_map(|n| match n.kind() {
        AstKind::CallExpression(c) if calls::id(p, c) == id => Some(c),
        _ => None,
    })
}

// Only edit a literal at the call site. A shared variable could change other requests.
pub(crate) fn address(p: &Parsed<'_>, c: &CallExpression<'_>, entry: &Entry) -> Option<Edit> {
    let arg = c.arguments.first()?.as_expression()?.get_inner_expression();
    let span = match arg {
        Expression::TaggedTemplateExpression(t) => t.quasi.span,
        Expression::TemplateLiteral(_) | Expression::StringLiteral(_) => arg.span(),
        Expression::CallExpression(t) if calls::name(&t.callee) == "assumeTrustedRoute" => {
            t.arguments.first()?.span()
        }
        _ => return None,
    };
    let raw = p.src(span);
    let path = raw.get(1..raw.len().checked_sub(1)?)?.split('?').next()?;
    let next = entry.replacement.as_ref()?;
    if next.method != entry.method {
        return None;
    }
    let mut path_parts = path.split('/');
    let mut vars = std::collections::BTreeMap::new();
    for part in entry.path.split('/') {
        let actual = path_parts.next()?;
        if part.starts_with('{') {
            vars.insert(part, actual);
        } else if part != actual {
            return None;
        }
    }
    if path_parts.next().is_some() {
        return None;
    }
    let new = next
        .path
        .split('/')
        .map(|s| {
            if s.starts_with('{') {
                vars.get(s).copied()
            } else {
                Some(s)
            }
        })
        .collect::<Option<Vec<_>>>()?
        .join("/");
    if new == path {
        return None;
    }
    Some(Edit {
        span: Span::new(span.start + 1, span.start + 1 + path.len() as u32),
        text: new,
    })
}

pub(crate) fn newline(text: &str) -> &'static str {
    if text.contains("\r\n") { "\r\n" } else { "\n" }
}

pub(crate) fn scope(text: &str) -> Option<String> {
    let nl = newline(text);
    let mut inside = false;
    let mut at = 0;
    let mut result = text.to_string();
    let note = "# Customers must approve this permission again.";
    for line in text.split_inclusive('\n') {
        let trim = line.trim();
        if !line.starts_with([' ', '\t']) && !trim.is_empty() && !trim.starts_with('#') {
            inside = trim == "permissions:";
        }
        at += line.len();
        if inside && trim == "scopes:" && line.ends_with('\n') {
            let base = &line[..line.len() - line.trim_start().len()];
            let next = &text[at..];
            let space = &next[..next.len() - next.trim_start_matches(' ').len()];
            let indent = if space.len() > base.len() {
                space.to_string()
            } else {
                format!("{base}  ")
            };
            result.insert_str(at, &format!("{indent}- read:jira-work {note}{nl}"));
            return Some(result);
        }
    }
    if text.lines().any(|s| s.starts_with("permissions:")) {
        return None;
    }
    Some(format!(
        "permissions:{nl}  scopes:{nl}    - read:jira-work {note}{nl}{text}"
    ))
}

pub(crate) fn finish(
    files: &[SourceFile],
    new: Vec<SourceFile>,
    catalogue: &Catalogue,
    report: &ScanReport,
    f: &CallFacts,
    level: Level,
    recipe: &str,
) -> RepairOutcome {
    let check = scan(&new, catalogue);
    let unchanged = |c: &CallFacts| (c.file.clone(), c.call.entry_id.clone(), c.call.path.clone());
    if check.files_read != report.files_read
        || check.calls.iter().map(unchanged).ne(report
            .calls
            .iter()
            .filter(|x| x.id != f.id)
            .map(unchanged))
    {
        return refuse::no(
            "X12",
            "The changed code did not pass a second scan. We did not change it.",
        );
    }
    let Some(diff) = diff::unified(files, &new) else {
        return refuse::no(
            "X5",
            "This repair needs more than 40 changed lines or an unreadable file name. We did not change it.",
        );
    };
    let mut needs = vec!["not-empty".into()];
    if f.reads.total != "no" {
        needs.push("total-over-one-page".into());
    }
    if !f.reads.field_paths.is_empty() {
        needs.push("fields-present".into());
    }
    RepairOutcome::Patched {
        recipe: recipe.into(),
        level,
        files: new,
        patch_sha256: hash(&diff),
        diff,
        needs,
        uses_approximate: recipe == "A2",
    }
}
