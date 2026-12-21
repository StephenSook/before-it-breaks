use bib_core::types::{
    CallFactsReadsBodyEscapes as Escape, CallFactsReadsTotal as Total, EntryPointParamsKind as Kind,
};
mod common;
use bib_scan::{SourceFile, scan};
use common::{catalogue, fixture};
use serde_json::Value;

fn check(actual: &Value, expected: &Value, path: &str) {
    if let Some(obj) = expected.as_object() {
        for (key, value) in obj {
            check(&actual[key], value, &format!("{path}.{key}"));
        }
    } else {
        assert_eq!(actual, expected, "{path}");
    }
}

#[test]
fn facts() {
    let cat = catalogue();
    for i in 1..=17 {
        let id = format!("S{i:02}");
        let (files, row) = fixture(&id);
        let report = scan(&files, &cat);
        assert!(report.skipped.is_empty(), "{id}: {:?}", report.skipped);
        assert_eq!(report.calls.len(), 1, "{id}");
        let f = &report.calls[0];
        assert!(cat.entries.iter().any(|e| e.id == f.call.entry_id));
        check(&serde_json::to_value(f).unwrap(), &row["facts"], &id);
    }
}

#[test]
fn follow_the_answer_through_bindings() {
    let file = SourceFile {
        path: "panel.ts".into(),
        text: r#"
function view({total:n = 0, issues: rows=[]}) {
    return [n, rows.map(({ fields: { summary: title } }) => title)];
}
async function list(board) {
    const r = await api.asApp().requestJira(route`/rest/agile/1.0/board/${board}/issue`)
    const body = (await r.json() as Answer) satisfies Page;
    const alias = body;
    return view(alias);
}"#
        .into(),
    };
    let report = scan(std::slice::from_ref(&file), &catalogue());
    let f = &report.calls[0];
    assert_eq!(f.reads.total, Total::Number);
    assert_eq!(f.reads.field_paths, ["fields.summary"]);
    assert!(f.unread.is_empty());
    let deep = SourceFile {
        text: file
            .text
            .replace("return view(alias)", "return pass(alias)")
            + "function pass(a){return view(a)}",
        ..file
    };
    assert!(!scan(&[deep], &catalogue()).calls[0].unread.is_empty());
}

#[test]
fn entry_points() {
    for i in 1..=17 {
        let (files, row) = fixture(&format!("S{i:02}"));
        let r = scan(&files, &catalogue());
        assert_eq!(
            serde_json::to_value(&r.entries[&r.calls[0].id]).unwrap(),
            row["entry"],
            "S{i}"
        );
    }
    let f=SourceFile{path:"a.ts".into(),text:"export function outer(){const inner=(rapidViewId:string, sprint:number, epicKey:string, size:number, label:string) => requestJira('/rest/api/3/search');}".into()};
    let report = scan(&[f], &catalogue());
    let entry = &report.entries[&report.calls[0].id];
    assert_eq!(entry.r#fn, "inner");
    assert!(!entry.exported);
    assert_eq!(
        entry.params.iter().map(|p| p.kind).collect::<Vec<_>>(),
        [
            Kind::Board,
            Kind::Sprint,
            Kind::Epic,
            Kind::Number,
            Kind::Text
        ]
    );
}

fn closure_entry(source: &str) -> Value {
    scanned_entry(&format!(
        "import api, {{ route }} from '@forge/api';\n{source}"
    ))
}

fn scanned_entry(source: &str) -> Value {
    let file = SourceFile {
        path: "list.ts".into(),
        text: source.to_owned(),
    };
    let report = scan(&[file], &catalogue());
    assert_eq!(report.calls.len(), 1, "{source}");
    serde_json::to_value(&report.entries[&report.calls[0].id]).expect("an entry serializes")
}

#[test]
fn closure_rejects_a_local_route_that_injects_an_offset() {
    let entry = scanned_entry(
        "import api, { route as forgeRoute } from '@forge/api';
        export function list(id) {
            const route = (parts, board) => forgeRoute([parts[0], parts[1] + '?startAt=', ''], board, (board - 1) * 50);
            return async () => api.asUser().requestJira(route`/rest/agile/1.0/board/${id}/issue`);
        }",
    );
    assert_eq!(entry["params"][0]["kind"], "unknown");
    assert_eq!(entry["nonModule"], true);
    assert!(entry.get("factory").is_none());
}

#[test]
fn closure_requires_the_forge_route_import() {
    for import in [
        "import api from '@forge/api';",
        "import api, { assumeTrustedRoute as route } from '@forge/api';",
        "import api from '@forge/api'; import { route } from '@forge/bridge';",
    ] {
        let entry = scanned_entry(&format!(
            "{import}
            export const list = id => () => api.asUser().requestJira(route`/rest/agile/1.0/board/${{id}}/issue`);"
        ));
        assert_eq!(entry["params"][0]["kind"], "unknown", "{import}");
        assert!(entry.get("factory").is_none());
    }
    unknown_closure(
        "export const list = id => () => api.asUser().requestJira(`/rest/agile/1.0/board/${id}/issue`);",
    );
}

#[test]
fn closure_accepts_an_imported_route_alias() {
    let entry = scanned_entry(
        "import api, { route as forgeRoute } from '@forge/api';
        export const list = id => () => api.asUser().requestJira(forgeRoute`/rest/agile/1.0/board/${id}/issue`);",
    );
    assert_eq!(entry["params"][0]["kind"], "board");
    assert_eq!(entry["factory"], serde_json::json!(["input"]));
}

#[test]
fn closure_supports_an_unnamed_default_factory() {
    let entry = closure_entry(
        "export default id => async () => api.asUser().requestJira(route`/rest/agile/1.0/board/${id}/issue`);",
    );
    assert_eq!(entry["fn"], "default");
    assert_eq!(entry["exported"], true);
    assert_eq!(entry["params"][0]["kind"], "board");
    assert_eq!(entry["factory"], serde_json::json!(["input"]));
}

#[test]
fn closure_marks_the_current_eligibility_rules() {
    let entry = closure_entry(
        "export const list = id => () => api.asUser().requestJira(route`/rest/agile/1.0/board/${id}/issue`);",
    );
    assert_eq!(entry["factoryVersion"], 1);
}

#[test]
fn closure_picks_the_sprint_in_the_middle() {
    let entry = closure_entry(
        "export const sprintIssues = (kind, id, startAt) => async () =>
            api.asUser().requestJira(route`/rest/agile/1.0/sprint/${id}/issue`);",
    );
    assert_eq!(
        entry["params"],
        serde_json::json!([{"name":"id","kind":"sprint"}])
    );
    assert_eq!(entry["fn"], "sprintIssues");
    assert_eq!(entry["exported"], true);
    assert!(entry.get("nonModule").is_none());
    assert_eq!(
        entry["factory"],
        serde_json::json!(["kind", "input", "startAt"])
    );
}

#[test]
fn closure_returned_by_name_picks_the_board() {
    let entry = closure_entry(
        "export function issues(boardId: string) {
            const read = async () => api.asUser().requestJira(
                route`/rest/agile/1.0/board/${boardId}/issue`);
            return read;
        }",
    );
    assert_eq!(
        entry["params"],
        serde_json::json!([{"name":"boardId","kind":"board"}])
    );
    assert_eq!(entry["fn"], "issues");
    assert_eq!(entry["exported"], true);
    assert!(entry.get("nonModule").is_none());
    assert_eq!(entry["factory"], serde_json::json!(["input"]));
}

fn unknown_closure(source: &str) {
    let entry = closure_entry(source);
    assert_eq!(entry["params"][0]["kind"], "unknown", "{source}");
    assert_eq!(entry["nonModule"], true, "{source}");
    assert!(entry.get("factory").is_none(), "{source}");
}

fn closure_with(statement: &str) -> String {
    format!(
        "export const list = id => async () => {{
            const res = await api.asUser().requestJira(route`/rest/agile/1.0/board/${{id}}/issue`);
            {statement}
            return res;
        }};"
    )
}

#[test]
fn closure_accepts_only_the_supported_globals() {
    for statement in [
        "if (!res.ok) throw new Error('Jira ' + res.status);",
        "if (!res.ok) throw new TypeError();",
        "if (!res.ok) throw new RangeError();",
        "JSON.parse(JSON.stringify(res.status));",
        "Boolean(Number(String(res.status)));",
        "Array.isArray(Object.keys(res));",
        "decodeURIComponent(encodeURIComponent(id));",
        "await Promise.resolve(res);",
    ] {
        let entry = closure_entry(&closure_with(statement));
        assert_eq!(
            entry["factory"],
            serde_json::json!(["input"]),
            "{statement}"
        );
    }
    for statement in [
        "Math.random();",
        "Date.now();",
        "globalThis.enabled;",
        "process.env;",
        "fetch('/other');",
        "setTimeout(() => {}, 0);",
        "otherGlobal();",
        "JSON.parse = () => null;",
    ] {
        unknown_closure(&closure_with(statement));
    }
    unknown_closure(&format!(
        "const Error = class {{}}; {}",
        closure_with("if (!res.ok) throw new Error();")
    ));
}

#[test]
fn closure_allows_console_only_as_a_call_statement() {
    let entry = closure_entry(&closure_with(
        "console.log(id); if (!res.ok) console.warn(res.status);",
    ));
    assert_eq!(entry["factory"], serde_json::json!(["input"]));
    for statement in [
        "const log = console.log;",
        "const value = console.log(id);",
        "if (console.log(id)) return [];",
        "return console.log(id);",
        "Promise.resolve(console.log);",
        "console.log(Math.random());",
    ] {
        unknown_closure(&closure_with(statement));
    }
}

#[test]
fn closure_refuses_a_caller_offset() {
    for offset in ["startAt", "start", "offset"] {
        unknown_closure(
            &"export const issues = (kind, id, OFFSET) => async () =>
                api.asUser().requestJira(route`/rest/agile/1.0/sprint/${id}/issue?startAt=${OFFSET}`);"
                .replace("OFFSET", offset),
        );
    }
}

#[test]
fn closure_refuses_a_defaulted_caller_offset() {
    for offset in ["startAt", "start", "offset"] {
        unknown_closure(
            &"export function issues(boardId, OFFSET = 0) {
                const read = async () => api.asUser().requestJira(
                    route`/rest/agile/1.0/board/${boardId}/issue?startAt=${OFFSET}`);
                return read;
            }"
            .replace("OFFSET", offset),
        );
    }
}

#[test]
fn closure_refuses_a_redeclared_input() {
    unknown_closure(
        "export function list(board) {
            var board = 9;
            return () => api.asUser().requestJira(route`/rest/agile/1.0/board/${board}/issue`);
        }",
    );
}

#[test]
fn closure_refuses_a_redeclared_factory() {
    unknown_closure(
        "export var list = board => () => api.asUser().requestJira(route`/rest/agile/1.0/board/${board}/issue`);
        var list = () => () => 9;",
    );
}

#[test]
fn closure_refuses_a_redeclared_return_value() {
    unknown_closure(
        "export function list(board) {
            var read = () => api.asUser().requestJira(route`/rest/agile/1.0/board/${board}/issue`);
            var read = () => 9;
            return read;
        }",
    );
}

#[test]
fn closure_with_a_second_address_input_stays_unknown() {
    unknown_closure(
        "export const issues = (boardId, kind) => async () =>
            api.asUser().requestJira(route`/rest/agile/1.0/board/${boardId}/issue?fields=${kind}`);",
    );
}

#[test]
fn closure_reading_a_module_variable_stays_unknown() {
    unknown_closure(
        "let enabled = true;
        export const issues = sprint => async () => {
            if (!enabled) return [];
            return api.asUser().requestJira(route`/rest/agile/1.0/sprint/${sprint}/issue`);
        };",
    );
    unknown_closure(
        "const label = 'June';
        export const issues = sprintId => async () => {
            const page = await api.asUser().requestJira(route`/rest/agile/1.0/sprint/${sprintId}/issue`);
            return { label, page };
        };",
    );
}

#[test]
fn closure_can_return_the_kind_alongside_the_page() {
    let entry = closure_entry(
        "function list(sprintId, kind) {
            async function read() {
                const page = await api.asUser().requestJira(route`/rest/agile/1.0/sprint/${sprintId}/issue`);
                return { kind, page };
            }
            return read;
        }",
    );
    assert_eq!(entry["fn"], "list");
    assert_eq!(entry["exported"], false);
    assert_eq!(entry["params"][0]["kind"], "sprint");
    assert_eq!(entry["factory"], serde_json::json!(["input", "kind"]));
}

#[test]
fn closure_requires_the_actual_parameter_in_the_matching_slot() {
    for (params, path) in [
        ("id", "board/7/issue?fields=${id}"),
        ("boardId", "sprint/${boardId}/issue"),
        ("other", "board/${other}/issue"),
        ("board, sprint", "board/${board}/sprint/${sprint}/issue"),
        ("id, mode", "board/${id}/issue"),
        ("id, startAt", "board/${id}/issue?startAt=${id}"),
        ("id, startAt", "board/${id}/issue?fields=${startAt}"),
        ("id", "board/${id + 1}/issue"),
    ] {
        unknown_closure(&format!(
            "export const issues = ({params}) => () => api.asUser().requestJira(route`/rest/agile/1.0/{path}`);"
        ));
    }
}

#[test]
fn closure_requires_a_stable_factory_and_no_inner_arguments() {
    for source in [
        "const list = id => (id) => CALL;",
        "const list = id => () => { const id = 7; return CALL; };",
        "const list = id => () => { id++; return CALL; };",
        "const list = async id => () => CALL;",
        "let list = id => () => CALL; list = () => () => 1;",
        "const list = (id, ...args) => () => CALL;",
        "const list = (id, kind) => () => kind ? CALL : null;",
        "const list = (id, startAt) => () => startAt ? OFFSET : null;",
    ] {
        unknown_closure(&source
            .replace("CALL", "api.asUser().requestJira(route`/rest/agile/1.0/board/${id}/issue`)")
            .replace("OFFSET", "api.asUser().requestJira(route`/rest/agile/1.0/board/${id}/issue?startAt=${startAt}`)"));
    }
}

#[test]
fn closure_uses_the_local_binding_when_exported_under_another_name() {
    let entry = closure_entry(
        "const list = board => () => api.asUser().requestJira(route`/rest/agile/1.0/board/${board}/issue`);
        const other = () => () => 1;
        export { list as issues, other as list };",
    );
    assert_eq!(entry["fn"], "list");
    assert_eq!(entry["exported"], false);
    assert_eq!(entry["factory"], serde_json::json!(["input"]));
}

fn check_input(params: &str, body: &str, kind: Kind, field: Option<&str>) {
    let cat = catalogue();
    let file = SourceFile {
        path: "list.ts".into(),
        text: format!(
            "export function list({params}) {{ {body} return requestJira('/rest/api/3/search'); }}"
        ),
    };
    let report = scan(&[file], &cat);
    let input = &report.entries[&report.calls[0].id].params[0];
    let json = serde_json::to_value(input).expect("an input serializes");
    assert_eq!(input.kind, kind, "{params} {body}");
    assert_eq!(
        json.get("field"),
        field.map(Value::from).as_ref(),
        "{params} {body}"
    );
}

#[test]
fn object_inputs_use_one_known_field() {
    check_input("boardId", "", Kind::Board, None);
    check_input("{ boardId, sprintId }", "", Kind::Unknown, None);
    check_input("{ boardId, ...rest }", "", Kind::Unknown, None);
    check_input("{ boardId: { id } }", "", Kind::Unknown, None);
    check_input("{ boardId }", "", Kind::Board, Some("boardId"));
    check_input("{ boardId = 1 } = {}", "", Kind::Board, Some("boardId"));
    check_input("{ sprintId }: Args", "", Kind::Sprint, Some("sprintId"));
    check_input("{ epicKey: id }", "", Kind::Epic, Some("epicKey"));
}

#[test]
fn member_inputs_use_only_one_field_of_the_parameter() {
    for body in [
        "read(payload.boardId, payload.sprintId);",
        "read(payload.boardId, payload.mode);",
        "read(payload.boardId, payload);",
        "read(payload[key]);",
        "payload.boardId = 2;",
        "function inner(payload) { return payload.boardId; }",
    ] {
        check_input("payload", body, Kind::Unknown, None);
    }
    check_input(
        "payload, mode",
        "read(payload.boardId);",
        Kind::Unknown,
        None,
    );
    check_input(
        "payload",
        "const id = payload.boardId;",
        Kind::Board,
        Some("boardId"),
    );
    check_input(
        "payload",
        "read(payload?.sprintId);",
        Kind::Sprint,
        Some("sprintId"),
    );
    check_input(
        "payload",
        "read(payload.jql, payload.jql);",
        Kind::Jql,
        Some("jql"),
    );
}

#[test]
fn follow_a_helper_return_and_ignore_unrelated_names() {
    let file = SourceFile {
        path: "read.ts".into(),
        text: r#"
const read = async (response) => (await response.json()) as Page;
export async function list(id) {
    const r=await requestJira(`/rest/agile/1.0/sprint/${id}/issue`);
    const answer=await read(r);
    return answer.issues[0]?.fields?.summary;
}
function other(answer){return answer.total;}
"#
        .into(),
    };
    let r = scan(&[file], &catalogue());
    let f = &r.calls[0];
    assert_eq!(f.reads.field_paths, ["fields.summary"]);
    assert!(f.unread.is_empty());
    assert_eq!(f.reads.total, Total::No);
}

#[test]
fn follow_a_named_consumer_one_file_away() {
    let source=SourceFile{path:"src/read.ts".into(),text:"export async function load(id){const r=await requestJira(`/rest/agile/1.0/sprint/${id}/issue`);return r.json()}".into()};
    let view=SourceFile{path:"src/ui/view.ts".into(),text:"import {load as get} from '../read.js';\nexport async function show(id){const answer=await get(id);return answer.total;}".into()};
    let files = [source, view];
    let r = scan(&files, &catalogue());
    let f = &r.calls[0];
    assert_eq!(f.reads.total, Total::Number);
    assert_eq!(f.reads.body_escapes, Escape::Returned);
    assert!(
        !f.unread.is_empty(),
        "a consumer is not a full return contract"
    );
    let mut other = files;
    other.reverse();
    assert_eq!(
        serde_json::to_value(scan(&other, &catalogue())).unwrap(),
        serde_json::to_value(&r).unwrap()
    );
    other.reverse();
    other[1].text = other[1].text.replace("../read.js", "../other.js");
    assert_eq!(scan(&other, &catalogue()).calls[0].reads.total, Total::No);
}

#[test]
fn computed_reads_must_resolve_to_a_real_key() {
    let cat = catalogue();
    let (mut files, _) = fixture("S03");
    let src = files[1].text.clone();
    for (key, known) in [("'key'", true), ("nameFromCaller", false)] {
        files[1].text = src.replace("?.key", &format!("?.[{key}]"));
        let r = scan(&files, &cat);
        let f = &r.calls[0];
        assert_eq!(f.unread.is_empty(), known);
        assert_eq!(f.reads.field_paths.iter().any(|s| s == "key"), known);
        if !known {
            assert!(matches!(
                bib_scan::repair(&files, &f.id, bib_scan::Level::Cheap, &cat),
                bib_scan::RepairOutcome::Refused(_)
            ));
        }
    }
}

#[test]
fn record_a_value_returned_on_request_failure() {
    let cat = catalogue();
    let (mut files, _) = fixture("S02");
    let scan_value = |files: &[_]| scan(files, &cat).calls.remove(0).fallback_value;
    assert_eq!(
        scan_value(&files).as_deref(),
        Some("if (!res.ok) return NOTHING;")
    );
    let before = &files[0].text.clone();
    files[0].text = before.replace("!res.ok", "res.status === 400 || res.status === 404");
    assert_eq!(
        scan_value(&files).as_deref(),
        Some("if (res.status === 400 || res.status === 404) return NOTHING;")
    );
    files[0].text = before.replace("return NOTHING;", "throw new Error();");
    assert_eq!(scan_value(&files), None);
}

#[test]
fn a_failed_retry_can_return_an_empty_list() {
    let (files, _) = fixture("S16");
    let report = scan(&files, &catalogue());
    assert_eq!(
        report.calls[0].fallback_value.as_deref(),
        Some("return [];")
    );
    assert_eq!(report.other_atlassian_calls, 1);
}
