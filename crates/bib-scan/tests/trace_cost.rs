//! Exercise the full scanner, including parsing and helper indexing, at the upload limits.
#![cfg(not(debug_assertions))]
use bib_scan::{Catalogue, SourceFile, scan};
use std::time::{Duration, Instant};

fn large(mut text: String) -> String {
    text.push_str(&" ".repeat(204_799 - text.len()));
    text
}

fn timed(name: &str, text: String, count: usize) {
    let cat: Catalogue =
        serde_json::from_str(include_str!("../../../packages/catalogue/data/core.json"))
            .expect("core catalogue");
    let files = (0..count)
        .map(|i| SourceFile {
            path: format!("page{i}.js"),
            text: text.clone(),
        })
        .collect::<Vec<_>>();
    let start = Instant::now();
    let result = scan(&files, &cat);
    let elapsed = start.elapsed();
    eprintln!("{name} ({count} x {} bytes) {elapsed:?}", text.len());
    assert!(result.skipped.is_empty(), "{:?}", result.skipped);
    assert_eq!(result.files_read, count as u64);
    assert_eq!(
        result.report_only.len(),
        if name == "assignments" { 0 } else { count }
    );
    assert_eq!(
        result.unreadable.len(),
        if matches!(name, "ternary" | "assignments") {
            count
        } else {
            0
        }
    );
    assert!(
        elapsed < Duration::from_millis(if count == 1 { 500 } else { 1500 }),
        "{name} took {elapsed:?}"
    );
}

fn recursive() -> String {
    large(format!(
        "function f(p) {{ fetch(p); {} }} f('/rest/api/3/search');",
        "f(p);\n".repeat(34_000)
    ))
}

#[test]
fn recursive_helper() {
    timed("recursive", recursive(), 1);
}

#[test]
fn full_upload() {
    timed("upload", recursive(), 5);
}

#[test]
fn mutual_recursion() {
    timed(
        "mutual",
        large(format!(
            "function g(p) {{ fetch(p); {} }} function h(p) {{ {} }} g('/rest/api/3/search');",
            "h(p);\n".repeat(17_000),
            "g(p);\n".repeat(17_000)
        )),
        1,
    );
}

#[test]
fn repeated_assignments() {
    timed(
        "assignments",
        format!(
            "let u = '/rest/api/3/search'; if (ok) {{ {} }} fetch(u);",
            "u = u;\n".repeat(29_000)
        ),
        1,
    );
}

#[test]
fn large_call() {
    let mut tree = "'/rest/api/3/search'".to_string();
    for _ in 0..12 {
        tree = format!("(x ? {tree} : {tree})");
    }
    timed(
        "ternary",
        format!("function send(p) {{ fetch(p); }} send({tree});"),
        1,
    );
}

#[test]
fn repeated_template_binding_is_bounded_before_expansion() {
    let text = format!(
        "const a = '{}'; function send(p){{retry(()=>fetch(p))}} send(`{}`);",
        "x".repeat(96_000),
        "${a},".repeat(20_000)
    );
    let files = [SourceFile {
        path: "page.js".into(),
        text,
    }];
    let cat: Catalogue =
        serde_json::from_str(include_str!("../../../packages/catalogue/data/core.json"))
            .expect("core catalogue");
    let start = Instant::now();
    let r = scan(&files, &cat);
    let elapsed = start.elapsed();
    eprintln!("template ({} bytes) {elapsed:?}", files[0].text.len());
    assert!(elapsed < Duration::from_millis(500));
    assert!(r.skipped.is_empty() && r.report_only.is_empty());
    assert_eq!(r.unreadable.len(), 1);
}
