use bib_scan::{Catalogue, Level, RepairOutcome, SourceFile, offer, repair, scan, swap_only};
use std::collections::HashSet;

fn check(text: &str, expected: &[(u64, &str, &[u64])]) {
    let files = [SourceFile {
        path: "read.ts".into(),
        text: text.into(),
    }];
    let cat: Catalogue =
        serde_json::from_str(include_str!("../../../packages/catalogue/data/core.json"))
            .expect("core catalogue");
    let r = scan(&files, &cat);
    assert!(r.skipped.is_empty() && r.calls.is_empty() && r.entries.is_empty());
    assert_eq!(r.report_only.len(), expected.len(), "{:?}", r.report_only);
    let mut ids = HashSet::new();
    for (found, &(line, entry, sources)) in r.report_only.iter().zip(expected) {
        assert_eq!((found.line, found.entry_id.as_str()), (line, entry));
        assert!(ids.insert(&found.id));
        let row = cat
            .entries
            .iter()
            .find(|e| e.id == entry)
            .expect("catalogue entry");
        assert!(row.replacement.is_some() && row.plan_for.is_some());
        let why = found.reason.as_ref().expect("report reason");
        assert_eq!(why.plan_for, row.plan_for);
        assert_eq!(why.message, "Check this call by hand.");
        let trace = found.trace.as_ref().expect("source locations");
        assert_eq!(trace.lines, sources);
        assert_eq!(trace.more, 0);
        assert!(offer(&files, &found.id, &cat).is_empty());
        for level in [Level::Cheap, Level::Fallback] {
            assert!(matches!(
                repair(&files, &found.id, level, &cat),
                RepairOutcome::Refused(_)
            ));
        }
        assert_eq!(swap_only(&files, &found.id), files);
    }
}

const SEARCH: &str = "GET /rest/api/3/search";
const SPRINT: &str = "GET /rest/agile/1.0/sprint/{sprintId}/issue";

#[test]
fn follows_two_local_helpers_to_the_request_argument() {
    check(
        r#"const send = url => fetch(url);
function load(p) { return send(p + '?x=1'); }
const target = '/rest/api/3/search';
load(target);"#,
        &[(4, SEARCH, &[3])],
    );
}

#[test]
fn follows_the_third_argument_through_a_callback() {
    check(
        r#"function read(label, method, address) {
  return retry(() => fetch(address, {method}));
}
read('/rest/api/3/search', 'GET',
  '/rest/agile/1.0/sprint/4/issue');
read('ignored', 'POST', '/rest/agile/1.0/sprint/4/issue');"#,
        &[(4, SPRINT, &[5])],
    );
}

#[test]
fn reports_distinct_choices_at_the_request_with_all_source_lines() {
    check(
        r#"let dest;
if (done) dest = '/rest/api/3/search';
else dest = '/rest/agile/1.0/sprint/4/issue';
requestJira(dest);
const other = old ? '/rest/api/3/search' : '/rest/agile/1.0/sprint/8/issue';
fetch(other);
let route;
switch (kind) {
 case 0: route = '/rest/api/3/search'; break;
 case 1: route = '/rest/api/3/search'; break;
 default: route = '/rest/api/3/search/jql';
}
fetch(host + route);"#,
        &[
            (4, SEARCH, &[2]),
            (4, SPRINT, &[3]),
            (6, SEARCH, &[5]),
            (6, SPRINT, &[5]),
            (13, SEARCH, &[9, 10]),
        ],
    );
}

#[test]
fn ignores_logs_fixtures_wrong_arguments_and_overwritten_choices() {
    check(
        r#"const unused = '/rest/api/3/search';
function record(a, b) { console.log(b); return fetch(a); }
record('/health', unused);
const fixture = {url: unused};
let path;
if (ok) path = unused;
console.log(path, fixture);
fetch('/proxy?next=' + path);
{ const path = '/health'; fetch(path); }
path = '/status';
fetch(path);
if (later) path = unused;
function fake(path) { return fetch(path + '/jql'); }
fake(unused);"#,
        &[],
    );
}

#[test]
fn rejects_test_callbacks_and_conditional_writes() {
    check(
        r#"import {it} from 'local-runner';
const relay = p => fetch(new URL(origin + p));
it('fake', () => relay('/rest/api/3/search'));
function save(path, data) {
  return fetch(new URL(origin + path), {method: data ? 'POST' : 'GET'});
}
save('/rest/agile/1.0/sprint/1/issue', {id:1});"#,
        &[],
    );
}

#[test]
fn follows_a_query_builder_but_never_drops_a_path_suffix() {
    check(
        r#"const send = (verb, p) => fetch(base + p, {method:verb});
const query = args => args ? `?n=${args.n}` : '';
const suffix = args => args ? '/jql' : '/count';
send('GET', `/rest/api/3/search${query({n: 1})}`);
send('GET', `/rest/api/3/search${suffix({n: 1})}`);
send('GET', `/rest/api/3/search${suffix(1)}`);
const jql = () => '/jql';
send('GET', `/rest/api/3/search${jql()}`);"#,
        &[(4, SEARCH, &[4])],
    );
}

#[test]
fn recognizes_a_typed_request_and_ignores_its_sibling() {
    check(
        r#"function start({send, log}: {send: JiraRequest, log: Logger}) {
  log('/rest/api/3/search');
  return send(
    '/rest/api/3/search');
}"#,
        &[(3, SEARCH, &[4])],
    );
}

#[test]
fn follows_an_address_with_an_optional_query_into_a_retry() {
    check(
        r#"import {apiRequest} from './net';
function send(host, addr, method) {
    let url = host + addr;
    if (params) url += `?q=${params}`;
    return retry(() => apiRequest(url, {method, headers}));
}
send(site, '/rest/api/3/search', 'GET');"#,
        &[(7, SEARCH, &[7])],
    );
}

#[test]
fn ignores_paths_that_cannot_reach_the_request() {
    check(
        r#"let path = '/rest/api/3/search';
if (active) path = '/active'; else path = '/closed';
fetch(path);
function go(v) {
    let url;
    if (v) { url = '/rest/api/3/search'; return; }
    else url = '/status';
    return fetch(url);
}
function bounce(path) {
  path = '/status';
  return retry(() => fetch(path));
}
bounce('/rest/api/3/search');
fetch('/status' || '/rest/api/3/search');"#,
        &[],
    );
}

fn read(text: &str) -> bib_scan::ScanReport {
    let cat = serde_json::from_str(include_str!("../../../packages/catalogue/data/core.json"))
        .expect("core catalogue");
    let r = scan(
        &[SourceFile {
            path: "read.ts".into(),
            text: text.into(),
        }],
        &cat,
    );
    assert!(r.skipped.is_empty() && r.calls.is_empty() && r.entries.is_empty());
    r
}

#[test]
fn retry_does_not_starve_other_requests_in_either_order() {
    let retry = r#"async function withRetry(label, url, tries) {
        const res = await run(() => fetch(url));
        if (res.status === 429 && tries > 0) return withRetry(label, url, tries - 1);
        if (res.status >= 500 && tries > 0) return withRetry(label, url, tries - 1);
        return res;
    }
    withRetry('boards', '/rest/agile/1.0/board/2/backlog', 3);"#;
    let page = r#"function page(kind) {
        let dest;
        if (kind) dest = '/rest/agile/1.0/sprint/4/issue';
        else dest = '/rest/api/3/search';
        return requestJira(dest);
    }"#;
    for text in [format!("{retry}\n{page}"), format!("{page}\n{retry}")] {
        let r = read(&text);
        let mut entries: Vec<_> = r.report_only.iter().map(|h| h.entry_id.as_str()).collect();
        entries.sort();
        assert_eq!(
            entries,
            [
                "GET /rest/agile/1.0/board/{boardId}/backlog",
                SPRINT,
                SEARCH
            ]
        );
        assert!(r.unreadable.is_empty());
    }
}

#[test]
fn non_call_references_can_exhaust_only_their_own_request() {
    let text = format!(
        "function f(p) {{ retry(() => axios.get(p)); }}\n{}\nf('/rest/api/3/search');\nfetch(x ? '/rest/api/3/search' : '/rest/agile/1.0/sprint/4/issue');",
        "f;".repeat(20_000)
    );
    let r = read(&text);
    assert_eq!(
        r.report_only.iter().map(|h| h.line).collect::<Vec<_>>(),
        [4, 4]
    );
    assert_eq!(r.unreadable.iter().map(|u| u.line).collect::<Vec<_>>(), [1]);
}

#[test]
fn depth_limit_keeps_the_unresolved_request() {
    let mut text = "function f0(p) { retry(() => axios.get(p)); }\n".to_string();
    for i in 1..=15 {
        text.push_str(&format!("function f{i}(p) {{ f{}(p); }}\n", i - 1));
    }
    let r = read(&format!("{text}f15('/rest/api/3/search');"));
    assert!(r.report_only.is_empty());
    assert_eq!(r.unreadable.iter().map(|u| u.line).collect::<Vec<_>>(), [1]);
    let r = read(&format!("{text}f14('/rest/api/3/search');"));
    assert_eq!(r.report_only.len(), 1);
}

#[test]
fn refuse_unproven_direct_and_traced_suffixes() {
    check(
        r#"const jql = () => '/jql';
function read(label, method, address) { return retry(() => fetch(address, {method})); }
read('new search', 'GET', `/rest/api/3/search${jql()}`);
read('unknown', 'GET', `/rest/api/3/search${unknown}`);
read('added', 'GET', '/rest/api/3/search' + unknown);
fetch(`/rest/api/3/search${jql()}`);
requestJira(route`/rest/api/3/search${jql()}`);
fetch('/rest/api/3/search' + jql());"#,
        &[],
    );
}

#[test]
fn query_suffix_must_be_safe_on_every_return() {
    check(
        r#"const query = n => { if (n) return '/jql'; return n ? '?q' : ''; };
const append = n => n ? '&n=1' : '';
function send(p) { retry(() => fetch(p)); }
send(`/rest/api/3/search${query(1)}`);
send(`/rest/api/3/search${append({})}`);"#,
        &[(5, SEARCH, &[5])],
    );
}

#[test]
fn loop_exits_do_not_reach_the_fetch() {
    for exit in ["continue", "break"] {
        check(
            &format!(
                "for (const item of items) {{ let url; if (item.legacy) {{ url = '/rest/api/3/search'; {exit}; }} else url = '/rest/api/3/search/jql'; await fetch(base + url); }}"
            ),
            &[],
        );
    }
}

#[test]
fn non_http_methods_in_callbacks_are_not_transports() {
    for call in [
        "redisClient.get(key)",
        "api.get(key, handler)",
        "stats.request(key)",
        "rest.get(key, handler)",
        "store.fetch(key)",
    ] {
        check(
            &format!(
                "function read(label, key) {{ retry(() => {call}); }} read('item', '/rest/api/3/search');"
            ),
            &[],
        );
        check(
            &format!(
                "function read(label, key) {{ return {call}; }} read('item', '/rest/api/3/search');"
            ),
            &[],
        );
    }
}

#[test]
fn follow_trusted_clients_and_keep_confluence_separate() {
    let r = read(
        r#"import ax from 'axios';
const client = ax.create({});
function load(label, p) { retry(() => client.get(p)); }
function send(label, p) { retry(() => got.get(p)); }
function wiki(label, p) { retry(() => requestConfluence(p)); }
function web(label, p) { retry(() => fetch(p)); }
load('jira', '/rest/api/3/search');
send('jira', '/rest/api/3/search');
wiki('wiki', '/wiki/rest/api/content');
wiki('jira', '/rest/api/3/search');
web('wiki', '/wiki/rest/api/content');"#,
    );
    assert_eq!(
        r.report_only
            .iter()
            .map(|h| (h.line, h.entry_id.as_str()))
            .collect::<Vec<_>>(),
        [
            (7, SEARCH),
            (8, SEARCH),
            (9, "GET /wiki/rest/api/content"),
            (11, "GET /wiki/rest/api/content")
        ]
    );
}

#[test]
fn alternatives_share_a_site_but_not_a_warning_with_their_neighbor() {
    let r =
        read("fetch(a ? '/rest/api/3/search' : '/rest/agile/1.0/sprint/4/issue'); fetch(unknown);");
    assert_eq!(r.report_only.len(), 2);
    assert_eq!(r.unreadable.len(), 1);
    let rows = serde_json::to_value(r.report_only).unwrap();
    assert!(rows[0]["trace"]["site"].is_string());
    assert_eq!(rows[0]["trace"]["site"], rows[1]["trace"]["site"]);
}

#[test]
fn source_lines_are_separate_sorted_and_bounded() {
    let r = read(&format!(
        "let u;\n{}fetch(u);\nfetch(x ? '/rest/api/3/search' : '/rest/agile/1.0/sprint/4/issue');",
        "if (x) u = '/rest/api/3/search';\n".repeat(3199)
    ));
    assert_eq!(r.report_only.len(), 3);
    let rows = serde_json::to_value(r.report_only).unwrap();
    assert_eq!(
        rows[0]["trace"]["lines"],
        serde_json::json!([2, 3, 4, 5, 6])
    );
    assert_eq!(rows[0]["trace"]["more"], 3194);
    assert_eq!(rows[0]["reason"]["message"], rows[1]["reason"]["message"]);
}

#[test]
fn plain_write_clears_earlier_choices() {
    check(
        "let u; if (x) u = '/rest/api/3/search'; u = '/new'; if (y) u = '/other'; fetch(u);",
        &[],
    );
}

#[test]
fn later_write_cannot_reach_the_read() {
    check(
        "let u; if (x) u = '/rest/api/3/search'; fetch(u); u = '/new';",
        &[(1, SEARCH, &[1])],
    );
}

#[test]
fn assignment_in_a_different_function_is_not_a_choice() {
    check(
        "let u; function other() { if (x) u = '/rest/api/3/search'; } fetch(u);",
        &[],
    );
}

#[test]
fn spread_before_address_changes_the_parameter_index() {
    check(
        "function f(label, p) { retry(() => fetch(p)); } f(...args, '/rest/api/3/search');",
        &[],
    );
}

#[test]
fn reassigned_helper_cannot_bind_the_address() {
    check(
        "let f = (label, p) => retry(() => fetch(p)); f = log; f(1, '/rest/api/3/search');",
        &[],
    );
}

#[test]
fn imported_api_request_needs_both_headers_and_method() {
    check(
        "import { apiRequest } from './net'; apiRequest('/rest/api/3/search', {headers}); apiRequest('/rest/api/3/search', {method:'GET'});",
        &[],
    );
}

#[test]
fn switch_default_displaces_the_initial_value() {
    check(
        "let u = '/rest/api/3/search'; switch (x) { case 1: u = '/new'; break; default: u = '/other'; } fetch(u);",
        &[],
    );
}

#[test]
fn direct_paths_do_not_enter_the_indirect_reader() {
    check("fetch(routeFromAbsolute('/rest/api/3/search'));", &[]);
}

#[test]
fn caller_cost_is_separate_from_reference_cost() {
    let r = read(&format!(
        "function f(p) {{ retry(() => axios.get(p)); {} }}\nf('/rest/api/3/search');",
        "f(p);".repeat(6000)
    ));
    assert!(r.report_only.is_empty());
    assert_eq!(r.unreadable.iter().map(|u| u.line).collect::<Vec<_>>(), [1]);
}

#[test]
fn a_cut_off_choice_does_not_claim_the_site_was_read() {
    let r = read(&format!(
        "let u; if (x) u = '/rest/agile/1.0/sprint/4/issue'; {}\nfetch(old ? '/rest/api/3/search' : u);",
        "u;".repeat(20_000)
    ));
    assert_eq!(r.unreadable.iter().map(|u| u.line).collect::<Vec<_>>(), [2]);
    assert!(r.report_only.is_empty());
}

#[test]
fn assignment_cache_respects_the_read_position() {
    check(
        "let u; if (x) u = '/rest/api/3/search';\nfetch(u);\nu = '/status'; if (y) u = '/rest/agile/1.0/sprint/4/issue';\nfetch(u);",
        &[(2, SEARCH, &[1]), (4, SPRINT, &[3])],
    );
}

#[test]
fn break_inside_a_case_block_still_reaches_the_request() {
    check(
        "let u; switch (x) { case 1: { u = '/rest/api/3/search'; break; } default: u = '/other'; } fetch(u);",
        &[(1, SEARCH, &[1])],
    );
}

#[test]
fn query_builders_work_with_plain_values_and_direct_calls() {
    check(
        r#"const query = () => '?start=1';
const append = () => '&start=1';
fetch(`/rest/api/3/search${query()}`);
fetch(`/rest/api/3/search${append()}`);"#,
        &[(3, SEARCH, &[3]), (4, SEARCH, &[4])],
    );
}

#[test]
fn a_path_suffix_is_not_an_independent_address() {
    check(
        r#"function send(p) { retry(() => fetch(p)); }
send(`/rest/api/3/search${flag ? '/rest/api/3/search' : '/jql'}`);
send('/rest/api/3/search' + (flag ? '/rest/api/3/search' : '/jql'));"#,
        &[],
    );
}
