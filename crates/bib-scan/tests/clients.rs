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
fn forge_aliases_keep_their_search_repairs() {
    for (binding, alias, tag) in [
        (
            "import { requestJira as jiraRequest } from '@forge/bridge'",
            "jiraRequest",
            "",
        ),
        (
            "import { requestJira as get } from '@forge/bridge'",
            "get",
            "",
        ),
        (
            "import { requestJira as post } from '@forge/bridge'",
            "post",
            "",
        ),
        (
            "import { requestJira as api } from '@forge/bridge'",
            "api",
            "",
        ),
        (
            "const { requestJira: jiraFetch } = api.asApp()",
            "jiraFetch",
            "route",
        ),
        ("const jiraGet = requestJira", "jiraGet", ""),
    ] {
        let (files, cat) = input(&format!(
            "{binding};\nawait {alias}({tag}`/rest/api/3/search?jql=${{jql}}&maxResults=50`);"
        ));
        let r = scan(&files, &cat);
        assert_eq!(r.calls.len(), 1, "{alias}");
        assert_eq!(r.calls[0].line, 2);
        assert!(r.skipped.is_empty() && r.report_only.is_empty() && r.unreadable.is_empty());
        let RepairOutcome::Patched(patch) = repair(&files, &r.calls[0].id, Level::Cheap, &cat)
        else {
            panic!("expected a repair for {alias}");
        };
        assert!(patch.files[0].text.contains("/search/jql?"), "{alias}");
    }
}

#[test]
fn other_forge_products_are_not_uncertain_jira_helpers() {
    for product in ["requestConfluence", "requestBitbucket", "requestGraph"] {
        let (files, cat) = input(&format!(
            "import {{ {product} as get }} from '@forge/api'; get('/rest/api/3/search');"
        ));
        let r = scan(&files, &cat);
        assert_eq!(r.other_atlassian_calls, 1, "{product}");
        assert!(r.calls.is_empty() && r.report_only.is_empty() && r.unreadable.is_empty());
    }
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

#[test]
fn recall_named_helpers_keep_the_url_before_options_or_headers() {
    let (files, cat) = input(
        r#"function load(url, body) { return fetchJson(url, body ? {method:'POST', body} : {}); }
load('/rest/api/3/search');
function read(url, token) { return jiraFetch(url, 'Bearer ' + token); }
read('/rest/api/3/search');"#,
    );
    let r = scan(&files, &cat);
    assert_eq!(
        r.report_only.iter().map(|c| c.line).collect::<Vec<_>>(),
        [2, 4]
    );
    assert!(r.calls.is_empty() && r.unreadable.is_empty());
}

#[test]
fn recall_helpers_still_read_addresses_after_a_site() {
    let (files, cat) = input(
        r#"fetchJson(site, host + '/rest/api/3/search');
jiraFetch(ctx, new URL('/rest/api/3/search', site));
fetchJson(ctx, old ? '/rest/api/3/search' : '/rest/agile/1.0/sprint/9/issue');
const send = (ctx, path) => jiraFetch(ctx, path);
send(site, '/rest/api/3/search');
const page = (ctx, path) => fetchJson(ctx, `${path}`);
page(site, '/rest/api/3/search');
const fetchPath = (site, path) => fetchJson(site, 'https://example.org' + path);
fetchPath(ctx, '/rest/api/3/search');"#,
    );
    let r = scan(&files, &cat);
    assert_eq!(
        r.report_only.iter().map(|c| c.line).collect::<Vec<_>>(),
        [1, 2, 5, 7, 9]
    );
    assert_eq!(r.unreadable.iter().map(|c| c.line).collect::<Vec<_>>(), [3]);
    assert!(r.calls.is_empty());
}

#[test]
fn recall_later_arguments_need_a_request_context() {
    let (files, cat) = input(
        r#"import {route as makeRoute} from '@forge/api';
ask(api, '/rest/agile/1.0/board/' + id + '/backlog');
request(makeRoute, '/rest/api/3/search');
jiraFetch(context, '/rest/agile/1.0/sprint/' + id + '/issue');
log(api, '/rest/api/3/search');
ask(question, '/rest/api/3/search');
request('/status', '/rest/api/3/search');
{ function ask(api, text) { return text; } ask(api, '/rest/api/3/search'); }
{ const makeRoute = 2; request(makeRoute, '/rest/api/3/search'); }
ask(api, '/rest/agile/1.0/sprint/7/issue', {method:'POST'});"#,
    );
    let r = scan(&files, &cat);
    assert_eq!(
        r.report_only.iter().map(|c| c.line).collect::<Vec<_>>(),
        [2, 3, 4]
    );
    assert!(r.calls.is_empty() && r.unreadable.is_empty());
}

#[test]
fn recall_one_helper_can_use_an_injected_fetch() {
    let (files, cat) = input(
        r#"const transport = deps.fetch ?? globalThis.fetch;
async function load(verb, target) {
  const reply = await transport(`${origin}${target}`, {method:verb});
  return reply.json();
}
load("GET", '/rest/api/3/search');
load("POST", '/rest/agile/1.0/sprint/9/issue');
function send(path: string, read: typeof fetch) { return read(path); }
send('/rest/agile/1.0/board/9/backlog', transport);
function render(text: string, read: (x:string)=>string) { return read(text); }
render('/rest/api/3/search', console.log);"#,
    );
    let report = scan(&files, &cat);
    assert_eq!(
        report
            .report_only
            .iter()
            .map(|h| h.line)
            .collect::<Vec<_>>(),
        [6, 9]
    );
    assert!(report.calls.is_empty() && report.unreadable.is_empty());
}

#[test]
fn recall_one_local_helper_with_a_url_or_a_query() {
    let (files, cat) = input(
        r#"async function send(ctx, path) {
  const target = new URL(path, ctx.site);
  const response = await fetch(target.toString());
  return response.json();
}
send(site, '/rest/api/3/search');
const read = async path => {
  const r = await api.asApp().requestJira(route`${path}?maxResults=10`);
  return r.json();
};
read('/rest/agile/1.0/board/5/backlog');
const log = path => fetch('/proxy?dest=' + path);
log('/rest/api/3/search');
const moved = path => fetch(`${path}/jql`);
moved('/rest/api/3/search');"#,
    );
    let r = scan(&files, &cat);
    assert_eq!(
        r.report_only.iter().map(|c| c.line).collect::<Vec<_>>(),
        [6, 11]
    );
    assert!(r.calls.is_empty() && r.unreadable.iter().all(|u| u.line > 11));
}

#[test]
fn recall_if_and_switch_at_the_request_line() {
    let (files, cat) = input(
        r#"let path;
if (old) path = '/rest/api/3/search'; else path = '/rest/agile/1.0/board/2/backlog';
axios.get(path);
let url;
switch (kind) {
 case 1: url = '/rest/api/3/search'; break;
 default: url = '/rest/agile/1.0/sprint/9/issue';
}
jiraFetch(ctx, url);
const load = path => fetch(path);
load(url);
console.log(path);
fetch(`${host}${url}?q=${query}`);
{ const url = '/status'; axios.get(url); }
axios.get(`/status?next=${path}`);"#,
    );
    let r = scan(&files, &cat);
    assert_eq!(
        r.unreadable.iter().map(|c| c.line).collect::<Vec<_>>(),
        [3, 9, 11, 13]
    );
    assert!(r.calls.is_empty() && r.report_only.is_empty());
}

#[test]
fn follow_the_address_captured_by_a_promise_executor() {
    let (files, cat) = input(
        r#"function read(context, path) {
  return new Promise(resolve => {
    https.request({hostname: context.site, path, method: 'GET'}, resolve);
  });
}
read(site, '/rest/api/3/search');
function other(path) {
  return new Promise(path => https.request({path}, done));
}
other('/rest/api/3/search');
read(site, '/metrics');"#,
    );
    let r = scan(&files, &cat);
    assert!(r.calls.is_empty() && r.unreadable.is_empty() && r.skipped.is_empty());
    assert_eq!(
        r.report_only.iter().map(|c| c.line).collect::<Vec<_>>(),
        [6]
    );
}

#[test]
fn a_variable_issue_key_is_not_an_unreadable_client_address() {
    let (files, cat) = input(
        r#"import { readItem } from './items';
readItem(payload.key);"#,
    );
    let files = [
        files[0].clone(),
        SourceFile {
            path: "src/items.ts".into(),
            text: r#"export async function readItem(key) {
  const answer = await api.asUser().requestJira(route`/rest/api/3/issue/${key}?fields=summary`);
  return answer.json();
}"#
            .into(),
        },
    ];
    let r = scan(&files, &cat);
    assert_eq!(r.other_atlassian_calls, 1);
    assert!(r.unreadable.is_empty(), "{:?}", r.unreadable);
}

#[test]
fn unread_invocations_of_a_promise_client_keep_their_own_lines() {
    for (request, known) in [
        ("requestJira(path)", "/rest/api/3/search"),
        ("fetch(`${base}/rest/api/3/${path}`)", "search"),
    ] {
        let (files, cat) = input(&format!(
            r#"function send(path) {{
  return new Promise(resolve => resolve({request}));
}}
send('{known}');
function load(path) {{ return send(path); }}
send('status');"#
        ));
        let r = scan(&files, &cat);
        assert!(r.calls.is_empty() && r.skipped.is_empty());
        assert_eq!(
            r.report_only.iter().map(|c| c.line).collect::<Vec<_>>(),
            [4],
            "{request}"
        );
        assert_eq!(
            r.unreadable.iter().map(|c| c.line).collect::<Vec<_>>(),
            [5],
            "{request}"
        );
    }
}

#[test]
fn unread_invocations_of_a_fetch_client_survive_a_known_path_argument() {
    let (files, cat) = input(
        r#"function fetchResponse(url, h) { return fetch(url, {headers: h}); }
fetchResponse(buildSearchUrl(base, "/rest/api/3/search", jql), h);
fetchResponse(urls.boardIssues(base, boardId), h);
fetchResponse('/status', h);
fetchResponse(...args);
fetchResponse();"#,
    );
    let r = scan(&files, &cat);
    assert!(r.calls.is_empty() && r.report_only.is_empty() && r.skipped.is_empty());
    assert_eq!(
        r.unreadable.iter().map(|c| c.line).collect::<Vec<_>>(),
        [2, 3, 5, 6]
    );
}

#[test]
fn jira_helper_with_context_then_method_uses_the_third_argument() {
    let (files, cat) = input(
        r#"import { jiraFetch } from './network';
const path = '/rest/agile/1.0/sprint/8/issue';
jiraFetch(ctx, 'GET', path);
jiraFetch(ctx, 'POST', path);
jiraFetch(ctx, 'POST', '/rest/api/3/search', {body});
jiraFetch(ctx, 'GET', useBoard ? path : '/rest/api/3/search');
makeRequest(ctx, 'GET', 'https://other.example/rest/api/3/search');"#,
    );
    let r = scan(&files, &cat);
    assert!(r.skipped.is_empty() && r.calls.is_empty());
    assert_eq!(
        r.report_only
            .iter()
            .map(|c| (c.line, c.method.as_str()))
            .collect::<Vec<_>>(),
        [(3, "GET"), (5, "POST")]
    );
    assert_eq!(r.unreadable.iter().map(|c| c.line).collect::<Vec<_>>(), [6]);
}

#[test]
fn warn_at_the_request_for_a_hidden_jira_address() {
    let (files, cat) = input(
        r#"const old = '/rest/api/3/search';
const chosen = supplied || old;
axios.get(chosen);
requestJson(ctx, token, old);
jiraFetch(ctx, token, old);
axios.get(buildUrl(old));
let path;
if (useSearch) path = old;
axios.get(new URL(path, site).toString());
log(ctx, token, old);
cache.get(old);
requestJson('/other', {body: old});
axios.get('/redirect?target=' + chosen);
jiraFetch(ctx, token, '/metrics');
requestJson(ctx, token, '/rest/api/3/search/jql');
let destination = old;
if (current) destination = '/status';
axios.get(destination);
sendRequest(ctx, token, old);
callJira(ctx, token, old);
req('GET', `/rest/agile/1.0/sprint/${id}/issue${query({limit: 5})}`);"#,
    );
    let r = scan(&files, &cat);
    assert!(r.skipped.is_empty() && r.calls.is_empty() && r.report_only.is_empty());
    assert_eq!(
        r.unreadable.iter().map(|c| c.line).collect::<Vec<_>>(),
        [3, 4, 5, 6, 9, 18, 19, 20, 21]
    );
}

#[test]
fn an_untraced_function_is_distinct_from_an_unreadable_request() {
    let (files, cat) = input(
        r#"isSearchRequest('/rest/api/3/search');
logRequest('GET', '/rest/api/3/search');
mockRequest('/rest/api/3/search');
testFetch('/rest/api/3/search');
get('/rest/api/3/search');
post('/rest/api/3/search');
api('/rest/api/3/search');
req('/rest/api/3/search');
requestJira(unknown);"#,
    );
    let r = scan(&files, &cat);
    assert!(r.skipped.is_empty() && r.calls.is_empty() && r.report_only.is_empty());
    assert_eq!(r.unreadable.len(), 9);
    for (i, warning) in r.unreadable[..8].iter().enumerate() {
        assert_eq!(warning.line, i as u64 + 1);
        assert_eq!(
            warning.why,
            "This function may receive a retiring Jira address. We could not follow the call."
        );
    }
    assert!(
        r.unreadable[8]
            .why
            .starts_with("We could not read the address")
    );
}

#[test]
fn untraced_request_helpers_warn_only_for_jira_paths() {
    let (files, cat) = input(
        r#"function jiraFetch(path) { return sendThroughProxy(makePath(path)); }
jiraFetch('/rest/api/3/search');
get(connection, '/rest/agile/1.0/board/8/backlog');
requestJson(ctx, token, enabled ? '/rest/api/3/search' : '/other');
requestJson(ctx, token, '/other?url=/rest/api/3/search');
get(connection, '/metrics');
function request(path) { return path.length; }
request('/rest/api/3/search');
const data = new Map();
data.get('/rest/api/3/search');"#,
    );
    let r = scan(&files, &cat);
    assert!(r.skipped.is_empty() && r.calls.is_empty() && r.report_only.is_empty());
    assert_eq!(
        r.unreadable.iter().map(|c| c.line).collect::<Vec<_>>(),
        [2, 3, 4]
    );
}

#[test]
fn a_branch_in_a_path_builder_warns_at_the_request_only() {
    let (files, cat) = input(
        r#"function path(legacy) {
  if (legacy) return '/rest/api/3/search';
  return '/rest/api/3/search/jql';
}
axios.get(path(flag));
logJira(path(flag));
formatJira('/rest/api/3/search');
const current = () => '/rest/api/3/search/jql';
axios.get(current());
requestJson('/other', '/rest/api/3/search');
const choose = flag => flag ? '/rest/api/3/search' : '/other';
axios.get(choose(flag));
this.json(connection, flag ? '/rest/api/3/search' : '/other');"#,
    );
    let r = scan(&files, &cat);
    assert!(r.skipped.is_empty() && r.calls.is_empty() && r.report_only.is_empty());
    assert_eq!(
        r.unreadable.iter().map(|c| c.line).collect::<Vec<_>>(),
        [5, 12, 13]
    );
}

fn assert_silent_client(source: &str) {
    let (files, cat) = input(source);
    let r = scan(&files, &cat);
    assert!(r.skipped.is_empty() && r.calls.is_empty() && r.report_only.is_empty());
    assert!(r.unreadable.is_empty(), "{:?}", r.unreadable);
}

#[test]
fn client_prefix_on_another_host_is_silent() {
    assert_silent_client(
        "async function send(method, body) { return fetch(`https://example.org/api/${method}`, {method:'POST', body}); }
send(kind, {text});",
    );
}

#[test]
fn client_prefix_from_a_fixed_base_is_silent() {
    assert_silent_client(
        "const BASE = 'https://api.example.org/v1';
function send(path) { return fetch(`${BASE}/${path}`); }
send(value);",
    );
}

#[test]
fn client_prefix_with_an_issue_key_is_silent() {
    for base in ["https://${site}", "https://team.atlassian.net", "${base}"] {
        assert_silent_client(&format!(
            "function read(key) {{ return fetch(`{base}/rest/api/3/issue/${{key}}`); }}
read(value);"
        ));
    }
}

#[test]
fn client_prefix_for_a_storage_key_is_silent() {
    assert_silent_client(
        "function read(id) { return client.get('issue-decision:' + id); }
read(value);",
    );
}

#[test]
fn generic_clients_need_jira_evidence_for_an_unknown_address() {
    for method in ["axios.get", "client.get", "this.request"] {
        assert_silent_client(&format!(
            "{method}(x);
function get(u) {{ return {method}(u); }}
get(x);"
        ));
    }
    assert_silent_client(
        "function read(key) { return client.get('/v1/items/' + key); }
read(value);",
    );
}

#[test]
fn generic_clients_keep_warnings_for_unknown_jira_resources() {
    for prefix in [
        "https://team.atlassian.net/",
        "https://api.atlassian.com/",
        "/rest/api/3/",
        "/rest/agile/1.0/",
        "/rest/software/1.0/",
    ] {
        let (files, cat) = input(&format!(
            "axios.get('{prefix}' + x);
function get(u) {{ return axios.get('{prefix}' + u); }}
get(x);"
        ));
        let r = scan(&files, &cat);
        assert_eq!(
            r.unreadable.iter().map(|c| c.line).collect::<Vec<_>>(),
            [1, 3],
            "{prefix}"
        );
    }
}

#[test]
fn a_retry_is_not_a_second_client_invocation() {
    let (files, cat) = input(
        "async function load(path) {
  try { return await fetch(path); }
  catch { return load(path); }
}
load(value);",
    );
    let r = scan(&files, &cat);
    assert_eq!(r.unreadable.iter().map(|c| c.line).collect::<Vec<_>>(), [5]);
}

#[test]
fn generic_clients_do_not_warn_about_ids_in_fixed_resources() {
    assert_silent_client(
        "axios.get(`/rest/agile/1.0/board/${id}/sprint`);
client.get(`/rest/api/3/issue/${id}/comment`);
function project(id) { return client.get('/rest/api/3/project/' + id); }
project(key);",
    );
}

#[test]
fn keep_request_line_for_callback_and_object_references() {
    for indirect in ["urls.map(load);", "const api = {load}; api.load(w);"] {
        let (files, cat) = input(&format!(
            "function load(path) {{ return fetch(path); }}
load(value);
{indirect}"
        ));
        let r = scan(&files, &cat);
        assert_eq!(
            r.unreadable.iter().map(|c| c.line).collect::<Vec<_>>(),
            [1, 2],
            "{indirect}"
        );
    }
}

#[test]
fn keep_request_line_for_a_commonjs_export() {
    let (files, cat) = input(
        "function load(path) { return fetch(path); }
load('/rest/api/3/search');
module.exports = load;",
    );
    let files = [
        files[0].clone(),
        SourceFile {
            path: "src/use.ts".into(),
            text: "const read = require('./read'); read(w);".into(),
        },
    ];
    let r = scan(&files, &cat);
    assert_eq!(r.report_only.len(), 1);
    assert_eq!(r.unreadable.iter().map(|c| c.line).collect::<Vec<_>>(), [1]);
}

#[test]
fn keep_request_line_for_an_indirect_forge_forwarder() {
    let (files, cat) = input(
        "function load(path) { return requestJira(path); }
load(value);
urls.map(load);",
    );
    let r = scan(&files, &cat);
    assert_eq!(
        r.unreadable.iter().map(|c| c.line).collect::<Vec<_>>(),
        [1, 2]
    );
}

#[test]
fn keep_request_line_only_when_invocations_are_unaccounted_for() {
    let (files, cat) = input(
        "function load(path) { return fetch(path); }
load(value);
load(`${base}/rest/agile/1.0/${kind}/${id}/issue`);
load(`${base}/rest/api/3/issue/${id}`);
load(`/rest/api/3/status?x=${kind}`);",
    );
    let r = scan(&files, &cat);
    assert_eq!(
        r.unreadable.iter().map(|c| c.line).collect::<Vec<_>>(),
        [2, 3]
    );
}

#[test]
fn keep_request_line_out_of_a_fully_read_client() {
    assert_silent_client(
        "function load(path) { return fetch(path); }
load(`${base}/rest/api/3/issue/${id}`);",
    );
}

#[test]
fn recall_ternary_never_silently_picks_one_of_two_retirements() {
    let (files, cat) = input(
        r#"const path = old ? '/rest/api/3/search' : '/rest/agile/1.0/sprint/9/issue';
requestJira(path);
axios.get(path);
ask(api, path);"#,
    );
    let r = scan(&files, &cat);
    assert_eq!(
        r.unreadable.iter().map(|c| c.line).collect::<Vec<_>>(),
        [2, 3, 4]
    );
    assert!(r.calls.is_empty() && r.report_only.is_empty());
}
