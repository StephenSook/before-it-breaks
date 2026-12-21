mod common;
#[path = "common/finder.rs"]
mod finder;
#[path = "common/reading.rs"]
mod reading;

use bib_scan::{
    FileIssue::{self, CutShort, Failed, Skipped},
    ScanReport, SourceFile,
};
use common::{catalogue, fixture};
use std::{fs, path::Path};

const NOT_CODE: &str = "X12: We read JavaScript and TypeScript only.";
const LARGE: &str = "File too large. We read up to 200 KB per file.";
const DEEP: &str = "X12: The code nests too deep to read.";
const LINE_TWO: &str = "X12: The code is broken at line 2.";

fn put(root: &Path, name: &str, data: impl AsRef<[u8]>) {
    let path = root.join(name);
    fs::create_dir_all(path.parent().expect("parent directory")).expect("fixture directory");
    fs::write(path, data).expect("fixture file");
}

// No extension or directory filters. Count a link itself, never its target again.
fn inventory(dir: &Path) -> Vec<String> {
    let mut paths = Vec::new();
    for entry in fs::read_dir(dir).expect("inventory directory") {
        let entry = entry.expect("directory entry");
        let name = entry.file_name().into_string().expect("UTF-8 fixture path");
        if entry.file_type().expect("file type").is_dir() {
            for child in inventory(&entry.path()) {
                paths.push(format!("{name}/{child}"));
            }
        } else {
            paths.push(name);
        }
    }
    paths.sort();
    paths
}

type Issue<'a> = (&'a str, FileIssue, &'a str);

fn check(expected: &[String], report: &ScanReport, issues: &[Issue<'_>]) {
    assert!(!expected.is_empty());
    let read = report
        .read_paths
        .as_ref()
        .expect("scanner must name successful reads");
    let mut actual = read.clone();
    for row in &report.skipped {
        actual.push(row.path.clone());
    }
    // Keep duplicates so they fail even when another path is missing.
    actual.sort();
    assert_eq!(actual, expected);
    assert_eq!(report.files_found, expected.len() as u64);
    assert_eq!(report.files_read, read.len() as u64);

    let found: Vec<_> = report
        .skipped
        .iter()
        .map(|row| {
            (
                row.path.as_str(),
                row.kind.expect("file outcome"),
                row.why.as_str(),
            )
        })
        .collect();
    assert_eq!(found, issues);
}

// The original cases are in memory or in golden JSON. Put them on disk before
// comparing both the engine and the production folder reader with a fresh walk.
fn compare(files: Vec<SourceFile>, issues: &[Issue<'_>]) {
    let root = tempfile::tempdir().expect("fixture directory");
    for file in &files {
        put(root.path(), &file.path, &file.text);
    }
    let expected = inventory(root.path());
    let cat = catalogue();
    check(&expected, &bib_scan::scan(&files, &cat), issues);
    check(
        &expected,
        &bib_scan::folder::scan(root.path(), &cat).expect("folder report"),
        issues,
    );
}

#[test]
fn every_file_has_one_outcome() {
    compare(
        finder::files(),
        &[
            ("bad.ts", Failed, "X12: The code is broken at line 1."),
            ("tool.py", Skipped, NOT_CODE),
        ],
    );
    let reading = reading::cases()
        .into_iter()
        .map(|(path, text, _)| SourceFile {
            path: path.into(),
            text,
        })
        .collect();
    compare(
        reading,
        &[
            ("bad.ts", Failed, LINE_TWO),
            ("big.ts", CutShort, LARGE),
            ("data.txt", Skipped, NOT_CODE),
            ("deep.js", CutShort, DEEP),
            ("invalid.js", Failed, LINE_TWO),
            ("objects.js", CutShort, DEEP),
        ],
    );
    compare(fixture("S02").0, &[]);
    compare(fixture("S03").0, &[]);
    compare(
        fixture("X12").0,
        &[
            ("src/half.js", Failed, "X12: The code is broken at line 5."),
            ("tools/nightly.py", Skipped, NOT_CODE),
        ],
    );
}

#[test]
fn mixed_folder_counts_links_exclusions_and_files_without_findings() {
    let dir = tempfile::tempdir().expect("fixture directory");
    let root = dir.path();
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("../../../tests/fixtures/file-accounting.json")).unwrap();
    let files: Vec<SourceFile> = serde_json::from_value(fixture["files"].clone()).unwrap();
    for file in files {
        put(root, &file.path, file.text);
    }
    let large = &fixture["large"];
    put(
        root,
        large["path"].as_str().unwrap(),
        vec![b' '; large["bytes"].as_u64().unwrap() as usize],
    );
    #[cfg(unix)]
    std::os::unix::fs::symlink(
        fixture["link"]["target"].as_str().unwrap(),
        root.join(fixture["link"]["path"].as_str().unwrap()),
    )
    .unwrap();
    put(root, "invalid.ts", [0xff, 0xfe]);

    let expected = inventory(root);
    let report = bib_scan::folder::scan(root, &catalogue()).unwrap();
    check(
        &expected,
        &report,
        &[
            ("invalid.ts", Failed, "Not UTF-8 text"),
            #[cfg(unix)]
            ("link.ts", Skipped, "A link"),
            ("node_modules/example/index.js", Skipped, "A tool folder"),
            ("notes.txt", Skipped, NOT_CODE),
            ("src/broken.js", Failed, LINE_TWO),
            ("src/large.ts", CutShort, LARGE),
        ],
    );
    assert_eq!(
        report.read_paths.unwrap(),
        [".config/quiet.ts", "src/client.js", "src/quiet.ts"]
    );
    // Two unresolved calls are still just one successful parse.
    assert_eq!(report.unreadable.len(), 2);
}

#[test]
fn files_past_the_count_and_byte_limits_keep_their_paths() {
    compare(
        (0..401)
            .map(|i| SourceFile {
                path: format!("{i:03}.js"),
                text: String::new(),
            })
            .collect(),
        &[("400.js", CutShort, "Too many files. We read up to 400.")],
    );
    // Five full files plus 24 KB reach exactly 1 MB. One more byte crosses it.
    let sizes = [204_800, 204_800, 204_800, 204_800, 204_800, 24_576, 1];
    compare(
        sizes
            .into_iter()
            .enumerate()
            .map(|(i, size)| SourceFile {
                path: format!("{i}.ts"),
                text: " ".repeat(size),
            })
            .collect(),
        &[(
            "6.ts",
            CutShort,
            "Upload too large. We read up to 1 MB in all.",
        )],
    );
}
