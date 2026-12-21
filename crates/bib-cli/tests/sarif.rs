//! `bib scan <folder> --sarif <file>`, started as a person would.
use serde_json::Value;
use std::{
    fs,
    path::{Path, PathBuf},
    process::{Command, Output},
};

const GONE: &str = "requestJira('/rest/api/3/search?jql=x');\n";
const OK: &str = "requestJira('/rest/api/3/myself');\n";

/// An empty folder of this test.
fn folder(name: &str) -> PathBuf {
    let root = Path::new(env!("CARGO_TARGET_TMPDIR")).join(name);
    let _ = fs::remove_dir_all(&root);
    fs::create_dir_all(&root).expect("a folder");
    root
}

fn put(root: &Path, name: &str, text: impl AsRef<[u8]>) {
    let path = root.join(name);
    fs::create_dir_all(path.parent().expect("a parent")).expect("a folder");
    fs::write(path, text).expect("a file");
}

fn bib(root: &Path, args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_bib"))
        .args(args)
        .current_dir(root)
        .output()
        .expect("bib")
}

/// The exit code, the file and what the person saw.
fn scan(root: &Path, at: &str) -> (Option<i32>, Value, String) {
    let out = bib(root, &["scan", at, "--sarif", "out.sarif"]);
    let file = fs::read(root.join("out.sarif")).map_or(Value::Null, |text| {
        serde_json::from_slice(&text).expect("JSON")
    });
    let said = String::from_utf8_lossy(&out.stdout) + String::from_utf8_lossy(&out.stderr);
    (out.status.code(), file, said.into_owned())
}

#[test]
fn offset_search_warns_about_paging_and_only_the_old_address_fails() {
    let root = folder("offset-search");
    let shape: Value = serde_json::from_str(include_str!("../../../tests/golden/shapes/S14.json"))
        .expect("offset search");
    let src = &shape["files"][0];
    put(
        &root,
        src["path"].as_str().expect("path"),
        src["text"].as_str().expect("code"),
    );
    let (code, file, said) = scan(&root, ".");
    assert_eq!(code, Some(0), "{said}");
    assert!(said.contains("Calls that Atlassian retires: 0"), "{said}");
    assert!(said.contains("startAt"), "{said}");
    let row = &file["runs"][0]["results"][0];
    assert_eq!(row["level"], "warning");
    assert_eq!(row["ruleId"], "paging");
    assert!(!file.to_string().contains("2025-05-01"));

    put(&root, "old.js", GONE);
    let (code, _, said) = scan(&root, ".");
    assert_eq!(code, Some(1), "{said}");
    assert!(said.contains("Calls that Atlassian retires: 1"), "{said}");
}

#[test]
fn names_each_call_with_its_file_its_line_and_atlassians_page() {
    let root = folder("names");
    put(&root, "src/a b.js", format!("// one\n{GONE}"));
    put(&root, "src/ok.ts", OK);
    let (code, file, said) = scan(&root, ".");
    assert_eq!(code, Some(1), "{said}");
    let run = &file["runs"][0];
    let results = run["results"].as_array().expect("results");
    assert_eq!(results.len(), 1, "{said}");
    let one = &results[0];
    assert_eq!(one["ruleId"], "GET /rest/api/3/search");
    assert_eq!(one["level"], "error");
    let place = &one["locations"][0]["physicalLocation"];
    assert_eq!(place["artifactLocation"]["uri"], "src/a%20b.js");
    assert_eq!(place["region"]["startLine"], 2);
    let rule = &run["tool"]["driver"]["rules"][0];
    assert_eq!(rule["id"], one["ruleId"]);
    assert!(
        rule["helpUri"].as_str().is_some_and(
            |url| url.starts_with("https://developer.atlassian.com/changelog/#CHANGE-")
        ),
        "{rule}"
    );
    assert!(rule["properties"]["lastDay"].is_string(), "{rule}");
    assert!(said.contains("src/a b.js:2  error"), "{said}");
    // Every file of code counts, also one that is empty, and the manifest.
    put(&root, "src/empty.js", "");
    put(&root, "manifest.yml", "modules: {}\n");
    assert!(scan(&root, ".").2.contains("Read 4 files."), "{said}");
}

#[test]
fn says_the_folder_in_front_of_each_name_when_only_a_part_is_read() {
    let root = folder("part");
    put(&root, "app/src/a.js", GONE);
    put(&root, "other/b.js", GONE);
    let (_, file, _) = scan(&root, "app");
    let results = file["runs"][0]["results"].as_array().expect("results");
    assert_eq!(results.len(), 1);
    assert_eq!(
        results[0]["locations"][0]["physicalLocation"]["artifactLocation"]["uri"],
        "app/src/a.js"
    );
}

#[test]
fn ends_with_0_on_clean_code_and_leaves_out_what_no_customer_runs() {
    let root = folder("clean");
    put(&root, "src/ok.js", OK);
    put(&root, "picture.png", [0x89, 0x50, 0xff, 0x00]);
    for dir in ["node_modules/x", "dist", "test", "src/__tests__"] {
        put(&root, &format!("{dir}/a.js"), GONE);
    }
    let (code, file, said) = scan(&root, ".");
    assert_eq!(code, Some(0), "{said}");
    assert_eq!(file["runs"][0]["results"], Value::Array(vec![]));
    assert_eq!(
        file["runs"][0]["invocations"][0]["executionSuccessful"],
        true
    );
    // The same file in a place that counts is found, so the clean run was not blind.
    put(&root, "src/a.js", GONE);
    assert_eq!(scan(&root, ".").0, Some(1));
}

#[test]
fn each_note_keeps_the_reason_from_the_scanner() {
    let root = folder("reasons");
    put(
        &root,
        "src/a.js",
        "requestJira(first);\nrequestJira(unknown);",
    );
    let (code, file, said) = scan(&root, ".");
    assert_eq!(code, Some(0), "{said}");
    let notes = &file["runs"][0]["invocations"][0]["toolExecutionNotifications"];
    assert_eq!(notes.as_array().expect("notes").len(), 2);
    for (i, why) in [
        "We could not read the address of this call (src/a.js:1). We did not check it and did not change it.",
        "We could not read the address of this call (src/a.js:2). We did not check it and did not change it.",
    ]
    .iter()
    .enumerate()
    {
        assert_eq!(notes[i]["message"]["text"], *why);
        let line = i + 1;
        assert!(said.contains(&format!("src/a.js:{line}  {why}")), "{said}");
    }
}

#[test]
fn a_file_that_it_can_not_read_is_never_a_clean_run() {
    for (name, text) in [
        ("broken", b"function (".to_vec()),
        ("not-text", vec![0xff, 0xfe, 0x00]),
        ("large", vec![b' '; 204_801]),
    ] {
        let root = folder(name);
        put(&root, "src/ok.js", OK);
        put(&root, "src/bad.js", text);
        let (code, file, said) = scan(&root, ".");
        assert_eq!(code, Some(2), "{name}: {said}");
        assert!(said.contains("Not checked: src/bad.js."), "{name}: {said}");
        let run = &file["runs"][0]["invocations"][0];
        assert_eq!(run["executionSuccessful"], false, "{name}");
        assert_eq!(
            run["toolExecutionNotifications"][0]["level"], "error",
            "{name}"
        );
    }
}

#[test]
fn stops_with_a_sentence_when_there_is_nothing_to_read_or_too_much() {
    let empty = folder("empty");
    put(&empty, "README.md", "hello");
    let (code, file, said) = scan(&empty, ".");
    assert_eq!((code, file), (Some(2), Value::Null), "{said}");
    assert!(said.contains("There is no JavaScript"), "{said}");

    let many = folder("many");
    for n in 0..401 {
        put(&many, &format!("src/{n}.js"), OK);
    }
    let (code, file, said) = scan(&many, ".");
    assert_eq!((code, file), (Some(2), Value::Null), "{said}");
    assert!(said.contains("Name a smaller folder."), "{said}");
    fs::remove_file(many.join("src/400.js")).expect("one less");
    assert_eq!(scan(&many, ".").0, Some(0));

    for args in [
        &["scan", "--sarif", "x"][..],
        &["scan", ".", "--sarif"],
        &["scan", "missing", "--sarif", "x"],
    ] {
        assert_eq!(bib(&many, args).status.code(), Some(2), "{args:?}");
    }
}

#[test]
fn untraced_addresses_are_notes_outside_the_call_count() {
    let root = folder("untraced");
    put(
        &root,
        "app/src/a.js",
        "// one\nmystery('/rest/api/3/search');",
    );
    let (code, file, said) = scan(&root, "app");
    assert_eq!(code, Some(0), "{said}");
    assert_eq!(bib(&root, &["scan", "app"]).status.code(), Some(0));
    assert_eq!(
        bib(&root, &["scan", "app", "--strict"]).status.code(),
        Some(1)
    );
    assert_eq!(
        bib(&root, &["scan", "--strict", "app", "--sarif", "out.sarif"])
            .status
            .code(),
        Some(1)
    );
    assert!(
        said.contains("app/src/a.js:2  /rest/api/3/search"),
        "{said}"
    );
    assert!(said.contains("2025-05-01"), "{said}");
    assert!(said.contains("/rest/api/3/search/jql"), "{said}");
    assert!(said.contains("could not trace this address"), "{said}");
    assert!(said.contains("by hand"), "{said}");
    let last = said.lines().last().expect("scan result");
    assert!(last.contains("Calls that Atlassian retires: 0"), "{last}");
    assert!(last.contains("Untraced addresses: 1."), "{last}");
    let run = &file["runs"][0];
    assert_eq!(run["results"].as_array().expect("scan result").len(), 1);
    let note = &run["results"][0];
    assert_eq!(note["level"], "note");
    assert_eq!(run["tool"]["driver"]["rules"][0]["id"], note["ruleId"]);
    assert_eq!(
        note["locations"][0]["physicalLocation"]["region"]["startLine"],
        2
    );
}

#[test]
fn plural_summary_counts_all_untraced_rows_and_each_note_describes_one() {
    let root = folder("untraced_many");
    put(&root, "a.js", "mystery('/rest/api/3/search');\n".repeat(53));
    let (code, file, said) = scan(&root, ".");
    assert_eq!(code, Some(0), "{said}");
    assert!(said.contains("check them by hand"));
    assert!(said.contains("and 3 more"));
    assert!(
        said.lines()
            .last()
            .expect("scan result")
            .ends_with("Untraced addresses: 53.")
    );
    let results = file["runs"][0]["results"].as_array().expect("scan result");
    assert_eq!(results.len(), 50);
    assert!(
        results[0]["message"]["text"]
            .as_str()
            .expect("scan result")
            .contains("check it by hand")
    );
}

#[test]
fn scan_on_stdin_only_fails_for_untraced_text_in_strict_mode() {
    for (args, code) in [(vec!["scan", "-"], 0), (vec!["scan", "-", "--strict"], 1)] {
        use std::{io::Write, process::Stdio};
        let mut child = Command::new(env!("CARGO_BIN_EXE_bib"))
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .expect("bib");
        let input = serde_json::json!({
            "files":[{"path":"app.ts","text":"mystery('/rest/api/3/search');"}],
            "catalogue":serde_json::from_str::<Value>(include_str!("../../../packages/catalogue/data/core.json")).expect("catalogue")
        });
        child
            .stdin
            .take()
            .expect("stdin")
            .write_all(input.to_string().as_bytes())
            .expect("send");
        let out = child.wait_with_output().expect("scan");
        let report: Value = serde_json::from_slice(&out.stdout).expect("JSON");
        assert_eq!(report["untraced"][0]["line"], 1);
        assert_eq!(out.status.code(), Some(code));
    }
}

#[test]
fn strict_preserves_incomplete_scan_and_clean_status_and_names_every_workflow_replacement() {
    let root = folder("strict");
    put(&root, "a.ts", OK);
    let args = ["scan", ".", "--sarif", "strict.sarif", "--strict"];
    assert_eq!(bib(&root, &args).status.code(), Some(0));
    put(&root, "a.ts", "mystery('/rest/api/3/workflow');");
    let out = bib(&root, &args);
    assert_eq!(out.status.code(), Some(1));
    let said = String::from_utf8_lossy(&out.stdout);
    assert!(said.contains("a.ts:1  /rest/api/3/workflow"), "{said}");
    assert!(said.contains("GET /rest/api/3/workflows/search"), "{said}");
    assert!(said.contains("POST /rest/api/3/workflows/create"), "{said}");
    put(&root, "broken.ts", "function (");
    assert_eq!(bib(&root, &args).status.code(), Some(2));
}

#[test]
fn json_folder_preserves_the_original_exit_codes_and_extra_arguments() {
    let root = folder("stopped");
    put(&root, "a.ts", GONE);
    for args in [
        vec!["scan", "."],
        vec!["scan", ".", "--strict"],
        vec!["scan", ".", "extra"],
    ] {
        assert_eq!(bib(&root, &args).status.code(), Some(0), "{args:?}");
    }
    put(&root, "broken.ts", "function (");
    put(&root, "manual.ts", "mystery('/rest/api/3/search');");
    assert_eq!(
        bib(&root, &["scan", ".", "--strict"]).status.code(),
        Some(2)
    );
}

#[test]
fn json_stdin_keeps_success_for_stopped_calls_and_one_for_bad_requests() {
    use std::{io::Write, process::Stdio};
    let input = serde_json::json!({
        "files":[{"path":"app.ts","text":GONE}],
        "catalogue":serde_json::from_str::<Value>(include_str!("../../../packages/catalogue/data/core.json")).expect("catalogue")
    }).to_string();
    for extra in [vec![], vec!["extra"], vec!["--strict"]] {
        for (text, code) in [("bad", 1), (&input[..], 0)] {
            let mut child = Command::new(env!("CARGO_BIN_EXE_bib"))
                .args(["scan", "-"])
                .args(&extra)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn()
                .expect("bib");
            child
                .stdin
                .take()
                .expect("stdin")
                .write_all(text.as_bytes())
                .expect("send");
            let out = child.wait_with_output().expect("scan");
            assert_eq!(out.status.code(), Some(code), "{extra:?}");
            if code == 0 {
                let report: Value = serde_json::from_slice(&out.stdout).expect("JSON");
                assert_eq!(
                    report["calls"][0]["call"]["entryId"],
                    "GET /rest/api/3/search"
                );
            }
        }
    }
}
