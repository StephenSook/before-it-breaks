use crate::*;
use oxc::ast::{AstKind, ast::Expression};

pub(crate) fn no(code: &str, message: impl Into<String>) -> RepairOutcome {
    RepairOutcome::Refused {
        code: code.into(),
        message: message.into(),
    }
}

pub(crate) fn bad_file() -> RepairOutcome {
    no(
        "X12",
        "We read JavaScript and TypeScript only. This file was not checked.",
    )
}

pub(crate) fn unsupported() -> RepairOutcome {
    no(
        "X5",
        "We have not built a repair for this use of the answer. We did not change it.",
    )
}

fn resolves(from: &str, spec: &str, target: &str) -> bool {
    if !spec.starts_with('.') {
        return false;
    }
    let mut parts: Vec<_> = from.split('/').collect();
    parts.pop();
    for part in spec.split('/') {
        match part {
            "." => {}
            ".." => {
                parts.pop();
            }
            _ => parts.push(part),
        }
    }
    let path = parts.join("/");
    path == target
        || target.rsplit_once('.').is_some_and(|(stem, _)| {
            stem == path || stem == format!("{path}/index") || path == format!("{stem}.js")
        })
}

fn callers(files: &[SourceFile], entry: &EntryPoint) -> String {
    let mut locations = Vec::new();
    for file in files {
        parse::with_file(file, |p| {
            let nodes = p.sem.nodes();
            for n in nodes.iter() {
                let AstKind::CallExpression(c) = n.kind() else {
                    continue;
                };
                let Expression::Identifier(i) = c.callee.get_inner_expression() else {
                    continue;
                };
                let matches=match p.decl(i){
                    Some(AstKind::ImportSpecifier(s)) if s.imported.name().as_str()==entry.r#fn=>
                      nodes.ancestor_kinds(s.node_id.get()).any(|a|matches!(a,AstKind::ImportDeclaration(d) if resolves(&file.path,d.source.value.as_str().unwrap_or_default(),&entry.file))),
                    _=>file.path==entry.file && i.name.as_str()==entry.r#fn
                };
                if matches {
                    locations.push((file.path.as_str(), p.line(c.span.start)));
                }
            }
        });
    }
    locations.sort();
    locations.dedup();
    if locations.is_empty() {
        return entry.r#fn.clone();
    }
    locations
        .iter()
        .map(|(path, line)| format!("{path}:{line}"))
        .collect::<Vec<_>>()
        .join(", ")
}

pub(crate) fn check(
    files: &[SourceFile],
    f: &CallFacts,
    entry: &EntryPoint,
) -> Option<RepairOutcome> {
    let params = &f.params;
    let search = f.call.family == "search";
    let refusal = &f.refusal_facts;
    if f.r#loop.kind == "parallel" {
        return Some(no(
            "X3",
            "This code reads several pages at once. The new call gives each page only after the one before. A repair would be slower, so you decide. We did not change it.",
        ));
    }
    if params.start_at.kind == "from-caller" {
        return Some(no(
            "X1",
            format!(
                "Other code can ask this function for any page by number. The new call can only go forward, one page at a time. We did not change it. Change the callers first: {}.",
                callers(files, entry)
            ),
        ));
    }
    if let Some(n) = params.start_at.value {
        return Some(no(
            "X2",
            format!("This code jumps to item {n}. The new call cannot jump. We did not change it."),
        ));
    }
    if f.route == "not-readable" {
        return Some(no(
            "X4",
            format!(
                "We could not read the address of this call ({}:{}). We did not check it and did not change it.",
                f.file, f.line
            ),
        ));
    }
    if search && (params.jql.bounded.as_deref() == Some("no") || params.jql.kind == "none") {
        return Some(no(
            "X6",
            "This search has no limit, for example only ORDER BY. The new call refuses it. Add a filter, then scan again.",
        ));
    }
    if search
        && matches!(
            params.validate_query.as_deref(),
            Some("none" | "warn" | "false")
        )
    {
        return Some(no(
            "X7",
            "This code accepts broken queries on purpose. The new call does not have that setting. We did not change it.",
        ));
    }
    if search
        && let Some(field) = params
            .expand
            .iter()
            .map(String::as_str)
            .chain(f.reads.field_paths.iter().flat_map(|s| s.split('.')))
            .find(|s| {
                matches!(
                    *s,
                    "transitions"
                        | "operations"
                        | "editmeta"
                        | "versionedRepresentations"
                        | "comment"
                        | "comments"
                        | "changelog"
                        | "history"
                        | "histories"
                )
            })
    {
        return Some(no(
            "X8",
            format!(
                "The new call gives less of this data ({field}). A repair could lose some without an error. We did not change it."
            ),
        ));
    }
    if refusal.writes_then_searches {
        return Some(no(
            "X9",
            "This code changes an item and then searches for it. The new call may not show the change yet. Use `reconcileIssues` with the item's id. We did not change it.",
        ));
    }
    if refusal.also_data_center {
        return Some(no(
            "X10",
            "This code also runs on Data Center, where the old call is the right one. We changed nothing. Split the Cloud path first.",
        ));
    }
    if refusal.connect_sign_in {
        return Some(no(
            "X11",
            "This app signs in the Connect way. One developer reported a 403 on the new call there. We could not test it, so we did not change it.",
        ));
    }
    if let Some(at) = f.unread.first() {
        return Some(no(
            "X5",
            format!(
                "The whole answer is passed on from here ({at}). We cannot see which parts are used. We did not change it."
            ),
        ));
    }
    None
}

#[test]
fn accepts_a_known_page() {
    let cat =
        serde_json::from_str(include_str!("../../../packages/catalogue/data/core.json")).unwrap();
    let files = [SourceFile {
        path: "a.ts".into(),
        text: "requestJira('/rest/agile/1.0/sprint/1/issue');".into(),
    }];
    let r = scan(&files, &cat);
    let f = &r.calls[0];
    assert!(check(&files, f, &r.entries[&f.id]).is_none());
}
