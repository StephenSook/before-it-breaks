use bib_scan::{Catalogue, SourceFile, scan};

fn catalogue() -> Catalogue {
    serde_json::from_str(include_str!("../../../packages/catalogue/data/core.json"))
        .expect("core catalogue")
}

#[test]
fn sprint_property_write_is_read_and_retiring_field_write_is_reported() {
    let text = r#"async function store(sprintId, fieldId, values) {
    const saved = await asApp().requestJira(route`/rest/agile/1.0/sprint/${sprintId}/properties/startInfo`, {
        method: 'PUT',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
    });
    const changed = await asApp().requestJira(route`/rest/api/3/field/${fieldId}/context/defaultValue`, {
        method: 'PUT',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
    });
}"#;
    let report = scan(
        &[SourceFile {
            path: "settings.js".into(),
            text: text.into(),
        }],
        &catalogue(),
    );
    assert!(report.skipped.is_empty() && report.calls.is_empty());
    assert_eq!(report.report_only.len(), 1);
    let found = &report.report_only[0];
    assert_eq!(found.line, 7);
    assert_eq!(
        found.entry_id,
        "PUT /rest/api/3/field/{fieldId}/context/defaultValue"
    );
    assert!(report.unreadable.is_empty(), "{:?}", report.unreadable);
    assert_eq!(report.other_atlassian_calls, 1);
}

#[test]
fn count_files_and_only_real_calls() {
    let mut files: Vec<_> = ["js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts"]
        .iter()
        .map(|ext| SourceFile {
            path: format!("view.{ext}"),
            text: r#"// requestJira('/rest/api/3/search')
const note = "requestJira('/rest/api/3/search')";
requestJira('/rest/agile/1.0/board/42/backlog');
api.asApp().requestJira(route`/rest/api/3/myself`);"#
                .into(),
        })
        .collect();
    files.push(SourceFile {
        path: "bad.ts".into(),
        text: "function (".into(),
    });
    files.push(SourceFile {
        path: "tool.py".into(),
        text: String::new(),
    });
    let cat = catalogue();
    let report = scan(&files, &cat);
    assert_eq!(report.files_found, 10);
    assert_eq!(report.files_read, 8);
    assert_eq!(report.skipped.len(), 2);
    assert!(report.skipped.iter().all(|s| s.why.contains("X12")));
    assert_eq!(report.calls.len(), 8);
    assert_eq!(report.other_atlassian_calls, 8);
    assert!(
        report
            .calls
            .iter()
            .all(|c| c.call.which == bib_core::types::CallFactsCallWhich::V2 && c.line == 3)
    );
    let mut empty = cat;
    empty.entries.clear();
    assert!(scan(&files, &empty).calls.is_empty());
}

#[test]
fn scan_is_independent_of_upload_order() {
    let cat = catalogue();
    let mut files: Vec<_> = (0..200)
        .map(|n| SourceFile {
            path: format!("src/{n}.ts"),
            text: format!("requestJira('/rest/agile/1.0/sprint/{n}/issue');"),
        })
        .collect();
    let first = scan(&files, &cat);
    assert_eq!(first.calls.len(), 200);
    let mut seed = 1787u32;
    for i in (1..files.len()).rev() {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        files.swap(i, seed as usize % (i + 1));
    }
    assert_eq!(
        serde_json::to_vec(&first).unwrap(),
        serde_json::to_vec(&scan(&files, &cat)).unwrap()
    );
}

#[test]
fn jira_calls_cannot_disappear_behind_a_binding() {
    use bib_core::types::CallFactsAs::{App, Unknown, User};
    let text = r#"import {requestJira as ask} from '@forge/bridge';
const client=api.asApp();
const rj=client.requestJira;
const {requestJira: read}=client;
const key='requestJira';
const path='/rest/agile/1.0/sprint/42/issue';
client.requestJira(path);
rj(path);
read(path);
api.asUser()['requestJira'](path);
client[key](path);
ask(path);
requestJira(path);
client.requestJira(path, {method:'POST'});
client.requestJira('/rest/software/1.0/sprint/42/issue');"#;
    let r = scan(
        &[SourceFile {
            path: "a.js".into(),
            text: text.into(),
        }],
        &catalogue(),
    );
    assert!(r.skipped.is_empty());
    assert_eq!(
        r.calls.iter().map(|c| (c.line, c.r#as)).collect::<Vec<_>>(),
        [
            (7, App),
            (8, App),
            (9, App),
            (10, User),
            (11, App),
            (12, User),
            (13, Unknown)
        ]
    );
    assert_eq!(r.other_atlassian_calls, 2);
    assert!(r.unreadable.is_empty());
}

#[test]
fn list_each_unresolved_call_once_at_its_own_line() {
    let text = r#"import {requestJira as ask} from '@forge/api';
let path='/rest/api/3/myself';
if (board) path='/rest/agile/1.0/board/42/backlog';
ask(path);
api.asApp().requestJira(makePath(id));
api.asUser().requestJira(route`/rest/api/3/${resource}`);
api.asUser()[method](path);
api.asUser().requestConfluence(space());
fetch(`https://sample.atlassian.net/${part}`);
api.asApp().requestJira('/rest/agile/1.0/board/42/backlog');
fetch('https://example.org/');"#;
    let r = scan(
        &[SourceFile {
            path: "a.js".into(),
            text: text.into(),
        }],
        &catalogue(),
    );
    assert_eq!(r.calls.len(), 1);
    assert_eq!(r.calls[0].line, 10);
    assert_eq!(
        r.report_only.iter().map(|c| c.line).collect::<Vec<_>>(),
        [4]
    );
    assert_eq!(
        r.unreadable.iter().map(|u| u.line).collect::<Vec<_>>(),
        [4, 5, 6, 7, 8, 9]
    );
    assert!(
        r.unreadable
            .iter()
            .all(|u| u.file == "a.js" && !u.why.is_empty())
    );
}
