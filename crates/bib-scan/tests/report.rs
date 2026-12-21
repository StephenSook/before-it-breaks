use bib_core::types::EntryStatus;
use bib_scan::{Catalogue, Level, RepairOutcome, SourceFile, offer, repair, scan, swap_only};
use sha2::{Digest, Sha256};

const CORE: &str = include_str!("../../../packages/catalogue/data/core.json");

fn catalogue() -> Catalogue {
    serde_json::from_str(CORE).expect("core catalogue")
}

fn file(text: &str) -> SourceFile {
    SourceFile {
        path: "read.ts".into(),
        text: text.into(),
    }
}

#[test]
fn reports_both_locations_without_offering_a_patch() {
    let files = [file(
        "// caf\u{e9}\nrequestJira(route`/rest/api/3/field/${field?.id}/context/defaultValue?x=1`);\nrequestJira('/rest/api/3/workflow');",
    )];
    let cat = catalogue();
    let report = scan(&files, &cat);
    assert!(report.calls.is_empty() && report.entries.is_empty() && report.unreadable.is_empty());
    assert_eq!(report.other_atlassian_calls, 0);
    assert_eq!(report.report_only.len(), 2);
    for (i, path) in [
        "/rest/api/3/field/{fieldId}/context/defaultValue",
        "/rest/api/3/workflow",
    ]
    .iter()
    .enumerate()
    {
        let found = &report.report_only[i];
        let call = files[0]
            .text
            .lines()
            .nth(i + 1)
            .unwrap()
            .trim_end_matches(';');
        let start = files[0].text.find(call).unwrap();
        let end = start + call.len();
        let hash = Sha256::digest(call.as_bytes());
        assert_eq!(found.id, format!("read.ts:{start}:{end}:{hash:x}"));
        assert_eq!(found.file, "read.ts");
        assert_eq!(found.line, i as u64 + 2);
        assert_eq!(found.method, "GET");
        assert_eq!(&found.path, path);
        assert_eq!(found.entry_id, format!("GET {path}"));
        assert!(offer(&files, &found.id, &cat).is_empty());
        assert!(
            matches!(repair(&files, &found.id, Level::Cheap, &cat), RepairOutcome::Refused(r) if r.code == bib_core::types::RefusalId::X5)
        );
        assert_eq!(swap_only(&files, &found.id), files);
    }
}

#[test]
fn confluence_content_ids_accept_digits_and_holes_but_not_words() {
    let source = file(
        r#"requestConfluence('/wiki/rest/api/content/search?cql=type=page');
requestConfluence('/wiki/rest/api/content/abc');
requestConfluence('/wiki/rest/api/content/12a/child/comment');
requestConfluence(route`/wiki/rest/api/content/${'search'}`);
requestConfluence('/wiki/api/v2/pages/abc/children');
requestConfluence('/wiki/rest/api/content/123');
requestConfluence(route`/wiki/rest/api/content/${id}`);
requestConfluence('/wiki/rest/api/content/' + id);
requestConfluence(route`/wiki/rest/api/content/${id}/child/page`);
requestJira('/rest/api/3/fieldconfiguration/PROJ-1/fields');
requestJira('/rest/agile/1.0/epic/PROJ-1/issue');"#,
    );
    let report = scan(&[source], &catalogue());
    assert_eq!(
        report
            .report_only
            .iter()
            .map(|c| (c.line, c.entry_id.as_str()))
            .collect::<Vec<_>>(),
        [
            (6, "GET /wiki/rest/api/content/{id}"),
            (7, "GET /wiki/rest/api/content/{id}"),
            (8, "GET /wiki/rest/api/content/{id}"),
            (9, "GET /wiki/rest/api/content/{id}/child/{type}"),
            (10, "GET /rest/api/3/fieldconfiguration/{id}/fields"),
        ]
    );
    assert_eq!(report.other_atlassian_calls, 5);
    assert!(report.unreadable.is_empty());
    assert_eq!(report.calls.len(), 1);
    assert_eq!(report.calls[0].line, 11);
}

#[test]
fn every_site_has_one_outcome() {
    let source = file(
        r#"requestJira('/rest/api/3/search');
requestJira('/rest/api/3/workflow');
requestJira('/rest/api/3/group');
requestJira('/rest/api/3/priority/123');
requestJira('/rest/api/3/workflow', {method:'DELETE'});
requestJira('/rest/api/3/field/1/context');
requestJira('/rest/api/3/field/1/context/defaultValue/extra');
requestJira('/wiki/rest/api/content');
requestConfluence('/rest/api/3/search');
requestBitbucket('/wiki/rest/api/content');
requestGraph('/rest/api/3/workflow');
requestJira(endpoint);
requestJira('/rest/api/3/workflow', {method: verb});
requestBitbucket(`/2.0/${resource}`);
requestConfluence('/wiki/rest/api/content/7/child/comment');
requestConfluence('/wiki/rest/api/content/7/child/page');
requestBitbucket('/2.0/repositories');
requestConfluence('/wiki/api/v2/pages/42/children');"#,
    );
    let mut cat = catalogue();
    cat.entries.reverse();
    let r = scan(std::slice::from_ref(&source), &cat);
    assert_eq!(r.calls.iter().map(|c| c.line).collect::<Vec<_>>(), [1]);
    assert_eq!(
        r.report_only
            .iter()
            .map(|c| (c.line, c.path.as_str()))
            .collect::<Vec<_>>(),
        [
            (2, "/rest/api/3/workflow"),
            (3, "/rest/api/3/group"),
            (15, "/wiki/rest/api/content/{id}/child/comment"),
            (16, "/wiki/rest/api/content/{id}/child/{type}"),
            (17, "/repositories"),
            (18, "/pages/{id}/children"),
        ]
    );
    assert_eq!(
        r.unreadable.iter().map(|c| c.line).collect::<Vec<_>>(),
        [12, 13, 14]
    );
    assert_eq!(r.other_atlassian_calls, 8);
    assert_eq!(
        r.calls.len() + r.report_only.len() + r.unreadable.len() + r.other_atlassian_calls as usize,
        source.text.lines().count()
    );
}

// Use the public product field as an independent check on the narrower Rust contract.
#[test]
fn every_catalogue_row_uses_only_its_own_product() {
    let cat = catalogue();
    let raw: serde_json::Value = serde_json::from_str(CORE).unwrap();
    let entries = raw["entries"].as_array().unwrap();
    assert_eq!(entries.len(), 201);
    for (i, entry) in cat.entries.iter().enumerate() {
        let product = match entries[i]["product"].as_str().unwrap() {
            "jira" | "jira-software" | "jsm" | "jsm-assets" => "Jira",
            "confluence" => "Confluence",
            "bitbucket" => "Bitbucket",
            other => panic!("No caller for {other}"),
        };
        let mut path = entry.path.clone();
        while let Some(start) = path.find('{') {
            let end = path.find('}').unwrap();
            path.replace_range(start..=end, "42");
        }
        for caller in ["Jira", "Confluence", "Bitbucket"] {
            let source = file(&format!(
                "api.asApp().request{caller}('{path}', {{ method: '{}' }});",
                entry.method.to_lowercase()
            ));
            let r = scan(&[source], &cat);
            let active = caller == product && entry.status != EntryStatus::Withdrawn;
            let label = format!("{caller} {}", entry.id);
            assert_eq!(r.files_read, 1, "{label}");
            assert!(r.unreadable.is_empty(), "{label}");
            assert_eq!(r.other_atlassian_calls, u64::from(!active), "{label}");
            assert_eq!(
                r.calls.len(),
                usize::from(active && entry.family.is_some()),
                "{label}"
            );
            assert_eq!(
                r.report_only.len(),
                usize::from(active && entry.family.is_none()),
                "{label}"
            );
            for c in r.calls {
                assert_eq!(c.call.entry_id, entry.id, "{label}");
            }
            for c in r.report_only {
                assert_eq!(
                    (&c.entry_id, &c.method, &c.path),
                    (&entry.id, &entry.method, &entry.path),
                    "{label}"
                );
            }
        }
    }
}

#[test]
fn follows_a_path_or_forwarding_call_one_file_away() {
    let module = SourceFile {
        path: "src/routes.ts".into(),
        text: r#"export const workflow = '/rest/api/3/workflow';
export function field(id) { return route`/rest/api/3/field/${id}/context/defaultValue`; }
export const ask = (path, options) => api.asApp().requestJira(path, options);
export function remove(path) { return api.asUser().requestBitbucket(path, {method:'DELETE'}); }
export const wiki = '/wiki/rest/api/content';"#
            .into(),
    };
    let mut files = [
        file(
            r#"import {workflow as wf, field, ask as send, remove, wiki} from './src/routes.js';
const page = id => `${wiki}/${id}/child/comment`;
function read(url){ return requestConfluence(url); }
requestJira(wf);
send(field(fieldId), {method:'PUT'});
read(page(id));
remove(route`/2.0/repositories/${org}/${repo}/issues/${issue}`);
send('/rest/api/3/search');
send(wf, {method: verb});
read(wf);
read(getPath());"#,
        ),
        module,
    ];
    let cat = catalogue();
    let r = scan(&files, &cat);
    assert!(r.skipped.is_empty());
    assert_eq!(
        r.report_only
            .iter()
            .map(|c| (c.file.as_str(), c.line, c.entry_id.as_str()))
            .collect::<Vec<_>>(),
        [
            ("read.ts", 4, "GET /rest/api/3/workflow"),
            (
                "read.ts",
                5,
                "PUT /rest/api/3/field/{fieldId}/context/defaultValue"
            ),
            (
                "read.ts",
                6,
                "GET /wiki/rest/api/content/{id}/child/comment"
            ),
            (
                "read.ts",
                7,
                "DELETE /repositories/{workspace}/{repo_slug}/issues/{issue_id}"
            ),
        ]
    );
    assert_eq!(r.calls.len(), 1);
    assert_eq!(r.calls[0].line, 8);
    assert_eq!(r.calls[0].caller, bib_core::types::CallFactsCaller::Wrapper);
    assert_eq!(
        r.unreadable.iter().map(|u| u.line).collect::<Vec<_>>(),
        [9, 11]
    );
    assert_eq!(r.other_atlassian_calls, 1);
    files.reverse();
    assert_eq!(scan(&files, &cat), r);
}

#[test]
fn cannot_guess_a_changing_builder_or_an_unused_forwarder() {
    let paths = SourceFile {
        path: "paths.js".into(),
        text: "const privatePath='/rest/api/3/workflow'; export function path(){if(x) return privatePath;return next();}".into(),
    };
    let files = [
        file(
            r#"import {path, privatePath} from './paths';
function unused(path) { return requestJira(path); }
const make = id => '/rest/api/3/field/' + id + '/context/defaultValue';
requestJira(make(id));
requestJira(path());
requestJira(privatePath);
function other(make){ return requestJira(make(id)); }"#,
        ),
        paths,
    ];
    let r = scan(&files, &catalogue());
    assert_eq!(r.report_only.len(), 1);
    assert_eq!(r.report_only[0].line, 4);
    assert_eq!(
        r.unreadable.iter().map(|u| u.line).collect::<Vec<_>>(),
        [2, 5, 6, 7]
    );
    assert!(r.calls.is_empty());
    assert_eq!(r.other_atlassian_calls, 0);
}

#[test]
fn method_defaults_and_literal_children_survive_a_helper() {
    let src = file(
        r#"const call = (path, method = 'GET') => requestJira(path, { method, headers: {} });
const forward = (path, options = {method:'POST'}) => requestJira(path, options);
const child = type => `/wiki/rest/api/content/12/child/${type}`;
call('/rest/api/3/workflow');
call('/rest/api/3/fieldconfiguration/1', 'DELETE');
forward('/rest/api/3/workflow');
requestConfluence(child('comment'));
requestConfluence(child(kind));
call('/rest/api/3/workflow', maybe);
call('/rest/api/3/search');"#,
    );
    let mut cat = catalogue();
    let r = scan(std::slice::from_ref(&src), &cat);
    assert_eq!(
        r.report_only
            .iter()
            .map(|c| c.entry_id.as_str())
            .collect::<Vec<_>>(),
        [
            "GET /rest/api/3/workflow",
            "DELETE /rest/api/3/fieldconfiguration/{id}",
            "POST /rest/api/3/workflow",
            "GET /wiki/rest/api/content/{id}/child/comment",
            "GET /wiki/rest/api/content/{id}/child/{type}",
        ]
    );
    assert_eq!(r.calls.len(), 1);
    assert_eq!(r.unreadable.iter().map(|c| c.line).collect::<Vec<_>>(), [9]);
    assert_eq!(r.other_atlassian_calls, 0);
    assert_eq!(
        swap_only(std::slice::from_ref(&src), &r.calls[0].id),
        std::slice::from_ref(&src)
    );
    cat.entries
        .iter_mut()
        .find(|e| e.id == "GET /rest/api/3/search")
        .unwrap()
        .status = EntryStatus::Unknown;
    let unknown = scan(&[src], &cat);
    assert!(unknown.calls.is_empty());
    assert_eq!(unknown.report_only.len(), 6);
    assert_eq!(unknown.report_only[5].entry_id, "GET /rest/api/3/search");
}
