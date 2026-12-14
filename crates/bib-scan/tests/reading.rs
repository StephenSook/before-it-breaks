use bib_scan::{SourceFile, scan};

fn read(path: &str, text: impl Into<String>) -> bib_scan::ScanReport {
    let cat = serde_json::from_str(include_str!("../../../packages/catalogue/data/core.json"))
        .expect("core catalogue");
    scan(
        &[SourceFile {
            path: path.into(),
            text: text.into(),
        }],
        &cat,
    )
}

#[test]
fn test_code_is_read_without_naming_requests() {
    let call = "requestJira('/rest/api/3/search'); fetch('/rest/api/3/workflow');";
    for path in [
        "app.test.js",
        "a.spec.tsx",
        "src/__tests__/a.ts",
        "test/a.js",
        "tests\\a.ts",
    ] {
        let r = read(path, call);
        assert_eq!(r.files_read, 1);
        assert!(r.calls.is_empty() && r.report_only.is_empty(), "{path}");
    }
    let r = read(
        "a.ts",
        format!("describe('search', () => {{ it('reads', () => {{ {call} }}); }});"),
    );
    assert!(r.calls.is_empty() && r.report_only.is_empty());
    assert_eq!(
        read("contest.ts", format!("/x/.test(input); {call}"))
            .calls
            .len(),
        1
    );
}

#[test]
fn long_shallow_functions_are_read() {
    let statements = (0..300)
        .map(|i| format!("  const v{i} = get().x\n"))
        .collect::<String>();
    let rows = "  <li>{item.name}</li>\n".repeat(120);
    let blocks = "if (item) { save(item); }\n".repeat(150);
    let docs = format!(
        "/**\n{}{} */",
        " * key: *\n".repeat(150),
        "--- title -------------------\n".repeat(30)
    );
    for body in [statements, format!("return <ul>{rows}</ul>"), blocks, docs] {
        let report = read(
            "view.tsx",
            format!("function view() {{\nrequestJira('/rest/api/3/search');\n{body}\n}}"),
        );
        assert_eq!(report.files_read, 1, "{:?}", report.skipped);
        assert_eq!(report.calls.len(), 1);
    }
}

#[test]
fn skips_explain_which_limit_or_line_stopped_the_read() {
    for (path, text, reason) in [
        (
            "data.txt",
            "requestJira('/rest/api/3/search')".into(),
            "JavaScript",
        ),
        ("big.ts", " ".repeat(204_801), "large"),
        (
            "deep.js",
            format!("{}a{}", "(".repeat(200), ")".repeat(200)),
            "deep",
        ),
        (
            "objects.js",
            format!("let a = 0{}", " + {}".repeat(600)),
            "deep",
        ),
        ("bad.ts", "// good\nconst x = ;".into(), "line 2"),
        ("invalid.js", "const a = 1;\nconst a = 2;".into(), "line 2"),
    ] {
        let r = read(path, text);
        assert_eq!((r.files_found, r.files_read, r.skipped.len()), (1, 0, 1));
        assert!(
            r.skipped[0].why.contains(reason),
            "{path}: {}",
            r.skipped[0].why
        );
    }
    assert_eq!(read("ok.js", "const a = 2;").files_read, 1);
}
