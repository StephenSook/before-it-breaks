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
    for i in 1..=14 {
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
    assert_eq!(f.reads.total, "number");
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
    for i in 1..=14 {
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
        entry
            .params
            .iter()
            .map(|p| p.kind.as_str())
            .collect::<Vec<_>>(),
        ["board", "sprint", "epic", "number", "text"]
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
    assert_eq!(f.reads.total, "no");
}
