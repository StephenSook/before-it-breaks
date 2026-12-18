use crate::*;
use bib_core::types::{Refused, RefusedKind};
use oxc::ast::{AstKind, ast::Expression};

pub(crate) fn no(code: RefusalId, message: impl Into<String>) -> RepairOutcome {
    RepairOutcome::Refused(Refused {
        kind: RefusedKind::Refused,
        code,
        message: message.into(),
    })
}

pub(crate) fn bad_file() -> RepairOutcome {
    no(
        RefusalId::X12,
        "We read JavaScript and TypeScript only. This file was not checked.",
    )
}

pub(crate) fn unsupported() -> RepairOutcome {
    no(
        RefusalId::X5,
        "We have not built a repair for this use of the answer. We did not change it.",
    )
}

pub(crate) fn unmatched(f: &CallFacts, level: Level) -> RepairOutcome {
    use bib_core::types::CallFactsCaller as Caller;
    if level == Level::Cheap
        && matches!(f.call.which, Endpoint::V4 | Endpoint::V7)
        && matches!(f.reads.total, Total::Number | Total::GuardedFallback)
    {
        return no(
            RefusalId::X5,
            "The filter parent = null can miss items with no epic. Count the items on each page instead.",
        );
    }
    let why = if f.r#loop.kind != LoopKind::None {
        "reads pages in a loop. The loop may stop after a set number of pages, or we cannot tell how it selects the next page. We only repair loops that read to the last page."
    } else if f.already_moved.is_some() {
        if f.call.family == Family::Search {
            "needs a count. We could not match the JQL to this use of the answer. Keep the JQL in the call."
        } else {
            "needs a count. We could not match the board, sprint or epic and its filters to a count call."
        }
    } else if f.call.family == Family::WorkflowSearch {
        if !f.params.expand.is_empty() {
            "uses expand on a workflow search. We cannot match the extra fields to the new workflow format."
        } else {
            "reads workflows. We cannot keep both the global filter and the old workflow fields for this use."
        }
    } else if f.params.max_results.value == Some(0.into()) {
        "asks for zero rows. We can replace this request only when the answer is used for a count or a zero check."
    } else if f.caller == Caller::Fetch {
        "uses fetch. We cannot reuse this address and its options for each page. Keep the Jira path separate from the host."
    } else if f.caller == Caller::Wrapper {
        "calls a helper. We can follow only a direct path to a helper that returns the JSON unchanged."
    } else if f.params.max_results.kind == MaxKind::FromCaller {
        "sets maxResults at run time. We cannot keep the requested page size with this request."
    } else if f.reads.body_escapes != Escape::No {
        "passes the page on. We cannot rebuild the old page for this request. Return only the fields the caller needs."
    } else if f.reads.total != Total::No {
        "uses total. We cannot match the count to this request. Keep the filter and page size on the same call."
    } else {
        "reads a page. We cannot keep the same fields and page size here. Put the Jira path directly in the call."
    };
    no(RefusalId::X5, format!("Line {} {why}", f.line))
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
                let matches = match needs::imported(p, files, i) {
                    Some((path, name)) => path == entry.file && name == entry.r#fn,
                    None => file.path == entry.file && i.name.as_str() == entry.r#fn,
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
    let search = f.call.family == Family::Search;
    let refusal = &f.refusal_facts;
    if f.r#loop.kind == LoopKind::Parallel {
        return Some(no(
            RefusalId::X3,
            "This code reads several pages at once. The new call gives each page only after the one before. A repair would be slower, so you decide. We did not change it.",
        ));
    }
    if f.r#loop.kind != LoopKind::None && params.start_at.kind == StartKind::FromCaller {
        return Some(no(
            RefusalId::X1,
            format!(
                "Other code can ask this function for any page by number. The new call can only go forward, one page at a time. We did not change it. Change the callers first: {}.",
                callers(files, entry)
            ),
        ));
    }
    if (f.r#loop.kind != LoopKind::None || refusal.connect_sign_in)
        && let Some(n) = &params.start_at.value
    {
        return Some(no(
            RefusalId::X2,
            format!("This code jumps to item {n}. The new call cannot jump. We did not change it."),
        ));
    }
    if search && f.already_moved.is_some() && params.jql.kind == JqlKind::None {
        return Some(no(
            RefusalId::X6,
            "We could not find the JQL here. Keep the JQL in the call so we can count the same list.",
        ));
    }
    if search && (params.jql.bounded == Bounded::No || params.jql.kind == JqlKind::None) {
        return Some(no(
            RefusalId::X6,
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
            RefusalId::X7,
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
            RefusalId::X8,
            format!(
                "The new call gives less of this data ({field}). A repair could lose some without an error. We did not change it."
            ),
        ));
    }
    if refusal.writes_then_searches {
        return Some(no(
            RefusalId::X9,
            "This code changes an item and then searches for it. The new call may not show the change yet. Use `reconcileIssues` with the item's id. We did not change it.",
        ));
    }
    if refusal.also_data_center {
        return Some(no(
            RefusalId::X10,
            "This code also runs on Data Center, where the old call is the right one. We changed nothing. Split the Cloud path first.",
        ));
    }
    if refusal.connect_sign_in {
        return Some(no(
            RefusalId::X11,
            "This app signs in the Connect way. One developer reported a 403 on the new call there. We could not test it, so we did not change it.",
        ));
    }
    if let Some(part) = f
        .unread
        .iter()
        .find_map(|s| s.strip_prefix("response."))
        .or_else(|| {
            params.expand.iter().map(String::as_str).find(|s| {
                matches!(*s, "names" | "schema" | "warningMessages")
                    && (f.reads.body_escapes != Escape::No || !f.unread.is_empty())
            })
        })
    {
        return Some(no(
            RefusalId::X8,
            format!(
                "The new call cannot keep {part} on line {}. We did not change it.",
                f.line
            ),
        ));
    }
    if let Some(at) = f.unread.first()
        && !recipes::can_wrap(f)
    {
        if f.r#loop.kind != LoopKind::None {
            return Some(no(
                RefusalId::X5,
                format!(
                    "Line {} reads pages in a loop. We could not trace the use of the page at {at}.",
                    f.line
                ),
            ));
        }
        return Some(no(
            RefusalId::X5,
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
