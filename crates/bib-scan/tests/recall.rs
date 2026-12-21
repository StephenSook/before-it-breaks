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
        for source in sources {
            assert!(
                why.message.contains(&format!("line {source}.")),
                "{}",
                why.message
            );
        }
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
send('GET', `/rest/api/3/search${suffix({n: 1})}`);"#,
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
