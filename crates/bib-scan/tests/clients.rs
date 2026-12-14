use bib_scan::{Catalogue, Level, RepairOutcome, SourceFile, offer, repair, scan, swap_only};

fn input(text: &str) -> ([SourceFile; 1], Catalogue) {
    (
        [SourceFile {
            path: "src/read.ts".into(),
            text: text.into(),
        }],
        serde_json::from_str(include_str!("../../../packages/catalogue/data/core.json"))
            .expect("core catalogue"),
    )
}

#[test]
fn external_requests_get_locations_dates_and_no_repair() {
    let (files, cat) = input(
        r#"const endpoint = '/rest/api/3/search';
fetch(endpoint);
axios.post('https://example.org/rest/api/3/search', {jql});
got.get(`${base}/rest/agile/1.0/board/${id}/issue?startAt=0`);
request({method:'GET', uri: endpoint});
axios({url: endpoint, method:'post'});
const client = axios.create({baseURL: base + '/rest/api/3'});
client.get('/search', {params});
http.request({path: '/rest/agile/1.0/sprint/42/issue'});
const url = new URL('/rest/api/3/search', root);
fetch(url.toString());
request('POST', endpoint, data);
fetch(host + '/rest/api/2/search?jql=' + jql);
jira.get('/rest/api/latest/search');
api.asApp().requestJira(route`/rest/api/3/search`);"#,
    );
    let r = scan(&files, &cat);
    assert!(r.skipped.is_empty());
    assert_eq!(r.calls.len(), 1);
    assert_eq!(r.calls[0].line, 15);
    assert_eq!(
        r.report_only
            .iter()
            .map(|c| (c.line, c.method.as_str()))
            .collect::<Vec<_>>(),
        [
            (2, "GET"),
            (3, "POST"),
            (4, "GET"),
            (5, "GET"),
            (6, "POST"),
            (8, "GET"),
            (9, "GET"),
            (11, "GET"),
            (12, "POST"),
            (13, "GET"),
            (14, "GET")
        ]
    );
    assert!(r.unreadable.is_empty());
    for c in r.report_only {
        let data = serde_json::to_value(&c).unwrap();
        assert_eq!(c.file, "src/read.ts");
        assert_eq!(
            data["reason"]["message"],
            "This call doesn't go through Forge, so we can't check it on your Jira."
        );
        assert_eq!(
            data["reason"]["planFor"],
            if c.line == 4 || c.line == 9 {
                "2027-01-30"
            } else {
                "2025-05-01"
            }
        );
        assert!(c.path.starts_with("/rest/"));
        assert!(offer(&files, &c.id, &cat).is_empty());
        assert!(
            matches!(repair(&files, &c.id, Level::Cheap, &cat),RepairOutcome::Refused(x) if x.message == data["reason"]["message"])
        );
        assert_eq!(swap_only(&files, &c.id), files);
    }
}

#[test]
fn require_a_request_and_the_retiring_address() {
    let (files, cat) = input(
        r#"// fetch('/rest/api/3/search')
/** request('/rest/api/3/search') */
const note = "axios.get('/rest/api/3/search')";
const url = '/rest/api/3/search';
console.log(url);
new URL(url, root);
cache.get(url);
const map = new Map(); map.get(url);
router.get(url, handler);
axios.get('/rest/api/3/search/jql?startAt=10');
got('/rest/api/3/search/approximate-count');
request('/rest/api/3/searching');
fetch('/proxy?redirect=/rest/api/3/search');
fetch('/rest/api/3/search', {method:'DELETE'});
axios.get(url);"#,
    );
    let r = scan(&files, &cat);
    assert_eq!(
        r.report_only.iter().map(|c| c.line).collect::<Vec<_>>(),
        [15]
    );
    assert!(r.calls.is_empty());
}

#[test]
fn partial_jira_addresses_stay_out_of_repairs() {
    let (files, cat) = input(
        r#"requestJira(host + '/rest/api/3/search' + suffix);
requestJira(route`/rest/api/3/search${suffix}`);
requestJira(route('/rest/api/3/search?jql=' + query));
requestJira(useNew ? '/rest/api/3/search/jql' : '/rest/api/3/search');
requestJira('/rest/api/2/search');
requestJira(route`${base}/rest/agile/1.0/board/${id}/issue`);
requestJira('/rest/api/3/search', options);
requestJira(route`/rest/api/3/${resource}`);
requestJira(route`/rest/api/3/search/${resource}`);
requestJira('/rest/api/3/searching');
requestJira(route`/rest/api/3/search/jql${suffix}`);
requestJira(route`/rest/api/3/search?jql=${q}`);"#,
    );
    let r = scan(&files, &cat);
    assert_eq!(r.calls.iter().map(|c| c.line).collect::<Vec<_>>(), [12]);
    assert_eq!(
        r.report_only.iter().map(|c| c.line).collect::<Vec<_>>(),
        [1, 2, 3, 4, 5, 6, 7]
    );
    assert_eq!(
        r.unreadable.iter().map(|c| c.line).collect::<Vec<_>>(),
        [8, 9, 11]
    );
    for c in r.report_only {
        let reason = c.reason.expect("reason");
        assert_eq!(reason.message, "We can't read the whole address here.");
        assert!(reason.plan_for.is_some());
        assert!(offer(&files, &c.id, &cat).is_empty());
    }
}

#[test]
fn follow_the_parameter_used_as_a_request_address() {
    let (files, cat) = input(
        r#"const read = path => fetch(root + path);
read('/rest/api/3/search');
async function load(user, path) {
  const url = `${user.site}${path}`;
  const r = await fetch(url);
  return r.json();
}
load(user, '/rest/api/3/search');
load('/rest/api/3/search', '/status');
function request(path) { return path.length; }
request('/rest/api/3/search');
function ask(path) { return axios.post(base + '/rest/api/3' + path, {}); }
ask('/search');
const custom = axios.create({baseURL: '/rest/api/3'});
custom({url: 'search', method:'post'});
const other = new Client({baseUrl: '/rest/api/3'});
other.get('search');
class Service {
  async run(path) { const r = await fetch(this.base + path); return r.json(); }
  find() { return this.run('/rest/api/3/search'); }
}
let url = '/rest/api/3/search'; url = '/status'; fetch(url);
const map = new Map(); map.get('/rest/api/3/search');
{ function fetch(text) { return text; } fetch('/rest/api/3/search'); }"#,
    );
    let r = scan(&files, &cat);
    assert_eq!(
        r.report_only
            .iter()
            .map(|c| (c.line, c.method.as_str()))
            .collect::<Vec<_>>(),
        [
            (2, "GET"),
            (8, "GET"),
            (13, "POST"),
            (15, "POST"),
            (17, "GET"),
            (20, "GET")
        ]
    );
    assert!(r.calls.is_empty());
    assert_eq!(r.unreadable.len(), 1);
}

#[test]
fn imported_clients_and_indirect_forge_helpers_only_report() {
    let (files, cat) = input(
        r#"import { read } from './net';
read('/rest/api/3/search');
async function run(path) {
  const result = await api.asApp().requestJira(assumeTrustedRoute(path));
  return result.json();
}
run('/rest/api/3/search');"#,
    );
    let files = [
        files[0].clone(),
        SourceFile {
            path: "src/net.ts".into(),
            text: "export const read = url => fetch(base + url);".into(),
        },
    ];
    let r = scan(&files, &cat);
    assert_eq!(
        r.report_only.iter().map(|c| c.line).collect::<Vec<_>>(),
        [2, 7]
    );
    assert!(r.calls.is_empty() && r.unreadable.is_empty());
    assert!(
        r.report_only[0]
            .reason
            .as_ref()
            .expect("client reason")
            .message
            .contains("Forge")
    );
    assert!(
        r.report_only[1]
            .reason
            .as_ref()
            .expect("partial address reason")
            .message
            .contains("whole address")
    );
}

#[test]
fn find_options_and_tagged_routes_in_clients() {
    let (files, cat) = input(
        r#"import { jiraFetch, executeJiraRequest } from './http';
const old = '/rest/api/3/search';
const run = (site, path) => https.request({host:site, path, method:'GET'}, done);
run(domain, old);
function send(url) { return axios({url, method:'POST'}); }
send(old);
async function ask(url) {
  const response = await api.asUser().requestJira(route`${url}`);
  return response.json();
}
ask(old);
jiraFetch(old);
executeJiraRequest(context, old, {method:'POST'});
const page = async path => fetch(new URL(path, site).href);
page(old);
const endpoint = (path) => fetch(base + path + '?fields=id');
endpoint(old);
const log = path => fetch('/proxy?url=' + path);
log(old);
const next = path => fetch(base + path + '/jql');
next(old);
jiraFetch('/other', {body:old});
fetch('/other', {url:old});"#,
    );
    let r = scan(&files, &cat);
    assert_eq!(
        r.report_only
            .iter()
            .map(|c| (c.line, c.method.as_str()))
            .collect::<Vec<_>>(),
        [
            (4, "GET"),
            (6, "POST"),
            (11, "GET"),
            (12, "GET"),
            (13, "POST"),
            (15, "GET"),
            (17, "GET")
        ]
    );
    assert!(r.calls.is_empty());
}

#[test]
fn posting_to_a_sprint_is_not_the_retiring_get() {
    let (files, cat) = input(
        r#"const url = '/rest/agile/1.0/sprint/22/issue';
async function send(path, options) { return fetch(site + path, { ...options, headers }); }
send(url, { method:'POST', body:data });
send(url, { method:'GET' });
class Client {
  request(path, init) { return fetch(this.base + path, init); }
  add() { return this.request(url, {method:'POST'}); }
  read() { return this.request(url, {method:'GET'}); }
}
const run = (method, path) => fetch(path, {method});
run("POST", url);
run("GET", url);
jiraFetch(url, context, {method:'POST'});
jiraFetch(url, context, {method:'GET'});
send('/rest/api/3/search', {method:'POST'});"#,
    );
    let r = scan(&files, &cat);
    assert_eq!(
        r.report_only
            .iter()
            .map(|c| (c.line, c.method.as_str()))
            .collect::<Vec<_>>(),
        [
            (4, "GET"),
            (8, "GET"),
            (12, "GET"),
            (14, "GET"),
            (15, "POST")
        ]
    );
}
