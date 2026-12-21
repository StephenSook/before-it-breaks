//! All offsets refer to the original UTF-8 bytes, including any BOM.
use crate::{parse::Parsed, *};
use bib_core::types::{HidWhat, Need, Patched, PatchedKind};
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
    literal_address(p, arg, entry)
}

pub(crate) fn literal_address(p: &Parsed<'_>, arg: &Expression<'_>, entry: &Entry) -> Option<Edit> {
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

pub(crate) fn scope(text: &str, missing: &[&str]) -> Option<String> {
    let mut expected = needs::scopes(text)?;
    expected.extend(missing.iter().map(|s| s.to_string()));
    let result = insert_scopes(text, missing)?;
    let mut actual = needs::scopes(&result)?;
    // Inline lists prepend, block lists append. Compare with multiplicity.
    expected.sort_unstable();
    actual.sort_unstable();
    (actual == expected).then_some(result)
}

fn insert_scopes(text: &str, missing: &[&str]) -> Option<String> {
    let nl = newline(text);
    let block = |pad: &str| missing.join(&format!("{nl}{pad}- "));
    let note = if missing == ["read:jira-work"] {
        "# Customers must approve this permission again."
    } else {
        "# Site admins must approve the upgrade."
    };
    let mut result = text.to_string();
    let body = text.trim_start_matches('\u{feff}');
    let mut at = text.len() - body.len();
    let mut permissions = None;
    let mut indent = None;
    for line in body.split_inclusive('\n') {
        let start = at;
        at += line.len();
        let code = line.split('#').next()?.trim_end();
        if code.is_empty() {
            continue;
        }
        let key = code.trim_start();
        let space = &code[..code.len() - key.len()];
        if space.is_empty() {
            if permissions.is_some() {
                break;
            }
            if key.starts_with("permissions:") {
                if key != "permissions:" {
                    return None;
                }
                permissions = Some(at);
            }
            continue;
        }
        if permissions.is_none() || *indent.get_or_insert(space) != space {
            continue;
        }
        let Some(value) = key.strip_prefix("scopes:") else {
            continue;
        };
        if !value.trim().is_empty() {
            let list = value.trim().strip_prefix('[')?.strip_suffix(']')?;
            let comma = if list.trim().is_empty() { "" } else { ", " };
            result.insert_str(start + code.len(), &format!(" {note}"));
            result.insert_str(
                start + code.len() - list.len() - 1,
                &format!("{}{comma}", missing.join(", ")),
            );
        } else {
            let mut pos = start + line.trim_end_matches(['\r', '\n']).len();
            let mut pad = None;
            for item in text[at..].split_inclusive('\n') {
                at += item.len();
                let trimmed = item.trim_start();
                if trimmed.is_empty() || trimmed.starts_with('#') {
                    continue;
                }
                let prefix = &item[..item.len() - trimmed.len()];
                if prefix.len() < space.len() || !trimmed.starts_with("- ") {
                    break;
                }
                pad = Some(prefix);
                pos = at - (item.len() - item.trim_end_matches(['\r', '\n']).len());
            }
            let addition = match pad {
                Some(pad) => format!("{nl}{pad}- {}", block(pad)),
                None => format!("{nl}{space}  - {} {note}", block(&format!("{space}  "))),
            };
            result.insert_str(pos, &addition);
        }
        return Some(result);
    }
    if let Some(at) = permissions {
        let pad = indent.unwrap_or("  ");
        let before = &text[..at];
        let pos = before.strip_suffix(nl).unwrap_or(before).len();
        result.insert_str(
            pos,
            &format!(
                "{nl}{pad}scopes:{nl}{pad}  - {} {note}",
                block(&format!("{pad}  "))
            ),
        );
    } else {
        let pos = text.len() - body.len()
            + if body.starts_with(&format!("---{nl}")) {
                3 + nl.len()
            } else {
                0
            };
        result.insert_str(
            pos,
            &format!(
                "permissions:{nl}  scopes:{nl}    - {} {note}{nl}",
                block("    ")
            ),
        );
    }
    Some(result)
}

pub(crate) fn changes_manifest(before: &[SourceFile], after: &[SourceFile]) -> bool {
    before
        .iter()
        .zip(after)
        .any(|(a, b)| parse::is_manifest(a) && a != b)
}

pub(crate) fn finish(
    files: &[SourceFile],
    new: Vec<SourceFile>,
    catalogue: &Catalogue,
    report: &ScanReport,
    f: &CallFacts,
    level: Level,
    recipe: RecipeId,
) -> RepairOutcome {
    let check = scan(&new, catalogue);
    let unchanged = |c: &CallFacts| (c.file.clone(), c.call.entry_id.clone(), c.call.path.clone());
    if check.files_read != report.files_read
        || (recipe == RecipeId::C1 && check.unreadable.len() != report.unreadable.len())
        || (recipe == RecipeId::C1
            && check
                .report_only
                .iter()
                .map(|c| (&c.file, &c.entry_id))
                .ne(report.report_only.iter().map(|c| (&c.file, &c.entry_id))))
        || check.calls.iter().map(unchanged).ne(report
            .calls
            .iter()
            .filter(|x| x.id != f.id)
            .map(unchanged))
    {
        return refuse::no(
            RefusalId::X12,
            "The changed code did not pass a second scan. We did not change it.",
        );
    }
    let Some(mut diff) = diff::unified(files, &new) else {
        return refuse::no(
            RefusalId::X5,
            "This repair needs more than 40 changed lines or an unreadable file name. We did not change it.",
        );
    };
    let changed_manifest = changes_manifest(files, &new);
    if changed_manifest && recipe != RecipeId::C1 {
        diff.insert_str(
            0,
            "Customers must approve the new permission before the count call can run.\n\n",
        );
    }
    if recipe == RecipeId::C1 {
        let limit = if f.call.entry_id == "GET /wiki/rest/api/content/{id}" {
            " Page and blog post IDs only."
        } else {
            ""
        };
        let scopes = recipes::confluence::missing_scopes(f).join(", ");
        let permission = if changed_manifest {
            format!(
                " The app asks for new permissions ({scopes}). Site admins must approve the upgrade."
            )
        } else if !scopes.is_empty() {
            format!(
                " Add {scopes} to your manifest if missing. For new permissions, site admins must approve the upgrade."
            )
        } else {
            String::new()
        };
        diff.insert_str(0, &format!("NOT PROVEN. Checked on recorded Confluence answers from our test site, not yours.{limit} Missing or invalid v2 fields return 502. The JSON names the field.{permission}\n\n"));
    }
    let mut needs = vec![Need::NotEmpty];
    let holds_total = f.already_moved.is_some()
        || recipe == RecipeId::A11
        || matches!(f.reads.total, Total::Number | Total::GuardedFallback);
    if holds_total && f.params.max_results.value != Some(0.into()) {
        needs.push(Need::TotalOverOnePage);
    }
    if recipe == RecipeId::A11 && f.r#loop.kind != LoopKind::None {
        needs.push(Need::WalkRequestCount);
        diff.insert_str(0, "NOT PROVEN. Each page starts a new walk. Check the result and the extra requests before using this repair.\n\n");
    }
    if recipe == RecipeId::A4
        || (matches!(recipe, RecipeId::A9 | RecipeId::A11) && f.r#loop.kind != LoopKind::None)
    {
        needs.push(Need::TwoPages);
    }
    if recipe == RecipeId::A6 {
        needs.push(Need::ZeroAndSome);
        diff.insert_str(0, "NOT PROVEN. This check needs both an empty result and a result with items. We can test only one input at a time.\n\n");
    }
    if !f.reads.field_paths.is_empty() {
        needs.push(Need::FieldsPresent);
    }
    if recipe == RecipeId::W1 {
        needs.push(Need::ScopeSeen);
        diff.insert_str(0, "NOT PROVEN. This check needs both global and project workflows. The old call returns only global workflows.\n\n");
    }
    let uses_approximate = recipe == RecipeId::A2
        || (matches!(recipe, RecipeId::A11 | RecipeId::A5) && level == Level::Cheap);
    let mut must_catch = vec![];
    // A page length replaced by a count no longer depends on any list item.
    if recipe == RecipeId::C1
        || f.reads.issues == Issues::Items
        || (f.already_moved.is_none() && f.reads.issues == Issues::Length)
        || matches!(recipe, RecipeId::A3 | RecipeId::A6 | RecipeId::A10)
        || (recipe == RecipeId::A11
            && (!uses_approximate || f.params.max_results.value != Some(0.into())))
        || (recipe == RecipeId::A5 && !uses_approximate)
    {
        must_catch.push(HidWhat::Item);
    }
    if uses_approximate {
        must_catch.push(HidWhat::Count);
    }
    RepairOutcome::Patched(Patched {
        kind: PatchedKind::Patched,
        recipe,
        level,
        files: new,
        patch_sha256: hash(&diff),
        diff,
        needs,
        uses_approximate,
        must_catch,
        holds_total,
    })
}
