use bib_scan::{Catalogue, Level, RepairOutcome, SourceFile, offer, repair, scan, swap_only};
use std::collections::HashSet;

// Pin the direct finder's warnings as well as the trace rows, even on negative cases.
#[track_caller]
fn check(unreadable: &[u64], text: &str, expected: &[(u64, &str, &[u64])]) {
    let files = [SourceFile {
        path: "read.ts".into(),
        text: text.into(),
    }];
    let cat: Catalogue =
        serde_json::from_str(include_str!("../../../packages/catalogue/data/core.json"))
            .expect("core catalogue");
    let r = scan(&files, &cat);
    assert!(r.skipped.is_empty() && r.calls.is_empty() && r.entries.is_empty());
    assert_eq!(
        r.unreadable.iter().map(|u| u.line).collect::<Vec<_>>(),
        unreadable,
        "{text}"
    );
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
        &[1],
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
        &[2],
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
        &[4, 6, 13],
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
        &[2, 8, 11, 13],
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
        &[2, 5],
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
        &[1],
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
        &[],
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
        &[],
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
        &[3, 8, 12, 15],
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
        assert_eq!(r.unreadable.len(), 2);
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
    assert_eq!(r.unreadable.iter().map(|u| u.line).collect::<Vec<_>>(), [4]);
}

#[test]
fn depth_limit_adds_no_synthetic_warning() {
    let mut text = "function f0(p) { retry(() => axios.get(p)); }\n".to_string();
    for i in 1..=14 {
        text.push_str(&format!("function f{i}(p) {{ f{}(p); }}\n", i - 1));
    }
    // An extra, even unused, caller can cut the entire request short.
    let r = read(&format!(
        "{text}function f15(p) {{ f14(p); }} f15('/rest/api/3/search');"
    ));
    assert!(r.report_only.is_empty());
    assert!(r.unreadable.is_empty());
    let r = read(&format!("{text}f14('/rest/api/3/search');"));
    assert_eq!(r.report_only.len(), 1);
}

#[test]
fn refuse_unproven_direct_and_traced_suffixes() {
    check(
        &[2, 6, 7, 8],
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
        &[3],
        r#"const query = n => { if (n) return '/jql'; return n ? '?q' : ''; };
const append = n => n ? '&n=1' : '';
function send(p) { retry(() => fetch(p)); }
send(`/rest/api/3/search${query(1)}`);
send(`/rest/api/3/search${append({})}`);"#,
        &[],
    );
}

#[test]
fn loop_exits_do_not_reach_the_fetch() {
    for exit in ["continue", "break"] {
        check(
            &[1],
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
            if call == "store.fetch(key)" {
                &[1]
            } else {
                &[]
            },
            &format!(
                "function read(label, key) {{ retry(() => {call}); }} read('item', '/rest/api/3/search');"
            ),
            &[],
        );
        // Main already summarizes these direct forwarders. Tracing must
        // neither remove their existing rows nor add its own.
        let r = read(&format!(
            "function read(label, key) {{ return {call}; }} read('item', '/rest/api/3/search');"
        ));
        assert_eq!(r.report_only.len(), 1);
        assert!(r.report_only[0].trace.is_none() && r.unreadable.is_empty());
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
    assert_eq!(r.unreadable.len(), 2);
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
        &[1],
        "let u; if (x) u = '/rest/api/3/search'; u = '/new'; if (y) u = '/other'; fetch(u);",
        &[],
    );
}

#[test]
fn later_write_cannot_reach_the_read() {
    check(
        &[1],
        "let u; if (x) u = '/rest/api/3/search'; fetch(u); u = '/new';",
        &[(1, SEARCH, &[1])],
    );
}

#[test]
fn assignment_in_a_different_function_is_not_a_choice() {
    check(
        &[1],
        "let u; function other() { if (x) u = '/rest/api/3/search'; } fetch(u);",
        &[],
    );
}

#[test]
fn spread_before_address_changes_the_parameter_index() {
    check(
        &[1],
        "function f(label, p) { retry(() => fetch(p)); } f(...args, '/rest/api/3/search');",
        &[],
    );
}

#[test]
fn reassigned_helper_cannot_bind_the_address() {
    check(
        &[1],
        "let f = (label, p) => retry(() => fetch(p)); f = log; f(1, '/rest/api/3/search');",
        &[],
    );
}

#[test]
fn imported_api_request_needs_both_headers_and_method() {
    check(
        &[],
        "import { apiRequest } from './net'; apiRequest('/rest/api/3/search', {headers}); apiRequest('/rest/api/3/search', {method:'GET'});",
        &[],
    );
}

#[test]
fn switch_default_displaces_the_initial_value() {
    check(
        &[1],
        "let u = '/rest/api/3/search'; switch (x) { case 1: u = '/new'; break; default: u = '/other'; } fetch(u);",
        &[],
    );
}

#[test]
fn direct_paths_do_not_enter_the_indirect_reader() {
    check(&[1], "fetch(routeFromAbsolute('/rest/api/3/search'));", &[]);
}

#[test]
fn caller_cost_is_separate_from_reference_cost() {
    let r = read(&format!(
        "function f(p) {{ retry(() => axios.get(p)); {} }}\nf('/rest/api/3/search');",
        "f(p);".repeat(6000)
    ));
    assert!(r.report_only.is_empty());
    assert!(r.unreadable.is_empty());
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
        &[2, 4],
        "let u; if (x) u = '/rest/api/3/search';\nfetch(u);\nu = '/status'; if (y) u = '/rest/agile/1.0/sprint/4/issue';\nfetch(u);",
        &[(2, SEARCH, &[1]), (4, SPRINT, &[3])],
    );
}

#[test]
fn break_inside_a_case_block_still_reaches_the_request() {
    check(
        &[1],
        "let u; switch (x) { case 1: { u = '/rest/api/3/search'; break; } default: u = '/other'; } fetch(u);",
        &[(1, SEARCH, &[1])],
    );
}

#[test]
fn query_builders_work_with_plain_values_and_direct_calls() {
    check(
        &[3, 4],
        r#"const query = () => '?start=1';
const append = () => '&start=1';
fetch(`/rest/api/3/search${query()}`);
fetch(`/rest/api/3/search${append()}`);"#,
        &[(3, SEARCH, &[3])],
    );
}

#[test]
fn a_path_suffix_is_not_an_independent_address() {
    check(
        &[1],
        r#"function send(p) { retry(() => fetch(p)); }
send(`/rest/api/3/search${flag ? '/rest/api/3/search' : '/jql'}`);
send('/rest/api/3/search' + (flag ? '/rest/api/3/search' : '/jql'));"#,
        &[],
    );
}

#[test]
fn named_got_delete_still_refuses_the_search_with_x9() {
    let files = [SourceFile {
        path: "page.js".into(),
        text: r#"import { got as client } from 'got';
function remove(p) { return client.delete(p); }
export async function page() {
    await remove('https://x.atlassian.net/rest/api/3/version/7');
    const res = await requestJira('/rest/api/3/search?jql=project=X');
    const data = await res.json();
    return data.issues.map(i => i.key);
}"#
        .into(),
    }];
    let cat = serde_json::from_str(include_str!("../../../packages/catalogue/data/core.json"))
        .expect("catalogue");
    let report = scan(&files, &cat);
    let search = &report.calls[0];
    assert!(search.refusal_facts.writes_then_searches);
    assert!(
        report
            .report_only
            .iter()
            .any(|r| r.method == "DELETE" && r.trace.is_none())
    );
    for level in [Level::Cheap, Level::Fallback] {
        assert!(
            matches!(repair(&files, &search.id, level, &cat), RepairOutcome::Refused(r) if r.code == bib_core::types::RefusalId::X9)
        );
    }
}

#[test]
fn named_and_namespace_clients_trace_only_real_packages() {
    let r = read(
        r#"import {got as net} from 'got';
import * as ax from 'axios';
function g(p) { retry(() => net.get(p)); }
function a(p) { retry(() => ax.get(p)); }
g('/rest/api/3/search');
a('/rest/api/3/search');"#,
    );
    assert_eq!(
        r.report_only.iter().map(|h| h.line).collect::<Vec<_>>(),
        [5, 6]
    );
}

#[test]
fn tracing_one_invocation_preserves_the_unresolved_transport() {
    let r = read(
        "function send(p) { retry(() => fetch(p)); }\nsend('/rest/api/3/search');\nsend(buildUnknownAddress());",
    );
    assert_eq!(r.report_only.len(), 1);
    assert_eq!(r.unreadable.iter().map(|u| u.line).collect::<Vec<_>>(), [1]);
}

#[test]
fn interrupted_helper_choices_are_atomic_in_both_orders() {
    for choice in [
        "flag ? '/rest/api/3/search' : u",
        "flag ? u : '/rest/api/3/search'",
    ] {
        let r = read(&format!(
            "function send(p) {{ retry(() => fetch(p)); }}\nlet u; {}\nsend({choice});\nfetch(x ? '/rest/api/3/search' : '/rest/agile/1.0/sprint/3/issue');",
            "u;".repeat(20_000)
        ));
        assert_eq!(
            r.report_only.iter().map(|h| h.line).collect::<Vec<_>>(),
            [4, 4]
        );
        assert_eq!(
            r.unreadable.iter().map(|u| u.line).collect::<Vec<_>>(),
            [1, 4]
        );
    }
}

#[test]
fn mixed_local_and_caller_alternatives_share_one_request() {
    let r = read(
        "function send(p) { retry(() => fetch(base + (flag ? p : '/rest/api/3/search'))) }\nsend('/rest/agile/1.0/sprint/4/issue');",
    );
    assert_eq!(r.report_only.len(), 2);
    let sites: HashSet<_> = r
        .report_only
        .iter()
        .map(|h| &h.trace.as_ref().unwrap().site)
        .collect();
    assert_eq!(sites.len(), 1);
    assert_ne!(r.report_only[0].id, r.report_only[1].id);
}

#[test]
fn a_nonassigning_branch_preserves_the_initial_address() {
    for branch in [
        "switch (kind) { case 'legacy': break; default: u = '/rest/api/3/search/jql'; }",
        "if (modern) { u = '/rest/api/3/search/jql'; } else { log(); }",
        "if (modern) { if (ok) u = '/new'; } else { u = '/new'; }",
    ] {
        check(
            &[3],
            &format!("let u = '/rest/api/3/search';\n{branch}\nfetch(u);"),
            &[(3, SEARCH, &[1])],
        );
    }
}

#[test]
fn msw_http_is_not_a_request() {
    check(
        &[],
        "import { http } from 'msw'; function send(p) { retry(() => http.get(p, handler)); } send('/rest/api/3/search');",
        &[],
    );
}

#[test]
fn ampersand_alone_cannot_start_a_query() {
    check(
        &[2, 5],
        r#"const suffix = () => '&start=1';
function send(p) { retry(() => fetch(p)); }
send(`/rest/api/3/search${suffix()}`);
send('/rest/api/3/search' + '&start=1');
function append(p) { retry(() => fetch(`${p}&start=1`)); }
append('/rest/api/3/search');"#,
        &[],
    );
}

#[test]
fn both_nested_arms_jump_over_the_request() {
    for jump in ["continue", "break outer"] {
        check(
            &[1],
            &format!(
                "outer: for (const item of items) {{ let u; if (item.legacy) {{ u = '/rest/api/3/search'; if (a) {{ {jump}; }} else {{ {jump}; }} }} else u = '/new'; fetch(u); }}"
            ),
            &[],
        );
    }
}

#[test]
fn configured_clients_never_lose_their_base() {
    for factory in [
        "axios.create({baseURL: '/proxy'})",
        "got.extend({prefixUrl: origin})",
    ] {
        check(
            &[],
            &format!(
                "const c = {factory}; function send(p) {{ retry(() => c.get(p)); }} send('/rest/api/3/search');"
            ),
            &[],
        );
    }
}

#[test]
fn oversized_template_never_publishes_a_sibling_hit() {
    let r = read(&format!(
        "const a = '{}'; function send(p) {{ retry(() => fetch(p)); }} send(flag ? '/rest/api/3/search' : `${{a}}${{a}}`);",
        "x".repeat(4097)
    ));
    assert!(r.report_only.is_empty());
}

#[test]
fn repeated_expansions_share_the_request_byte_limit() {
    let r = read(&format!(
        "const a = '{}'; function send(p) {{ retry(() => fetch(p)); }} send('/rest/api/3/search'); {}",
        "x".repeat(7000),
        "send(`${a}`);".repeat(50)
    ));
    assert!(r.report_only.is_empty());
    assert_eq!(r.unreadable.len(), 1);
}

#[test]
fn ampersand_after_a_query_is_safe() {
    check(
        &[2],
        r#"const suffix = () => '&start=1';
function send(p) { retry(() => fetch(p)); }
send(`/rest/api/3/search?x=1${suffix()}`);"#,
        &[(3, SEARCH, &[3])],
    );
}

#[test]
fn a_case_falling_into_an_unconditional_write_also_overwrites_the_initial_value() {
    check(
        &[1],
        "let u = '/rest/api/3/search'; switch (x) { case 1: log(); case 2: u = '/new'; break; default: u = '/other'; } fetch(u);",
        &[],
    );
}
