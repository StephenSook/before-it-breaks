use bib_scan::{Catalogue, SourceFile, scan};
use serde_json::{Value, json};

fn catalogue() -> Catalogue {
    serde_json::from_str(include_str!("../../../packages/catalogue/data/core.json"))
        .expect("core catalogue")
}

fn file(path: &str, text: &str) -> SourceFile {
    SourceFile {
        path: path.into(),
        text: text.into(),
    }
}

fn report(text: &str) -> Value {
    serde_json::to_value(scan(&[file("app.ts", text)], &catalogue())).expect("scan JSON")
}

fn search(line: u64) -> Value {
    json!({"file": "app.ts", "line": line, "entryId": "GET /rest/api/3/search", "path": "/rest/api/3/search"})
}

#[test]
fn unknown_helper_gets_one_line_even_for_a_path_with_two_methods() {
    let r = report("mystery('/rest/api/3/search?jql=x', 'rest/api/3/search');");
    assert_eq!(r["untraced"], json!([search(1)]));
    assert_eq!(r["calls"], json!([]));
    assert_eq!(r["reportOnly"], json!([]));
    assert_eq!(r["entries"], json!({}));
    assert_eq!(r["unreadable"], json!([]));
    assert_eq!(r["otherAtlassianCalls"], 0);
}

#[test]
fn address_chosen_in_a_branch_keeps_the_original_unreadable_call() {
    let r = report(
        "let url;\nif (old) url = '/rest/api/3/search';\nelse url = '/rest/api/3/search/jql';\nrequestJira(url);",
    );
    assert_eq!(r["untraced"], json!([search(2)]));
    assert_eq!(r["unreadable"][0]["line"], 4);
    assert_eq!(r["calls"], json!([]));
}

#[test]
fn comments_are_excluded_but_code_beside_them_is_kept() {
    let files = [
        file(
            "only.ts",
            "// /rest/api/3/search\n/*\n /wiki/rest/api/content\n*/",
        ),
        file(
            "app.ts",
            "/* /rest/api/3/workflow */ const s = 'https://host/rest/api/3/search'; // /teams",
        ),
    ];
    let r = serde_json::to_value(scan(&files, &catalogue())).expect("scan JSON");
    assert_eq!(r["filesRead"], 2);
    assert_eq!(r["untraced"], json!([search(1)]));
}

#[test]
fn literal_dots_and_path_end_exclude_near_misses() {
    let r = report(
        r#"other('/rest/api/3/search/jql', 'rest/api/3/search-', 'rest/api/3/searchable');
other('rest/api/3/search_1', 'rest/agile/1x0/board/3/backlog');
other('rest/agile/1.0/board//backlog', 'rest/agile/1.0/board/a b/backlog');
other('rest/agile/1.0/board/42/backlog?x=1');"#,
    );
    assert_eq!(
        r["untraced"],
        json!([{
            "file": "app.ts", "line": 4, "entryId": "GET /rest/agile/1.0/board/{boardId}/backlog",
            "path": "/rest/agile/1.0/board/{boardId}/backlog"
        }])
    );
}

#[test]
fn covered_call_spans_do_not_hide_other_addresses_or_other_lines() {
    let r = report(
        r#"requestJira(
  '/rest/api/3/search',
  {method:'POST'}
);
requestJira('/rest/api/3/workflow'); other('/rest/api/3/search');
other('/rest/api/3/search');"#,
    );
    assert_eq!(r["calls"][0]["call"]["entryId"], "POST /rest/api/3/search");
    assert_eq!(r["reportOnly"][0]["line"], 5);
    assert_eq!(r["untraced"], json!([search(5), search(6)]));
}

#[test]
fn covered_address_sources_include_local_and_imported_bindings_only_where_used() {
    let files = [
        file(
            "app.ts",
            r#"import { path as routeName } from './paths';
const url =
  '/rest/api/3/search';
const alias = url;
requestJira(alias);
requestJira(routeName);
const unused = '/rest/api/3/search';"#,
        ),
        file("paths.ts", "export const path = '/rest/api/3/workflow';"),
    ];
    let r = serde_json::to_value(scan(&files, &catalogue())).expect("scan JSON");
    assert_eq!(r["calls"][0]["line"], 5);
    assert_eq!(r["reportOnly"][0]["line"], 6);
    assert_eq!(r["untraced"], json!([search(7)]));
}

#[test]
fn confluence_and_withdrawn_addresses_use_catalogue_spelling() {
    let r = report("other('wiki/rest/api/content/43/label');\nother('/rest/api/3/priority/12');");
    assert_eq!(
        r["untraced"],
        json!([
            {"file": "app.ts", "line": 1, "entryId": "GET /wiki/rest/api/content/{id}/label", "path": "/wiki/rest/api/content/{id}/label"},
            {"file": "app.ts", "line": 2, "entryId": "GET /rest/api/3/priority/{id}", "path": "/rest/api/3/priority/{id}"}
        ])
    );
}

#[test]
fn a_file_with_no_reported_call_still_gets_its_address_line() {
    let r = report("export const n = 1;\nexport const endpoint = '/rest/api/3/search';");
    assert_eq!(r["filesRead"], 1);
    assert_eq!(r["calls"], json!([]));
    assert_eq!(r["reportOnly"], json!([]));
    assert_eq!(r["untraced"], json!([search(2)]));
}

#[test]
fn every_catalogue_path_is_checked_even_in_parsed_test_code() {
    let cat = catalogue();
    let mut text = String::new();
    for entry in &cat.entries {
        let mut path = entry.path.clone();
        while let Some(start) = path.find('{') {
            let end = path.find('}').expect("end of placeholder");
            path.replace_range(start..=end, "42");
        }
        text.push_str(&format!("mystery('{path}');\n"));
    }
    let r = serde_json::to_value(scan(&[file("example.test.js", &text)], &cat)).expect("scan JSON");
    let rows = r["untraced"].as_array().expect("address lines");
    for (line, entry) in cat.entries.iter().enumerate() {
        assert!(
            rows.iter()
                .any(|row| row["line"] == line + 1 && row["path"] == entry.path),
            "{}",
            entry.id
        );
    }
}

#[test]
fn source_lines_follow_builders_and_clients_but_not_unrelated_arguments() {
    let r = report(
        r#"const source = '/rest/api/3/search';
const path = () => source + '?jql=x';
requestJira(path());
const url = '/rest/api/3/search';
const body = '/rest/api/3/search';
fetch(new URL(url, host), { body });"#,
    );
    assert_eq!(r["calls"][0]["line"], 3);
    assert_eq!(r["reportOnly"][0]["line"], 6);
    assert_eq!(r["untraced"], json!([search(5)]));
}

#[test]
fn a_covered_template_does_not_hide_a_different_address_on_the_same_line() {
    let r = report("requestConfluence('/wiki/rest/api/content/12');other('snippets');");
    assert_eq!(r["reportOnly"][0]["line"], 1);
    assert_eq!(
        r["untraced"],
        json!([{
            "file": "app.ts", "line": 1, "entryId": "GET /snippets", "path": "/snippets"
        }])
    );
}
