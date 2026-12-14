//! Static analysis and local source edits for Jira apps.
mod calls;
mod entry;
mod needs;
mod parse;
mod types;

use sha2::{Digest, Sha256};
pub use types::*;

fn hash(text: &str) -> String {
    format!("{:x}", Sha256::digest(text.as_bytes()))
}

pub fn scan(files: &[SourceFile], catalogue: &Catalogue) -> ScanReport {
    let mut sorted: Vec<_> = files.iter().collect();
    sorted.sort_by_key(|f| (&f.path, &f.text));
    let mut report = ScanReport {
        files_found: files.len(),
        ..Default::default()
    };
    let scopes = sorted
        .iter()
        .find(|f| parse::is_manifest(f))
        .map_or_else(Vec::new, |f| needs::scopes(f));
    let mut bytes = 0;
    for (index, file) in sorted.into_iter().enumerate() {
        bytes += file.text.len();
        let why = if index >= 400 || bytes > 1_048_576 || file.text.len() > 204_800 {
            "File or upload too large."
        } else if parse::is_manifest(file)
            || parse::with_file(file, |p| calls::collect(p, catalogue, &mut report)).is_some()
        {
            report.files_read += 1;
            continue;
        } else {
            "X12: We read JavaScript and TypeScript only. This file was not checked."
        };
        report.skipped.push(Skipped {
            path: file.path.clone(),
            why: why.into(),
        });
    }
    for c in &mut report.calls {
        c.scopes.clone_from(&scopes);
    }
    report.other_uses.sort();
    report.other_uses.dedup();
    report
}
