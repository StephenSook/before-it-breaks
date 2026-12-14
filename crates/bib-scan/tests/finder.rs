use bib_scan::{Catalogue, SourceFile, scan};

fn catalogue() -> Catalogue {
    serde_json::from_str(include_str!("../../../packages/catalogue/data/core.json"))
        .expect("core catalogue")
}

#[test]
fn count_files_and_only_real_calls() {
    let mut files: Vec<_> = ["js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts"]
        .iter()
        .map(|ext| SourceFile {
            path: format!("view.{ext}"),
            text: r#"// requestJira('/rest/api/3/search')
const note = "requestJira('/rest/api/3/search')";
requestJira('/rest/agile/1.0/board/42/backlog');
api.asApp().requestJira(route`/rest/api/3/myself`);"#
                .into(),
        })
        .collect();
    files.push(SourceFile {
        path: "bad.ts".into(),
        text: "function (".into(),
    });
    files.push(SourceFile {
        path: "tool.py".into(),
        text: String::new(),
    });
    let cat = catalogue();
    let report = scan(&files, &cat);
    assert_eq!(report.files_found, 10);
    assert_eq!(report.files_read, 8);
    assert_eq!(report.skipped.len(), 2);
    assert!(report.skipped.iter().all(|s| s.why.contains("X12")));
    assert_eq!(report.calls.len(), 8);
    assert_eq!(report.other_atlassian_calls, 8);
    assert!(
        report
            .calls
            .iter()
            .all(|c| c.call.which == bib_core::types::CallFactsCallWhich::V2 && c.line == 3)
    );
    let mut empty = cat;
    empty.entries.clear();
    assert!(scan(&files, &empty).calls.is_empty());
}

#[test]
fn scan_is_independent_of_upload_order() {
    let cat = catalogue();
    let mut files: Vec<_> = (0..200)
        .map(|n| SourceFile {
            path: format!("src/{n}.ts"),
            text: format!("requestJira('/rest/agile/1.0/sprint/{n}/issue');"),
        })
        .collect();
    let first = scan(&files, &cat);
    assert_eq!(first.calls.len(), 200);
    let mut seed = 1787u32;
    for i in (1..files.len()).rev() {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        files.swap(i, seed as usize % (i + 1));
    }
    assert_eq!(
        serde_json::to_vec(&first).unwrap(),
        serde_json::to_vec(&scan(&files, &cat)).unwrap()
    );
}
