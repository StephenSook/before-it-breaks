//! Static analysis and local source edits for Jira apps.
mod calls;
mod diff;
mod edit;
mod entry;
#[cfg(not(target_arch = "wasm32"))]
pub mod folder;
mod needs;
mod parse;
mod recipes;
mod refuse;
mod to_js;
mod untraced;
mod wire;
pub use calls::at_replacement;
pub use to_js::to_js;
pub use wire::run_json;

pub use bib_core::types::{
    CallFacts, Catalogue, Entry, EntryPoint, FileIssue, Level, RepairOutcome, ReportedCall,
    ScanReport, SourceFile,
};
use bib_core::types::{
    CallFactsAs as Identity, CallFactsCallMethod as Method, CallFactsCallWhich as Endpoint,
    CallFactsLoopKind as LoopKind, CallFactsParamsFieldsKind as FieldsKind,
    CallFactsParamsJqlBounded as Bounded, CallFactsParamsJqlKind as JqlKind,
    CallFactsParamsMaxResultsKind as MaxKind, CallFactsParamsStartAtKind as StartKind,
    CallFactsReadsBodyEscapes as Escape, CallFactsReadsIssues as Issues,
    CallFactsReadsTotal as Total, CallFactsRoute as Route, Family, RecipeId, RefusalId,
    ScanReportSkipped,
};
use sha2::{Digest, Sha256};

fn hash(text: &str) -> String {
    format!("{:x}", Sha256::digest(text.as_bytes()))
}

const FILE_BYTES: usize = 204_800;
const SCAN_FILES: usize = 400;
const SCAN_BYTES: usize = 1_048_576;

fn limit(size: usize, index: usize, bytes: usize) -> Option<&'static str> {
    if size > FILE_BYTES {
        Some("File too large. We read up to 200 KB per file.")
    } else if index >= SCAN_FILES {
        Some("Too many files. We read up to 400.")
    } else if bytes > SCAN_BYTES {
        Some("Upload too large. We read up to 1 MB in all.")
    } else {
        None
    }
}

pub fn scan(files: &[SourceFile], catalogue: &Catalogue) -> ScanReport {
    let mut sorted: Vec<_> = files.iter().collect();
    sorted.sort_by_key(|f| (&f.path, &f.text));
    let mut report = ScanReport {
        uses_moved: None,
        files_found: files.len() as u64,
        files_read: 0,
        read_paths: None,
        skipped: vec![],
        calls: vec![],
        report_only: vec![],
        untraced: None,
        untraced_more: None,
        unreadable: vec![],
        entries: Default::default(),
        other_atlassian_calls: 0,
        other_uses: vec![],
    };
    let scopes = sorted
        .iter()
        .find(|f| parse::is_manifest(f))
        .and_then(|f| needs::scopes(&f.text))
        .unwrap_or_default();
    let connect = sorted.iter().any(|file| {
        parse::is_manifest(file)
            && file.text.lines().any(|line| {
                line.trim_start().starts_with("connectModules:")
                    || line.trim_start().starts_with("connect:")
            })
    });
    let mut links = calls::Links::default();
    let mut text = untraced::Check::new(catalogue);
    let mut readable = Vec::new();
    let mut read_paths = Vec::new();
    let mut bytes = 0;
    for (index, file) in sorted.into_iter().enumerate() {
        bytes += file.text.len();
        let result = if let Some(why) = limit(file.text.len(), index, bytes) {
            Err((FileIssue::CutShort, why.into()))
        } else if parse::is_manifest(file) {
            Ok(())
        } else {
            parse::read_file(file, |p| {
                if p.is_test() {
                    return;
                }
                text.read(p);
                links.index(p, text.begin(p));
                // A single file has no other exports to wait for. Reuse
                // the parsed tree while its arena is still alive.
                if files.len() == 1 {
                    calls::collect(p, files, catalogue, &mut links, &mut report, &mut text);
                } else {
                    readable.push(file);
                }
            })
        };
        match result {
            Ok(()) => read_paths.push(file.path.clone()),
            Err((kind, why)) => report.skipped.push(ScanReportSkipped {
                path: file.path.clone(),
                kind: Some(kind),
                why,
            }),
        }
    }
    report.files_read = read_paths.len() as u64;
    report.read_paths = Some(read_paths);
    for file in readable {
        parse::with_file(file, |p| {
            calls::collect(p, files, catalogue, &mut links, &mut report, &mut text)
        });
    }
    links.finish(&mut report, &mut text);
    text.finish(&mut report);
    needs::consumers(files, &mut report);
    for c in &mut report.calls {
        c.refusal_facts.connect_sign_in |= connect;
        c.scopes.clone_from(&scopes);
    }
    report.other_uses.sort_by_key(|kind| *kind as u8);
    report.other_uses.dedup();
    report
}
pub fn repair(
    files: &[SourceFile],
    call_id: &str,
    level: Level,
    catalogue: &Catalogue,
) -> RepairOutcome {
    let report = scan(files, catalogue);
    let Some(f) = report.calls.iter().find(|f| f.id == call_id) else {
        if let Some(site) = report.report_only.iter().find(|c| c.id == call_id) {
            if let Some(reason) = &site.reason {
                return refuse::no(RefusalId::X5, reason.message.clone());
            }
            return refuse::unsupported();
        }
        // Unresolved calls have a location but no catalogue id or family.
        if let Some(u) = report
            .unreadable
            .iter()
            .find(|u| format!("{}:{}", u.file, u.line) == call_id)
        {
            return refuse::no(RefusalId::X4, u.why.clone());
        }
        return refuse::bad_file();
    };
    if f.caller == bib_core::types::CallFactsCaller::Wrapper
        && (!f.unread.is_empty() || !report.skipped.is_empty())
    {
        return refuse::no(
            RefusalId::X5,
            format!(
                "Line {} calls a helper. We could not check every caller and its use of the JSON answer.",
                f.line
            ),
        );
    }
    if f.call.family == Family::Confluence && level == Level::Fallback {
        return refuse::no(RefusalId::X5, "This Confluence call has one repair.");
    }
    if let Some(stop) = refuse::check(files, f, &report.entries[call_id]) {
        return stop;
    }
    let Some(entry) = catalogue.entries.iter().find(|e| {
        if f.already_moved.is_some() {
            e.replacement
                .as_ref()
                .is_some_and(|r| format!("{} {}", r.method, r.path) == f.call.entry_id)
        } else {
            e.id == f.call.entry_id
        }
    }) else {
        return refuse::unsupported();
    };
    let Some((new, recipe)) = recipes::build(files, f, level, entry) else {
        return refuse::unmatched(f, level);
    };
    edit::finish(files, new, catalogue, &report, f, level, recipe)
}

/// Only offer patches that pass the second scan. Keep the cheaper one
/// first on a tie, but prefer a patch that needs no new permission.
pub fn offer(files: &[SourceFile], call_id: &str, catalogue: &Catalogue) -> Vec<Level> {
    let mut choices = vec![];
    for level in [Level::Cheap, Level::Fallback] {
        if let RepairOutcome::Patched(patch) = repair(files, call_id, level, catalogue) {
            choices.push((edit::changes_manifest(files, &patch.files), level));
        }
    }
    choices.sort_by_key(|&(changed, _)| changed);
    choices.into_iter().map(|(_, level)| level).collect()
}

/// The address-only comparison uses the packaged catalogue. The id includes
/// the literal call's hash, so a stale position cannot select a different call.
pub fn swap_only(files: &[SourceFile], call_id: &str) -> Vec<SourceFile> {
    let mut result = files.to_vec();
    let Ok(cat) = serde_json::from_str::<Catalogue>(include_str!(
        "../../../packages/catalogue/data/core.json"
    )) else {
        return result;
    };
    let report = scan(files, &cat);
    let Some(f) = report.calls.iter().find(|f| f.id == call_id) else {
        return result;
    };
    if f.caller == bib_core::types::CallFactsCaller::Wrapper
        && (!f.unread.is_empty() || !report.skipped.is_empty())
    {
        return result;
    }
    if f.call.family == Family::Confluence {
        return result;
    }
    let Some(entry) = cat.entries.iter().find(|e| e.id == f.call.entry_id) else {
        return result;
    };
    if result.iter().filter(|file| file.path == f.file).count() == 1
        && let Some(file) = result.iter_mut().find(|file| file.path == f.file)
        && let Some(Some(text)) = parse::with_file(file, |p| {
            let call = edit::target(p, call_id)?;
            edit::apply(&p.file.text, vec![edit::address(p, call, entry)?])
        })
    {
        file.text = text;
    }
    result
}
