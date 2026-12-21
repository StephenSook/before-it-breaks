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
    let r = report("mystery('/rest/api/3/search?jql=x', '/rest/api/3/search');");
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
        r#"other('/rest/api/3/search/jql', '/rest/api/3/search-', '/rest/api/3/searchable');
other('/rest/api/3/search_1', '/rest/agile/1x0/board/3/backlog');
other('/rest/agile/1.0/board//backlog', '/rest/agile/1.0/board/a b/backlog');
other('/rest/agile/1.0/board/42/backlog?x=1');"#,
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
fn confluence_uses_catalogue_spelling_and_withdrawn_entries_are_excluded() {
    let r = report("other('/wiki/rest/api/content/43/label');\nother('/rest/api/3/priority/12');");
    assert_eq!(
        r["untraced"],
        json!([
            {"file": "app.ts", "line": 1, "entryId": "GET /wiki/rest/api/content/{id}/label", "path": "/wiki/rest/api/content/{id}/label"}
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
fn every_retiring_rest_path_matches_exactly_once_with_numbers_and_template_holes() {
    let raw: Value =
        serde_json::from_str(include_str!("../../../packages/catalogue/data/core.json"))
            .expect("catalogue");
    let cat = catalogue();
    let mut seen = std::collections::HashSet::new();
    let entries: Vec<_> = cat
        .entries
        .iter()
        .filter(|e| {
            raw["entries"]
                .as_array()
                .expect("entries")
                .iter()
                .any(|item| item["id"] == e.id && item["product"] != "bitbucket")
                && e.status != bib_core::types::EntryStatus::Withdrawn
                && seen.insert(&e.path)
        })
        .collect();
    for part in ["42", "${id}"] {
        for chunk in entries.chunks(50) {
            let mut text = String::new();
            let mut expected = vec![];
            for (i, entry) in chunk.iter().enumerate() {
                let path = entry
                    .path
                    .split('/')
                    .map(|s| if s.starts_with('{') { part } else { s })
                    .collect::<Vec<_>>()
                    .join("/");
                text.push_str(&format!("mystery(`{path}`);\n"));
                expected
                    .push(json!({"file":"app.ts","line":i+1,"entryId":entry.id,"path":entry.path}));
            }
            let r = report(&text);
            assert_eq!(r["untraced"], json!(expected), "{part}");
            assert!(r.get("untracedMore").is_none());
        }
    }
}

#[test]
fn source_lines_follow_builders_and_clients_but_not_unrelated_arguments() {
    let r = report(
        r#"const source = '/rest/api/3/search';
const path = () => source + '?jql=x';
requestJira(path());
const url = '/rest/api/3/search';
fetch(new URL(url, host), { body: JSON.stringify({ endpoint: '/rest/api/3/search' }) });
function send(url) { return axios({url, method:'POST'}); }
const remote = '/rest/api/3/search';
send(remote);"#,
    );
    assert_eq!(r["calls"][0]["line"], 3);
    assert_eq!(r["reportOnly"][0]["line"], 5);
    assert_eq!(r["reportOnly"][1]["line"], 8);
    assert_eq!(r["untraced"], json!([search(5)]));
}

#[test]
fn ordinary_names_imports_and_bitbucket_are_not_rest_addresses() {
    let r = report(
        r#"import { list } from './repositories';
const teams = await loadTeams();
const { repositories, workspaces } = props;
use(microsoft_teams, 'snippets', '/repositories', '/teams', 'rest', 'wiki/home');"#,
    );
    assert_eq!(r["filesRead"], 1);
    assert!(r.get("untraced").is_none(), "{r}");
}

#[test]
fn a_client_that_adds_the_slash_still_gets_its_address_line() {
    let r = report(
        r#"jira(cloudId, 'rest/api/3/search', token);
mystery(`rest/agile/1.0/board/${board}/issue?${query}`);
other(`${base}rest/api/3/search`);
other('wiki/rest/api/content/43/label');"#,
    );
    assert_eq!(
        r["untraced"],
        json!([
            search(1),
            {"file": "app.ts", "line": 2, "entryId": "GET /rest/agile/1.0/board/{boardId}/issue", "path": "/rest/agile/1.0/board/{boardId}/issue"},
            search(3),
            {"file": "app.ts", "line": 4, "entryId": "GET /wiki/rest/api/content/{id}/label", "path": "/wiki/rest/api/content/{id}/label"}
        ])
    );
}

#[test]
fn a_leading_expression_must_end_with_a_slash_or_be_unknown() {
    let r = report(
        "other(`${'/gateway/'}rest/api/3/search`);\nother(`${'ar'}rest/api/3/search`);\nother(`${a + '/'}rest/api/3/search`);\nother('\u{1}rest/api/3/search');",
    );
    assert_eq!(r["untraced"], json!([search(1), search(3)]));
}

#[test]
fn letters_after_the_path_and_a_typed_middle_operand_are_not_the_address() {
    let r = report(
        r#"other('/rest/api/3/searché', 'rest/api/3/searché');
other(host + ('rest/api/3/search' satisfies string) + '/jql');
other(host + ('/rest/api/3/search' satisfies string) + '/jql');"#,
    );
    assert!(r.get("untraced").is_none(), "{r}");
}

#[test]
fn text_in_another_script_right_after_the_path_still_ends_it() {
    let r =
        report("log('調用/rest/api/3/search失敗');\nlog(`/rest/api/3/searchの呼び出しに失敗`);");
    assert_eq!(r["untraced"], json!([search(1), search(2)]));
}

#[test]
fn an_address_without_its_slash_must_start_the_literal_and_end_the_path() {
    let r = report(
        r#"other('see rest/api/3/search');
other('arrest/api/3/search', 'rest/api/3/searchable', 'rest/api/3/search/jql');
other('wiki/api/v2/pages/1', `x${base}rest/api/3/search`);"#,
    );
    assert!(r.get("untraced").is_none(), "{r}");
}

#[test]
fn a_final_part_cannot_give_back_a_template_brace_to_match_a_longer_address() {
    let r = report(
        r#"mystery(`/rest/api/3/version/${ready ? a : b}/removeAndSwap`);
requestJira(route`/rest/api/3/version/${id}/removeAndSwap`);
other(`/rest/api/3/version/${id}/relatedIssueCounts`);
other(`/wiki/rest/api/content/${pageId}/restriction`);
other(`/wiki/rest/api/space/${key}/settings`);
other('/rest/api/3/version/123/relatedIssueCounts');"#,
    );
    assert!(r.get("untraced").is_none(), "{r}");
}

#[test]
fn longest_address_wins_and_explicit_paths_win_ties() {
    let r = report(
        r#"other(`/wiki/rest/api/content/${pageId}/version/${n}?x`);
other('/wiki/rest/api/content/42/child/comment');
other('/wiki/rest/api/group/member');"#,
    );
    let paths: Vec<_> = r["untraced"]
        .as_array()
        .expect("scan result")
        .iter()
        .map(|row| &row["path"])
        .collect();
    assert_eq!(
        paths,
        [
            "/wiki/rest/api/content/{id}/version/{versionNumber}",
            "/wiki/rest/api/content/{id}/child/comment",
            "/wiki/rest/api/group/member"
        ]
    );
}

#[test]
fn replacements_are_excluded_even_when_a_retiring_template_would_match() {
    let r = report(
        "other('/wiki/rest/api/group/by-id?x', '/wiki/rest/api/group/userByGroupId', '/rest/api/3/priority/search');",
    );
    assert!(r.get("untraced").is_none(), "{r}");
}

#[test]
fn unlisted_methods_without_a_report_or_warning_leave_source_rows() {
    let r = report(
        r#"requestJira('/rest/agile/1.0/sprint/7/issue', {method:'POST'});
requestConfluence('/wiki/rest/api/content/42/label', {method:'POST'});
const version = '/rest/api/3/version/1';
requestJira(version);
requestJira('/rest/api/3/priority/search');
axios.get('/rest/api/3/version/2');
function send(url) { return axios({url, method:'POST'}); }
send('/rest/agile/1.0/sprint/8/issue');"#,
    );
    assert_eq!(r["calls"], json!([]));
    assert_eq!(r["reportOnly"], json!([]));
    assert_eq!(r["otherAtlassianCalls"], 4);
    assert_eq!(r["unreadable"], json!([]));
    assert_eq!(lines(&r), [1, 2, 3, 6, 8]);
}

#[test]
fn jira_version_aliases_use_the_canonical_entry_and_traced_aliases_are_covered() {
    let r = report(
        "other('/rest/api/2/search');\nother('/rest/api/latest/search');\nother('/rest/api/2/version/42');\nfetch('/rest/api/latest/search');",
    );
    assert_eq!(
        r["untraced"],
        json!([search(1),search(2), {"file":"app.ts","line":3,"entryId":"DELETE /rest/api/3/version/{id}", "path":"/rest/api/3/version/{id}"}])
    );
}

#[test]
fn byte_spans_do_not_hide_a_second_mention_of_the_same_path() {
    let r = report(
        "requestJira('/rest/api/3/search'); mystery('/rest/api/3/search');\nconst x = '/rest/api/3/search'; mystery('/rest/api/3/search'); requestJira(x);",
    );
    assert_eq!(r["calls"].as_array().expect("scan result").len(), 2);
    assert_eq!(r["untraced"], json!([search(1), search(2)]));
}

#[test]
fn scan_test_files_are_read_without_reporting_mocked_addresses() {
    let files = ["test/a.ts", "example.test.js", "__mocks__/api.ts"]
        .map(|path| file(path, "mystery('/rest/api/3/search');"));
    let r = serde_json::to_value(scan(&files, &catalogue())).expect("scan result");
    assert_eq!(r["filesRead"], 3);
    assert_eq!(r["calls"], json!([]));
    assert_eq!(r["reportOnly"], json!([]));
    assert!(r.get("untraced").is_none(), "{r}");
}

#[test]
fn cap_after_deduplication_counts_omitted_rows_by_entry() {
    let text = "other('/rest/api/3/search', '/rest/api/3/search');\n".repeat(51);
    let files: Vec<_> = (0..11).map(|i| file(&format!("f{i}.ts"), &text)).collect();
    let r = serde_json::to_value(scan(&files, &catalogue())).expect("scan result");
    let rows = r["untraced"].as_array().expect("scan result");
    assert_eq!(rows.len(), 500);
    assert!(
        rows.iter()
            .all(|row| row["line"].as_u64().expect("scan result") <= 50)
    );
    assert_eq!(r["untracedMore"], json!({"GET /rest/api/3/search":61}));
}

#[test]
fn prop_one_megabyte_with_five_thousand_source_links_is_bounded() {
    use std::fmt::Write;
    let mut chain = String::from("const a0 = '/rest/api/3/search';\n");
    for i in 1..=5000 {
        writeln!(chain, "const a{i} = `/${{a{}}}`;", i - 1).expect("line");
    }
    chain.push_str("requestJira(`/rest/api/3/version/${a5000}`, {method: 'DELETE'});");
    let mut files = vec![file("chain.ts", &chain)];
    let size = 1_048_576 - chain.len();
    for i in 0..7 {
        let n = size / 7 + usize::from(i < size % 7);
        let mut text = "mystery(`/rest/api/3/version/${id}`);\n".repeat(65);
        let line = "var value = { address: '/rest/api/3/myself', enabled: true };\n";
        text.push_str(&line.repeat((n - text.len()) / line.len()));
        text.push_str(&" ".repeat(n - text.len()));
        files.push(file(&format!("f{i}.ts"), &text));
    }
    assert_eq!(files.iter().map(|f| f.text.len()).sum::<usize>(), 1_048_576);
    let cat = catalogue();
    let start = std::time::Instant::now();
    let result = scan(&files, &cat);
    let elapsed = start.elapsed();
    eprintln!("1 MiB scan took {elapsed:?}");
    assert_eq!(result.files_read, 8);
    assert_eq!(result.untraced.expect("rows").len(), 350);
    // Linux CI exposes the test process peak resident set, including freed allocations.
    #[cfg(target_os = "linux")]
    {
        let status = std::fs::read_to_string("/proc/self/status").expect("process memory");
        let peak = status
            .lines()
            .find_map(|s| {
                s.strip_prefix("VmHWM:")?
                    .split_whitespace()
                    .next()?
                    .parse::<usize>()
                    .ok()
            })
            .expect("peak KiB");
        eprintln!("Peak resident memory {peak} KiB");
        assert!(peak < 192 * 1024, "{peak} KiB");
    }
    let seconds = if cfg!(debug_assertions) { 10 } else { 1 };
    assert!(
        elapsed < std::time::Duration::from_secs(seconds),
        "{elapsed:?}"
    );
}

#[test]
fn closing_brackets_in_template_expressions_do_not_end_an_address() {
    let r = report(
        r#"other(`/rest/api/3/version/${getId()}/relatedIssueCounts`);
other(`/wiki/rest/api/content/${pages[0]}/restriction`);"#,
    );
    assert!(r.get("untraced").is_none(), "{r}");
}

#[test]
fn a_read_address_is_covered_even_when_the_method_is_dynamic() {
    let r = report(
        "requestJira('/rest/api/3/version/42', {method: verb});\naxios({url:'/rest/api/3/priority',method:verb});",
    );
    assert_eq!(r["calls"], json!([]));
    assert_eq!(r["reportOnly"], json!([]));
    assert_eq!(r["unreadable"].as_array().expect("warnings").len(), 1);
    assert_eq!(r["unreadable"][0]["line"], 1);
    assert_eq!(lines(&r), [2]);
    assert_eq!(r["untraced"][0]["path"], "/rest/api/3/priority");
}

fn lines(r: &Value) -> Vec<u64> {
    r["untraced"]
        .as_array()
        .expect("address rows")
        .iter()
        .map(|row| row["line"].as_u64().expect("line"))
        .collect()
}

#[test]
fn clients_with_no_report_and_no_warning_leave_the_source_visible() {
    let r = report(
        r#"const url = '/rest/api/3/priority';
axios(url, cfg);
const second = '/rest/api/3/priority';
got(second, opts);
function send(path, init) { return axios(path, init); }
send('/rest/api/3/priority');"#,
    );
    assert_eq!(r["calls"], json!([]));
    assert_eq!(r["reportOnly"], json!([]));
    assert_eq!(r["unreadable"], json!([]));
    assert_eq!(lines(&r), [1, 3, 6]);
}

#[test]
fn only_the_reported_branch_is_covered() {
    for name in ["requestJira", "axios.get"] {
        let r = report(&format!(
            "{name}(old ? '/rest/api/3/priority' : '/rest/api/3/resolution');"
        ));
        assert_eq!(r["reportOnly"][0]["entryId"], "GET /rest/api/3/priority");
        assert_eq!(lines(&r), [1]);
        assert_eq!(r["untraced"][0]["path"], "/rest/api/3/resolution");
    }
}

#[test]
fn inner_parts_cannot_cross_delimiters_or_literal_boundaries() {
    let r = report(
        r#"mystery('/rest/agile/1.0/board/42?next=/backlog');
mystery('/rest/agile/1.0/board/42#view/backlog');
mystery('/rest/agile/1.0/board/42','/backlog');
mystery('/rest/agile/1.0/board/42,43/backlog');"#,
    );
    assert_eq!(r["filesRead"], 1);
    assert!(r.get("untraced").is_none(), "{r}");
}

#[test]
fn address_sources_exclude_headers_and_inline_bodies() {
    let r = report(
        r#"requestJira('/rest/api/3/myself', {headers:{ link: mystery('/rest/api/3/search') }});
fetch('/rest/api/3/myself', {body:JSON.stringify({endpoint:'/rest/api/3/search'})});"#,
    );
    assert_eq!(r["untraced"], json!([search(1), search(2)]));
}

#[test]
fn axios_covers_only_the_base_that_it_uses() {
    let r = report(
        r#"const baseURL = '/rest/api/3/workflow';
const client = axios.create({baseURL});
client.get('search');
axios.get('/rest/api/3/myself', {baseURL:'/rest/api/3/search'});"#,
    );
    assert_eq!(
        r["reportOnly"][0]["entryId"],
        "GET /rest/api/3/workflow/search"
    );
    assert_eq!(r["untraced"], json!([search(4)]));
}

#[test]
fn aliases_and_wiki_paths_are_text_only_when_the_finder_has_no_call() {
    let r = report(
        r#"fetch('/wiki/rest/api/content/42');
requestJira('/rest/api/2/workflow');
requestJira('/rest/api/latest/workflow');
axios.get('/rest/api/latest/workflow');
axios.get(`${base}/wiki/rest/api/content/${id}`);
requestJira(route`/rest/api/2/field/${id}/context/defaultValue`);"#,
    );
    assert_eq!(r["reportOnly"], json!([]));
    assert_eq!(r["calls"], json!([]));
    assert_eq!(r["otherAtlassianCalls"], 2);
    assert_eq!(r["unreadable"].as_array().expect("warnings").len(), 1);
    assert_eq!(r["unreadable"][0]["line"], 6);
    assert_eq!(lines(&r), [1, 2, 3, 4, 5]);
    assert_eq!(r["untraced"][1]["path"], "/rest/api/3/workflow");
}

#[test]
fn off_host_page_and_assets_paths_are_only_other_sites() {
    let r = report(
        r#"fetch(`https://api.example.com/pages/${id}/children`);
fetch('https://api.example.com/aql/objects');
fetch('https://api.example.com/object/navlist/aql', {method:'POST'});"#,
    );
    assert_eq!(r["calls"], json!([]));
    assert_eq!(r["reportOnly"], json!([]));
    assert_eq!(r["otherUses"], json!(["other-sites"]));
    assert_eq!(r["otherAtlassianCalls"], 0);
    assert_eq!(lines(&r), [1, 2, 3]);
}

#[test]
fn a_gateway_segment_does_not_hide_the_existing_rest_call() {
    let r = report("fetch('https://gw.example.com/pages/proxy/rest/api/3/search');");
    assert_eq!(r["reportOnly"][0]["entryId"], "GET /rest/api/3/search");
    assert!(r.get("untraced").is_none());
}

#[test]
fn a_text_only_write_does_not_create_a_write_then_search_refusal() {
    let r =
        report("axios.delete('/wiki/rest/api/content/42');\nrequestJira('/rest/api/3/search');");
    assert_eq!(r["calls"][0]["refusalFacts"]["writesThenSearches"], false);
    assert_eq!(r["otherUses"], json!([]));
    assert_eq!(r["reportOnly"], json!([]));
    assert_eq!(lines(&r), [1]);
}

#[test]
fn parsed_holes_count_as_one_segment_even_with_spaces_and_nested_expressions() {
    let r = report(
        r#"mystery(`/rest/agile/1.0/board/${ boardId }/backlog`);
mystery(`/rest/agile/1.0/board/${ready ? a : b}/backlog`);
mystery(`/rest/agile/1.0/board/${ choose({ value: '/a' }) }/backlog`);"#,
    );
    let rows = r["untraced"].as_array().expect("addresses");
    assert_eq!(rows.len(), 3);
    for row in rows {
        assert_eq!(row["path"], "/rest/agile/1.0/board/{boardId}/backlog");
    }
}

#[test]
fn assets_and_confluence_v2_paths_have_their_catalogue_spelling() {
    let r = report(
        "mystery('/aql/objects');\nmystery('/object/navlist/aql');\nmystery('/pages/42/children');\nmystery('/wiki/api/v2/pages/42/children');",
    );
    let paths: Vec<_> = r["untraced"]
        .as_array()
        .expect("rows")
        .iter()
        .map(|row| &row["path"])
        .collect();
    assert_eq!(
        paths,
        [
            "/aql/objects",
            "/object/navlist/aql",
            "/pages/{id}/children",
            "/pages/{id}/children"
        ]
    );
}

#[test]
fn reject_extensions_and_constructed_suffixes_but_keep_gateway_prefixes() {
    let r = report(
        r#"other('/rest/api/3/search.json');
other('/rest/api/3/search%65d');
other('/rest/api/3/search' + '/jql');
other('/rest/api/3/search${suffix}');
other(`/rest/api/3/search${suffix}`);
other('/internal/archive/rest/api/3/search');
other('https://api.atlassian.com/ex/jira/site/rest/api/3/search');
other('/rest/api/3/search?jql=' + query);"#,
    );
    assert_eq!(
        r["untraced"],
        json!([search(5), search(6), search(7), search(8)])
    );
}

#[test]
fn query_and_unknown_suffixes_stay_visible_and_literal_slashes_do_not() {
    let r = report(
        r#"client.send(`/rest/api/3/search${qs}`);
client.send('/rest/api/3/search' + '?jql=' + q);
client.send(host + '/rest/api/3/search' + '/jql');
client.send(host + ('/rest/api/3/search') + ('/jql' + q));
client.send('/rest/api/3/search' + tail);
client.send(`/rest/api/3/search${'/jql'}`);
client.send('/rest/api/3/search' + `/jql?query=${q}`);
client.send(`/rest/api/3/search${qs}` + '/jql');"#,
    );
    assert_eq!(r["calls"], json!([]));
    assert_eq!(r["reportOnly"], json!([]));
    assert_eq!(lines(&r), [1, 2, 5, 8]);
}
