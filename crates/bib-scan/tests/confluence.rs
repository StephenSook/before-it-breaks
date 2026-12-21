use bib_scan::{Catalogue, Level, RepairOutcome, SourceFile, offer, repair, scan, swap_only};

const IMPORT: &str = "import api, { route } from '@forge/api';";
const GET: &str = "const r = await api.asUser().requestConfluence(route`/wiki/rest/api/content/${id}?expand=body.storage,version`);";
const TITLE: &str = "const data = await r.json(); return data.title;";

fn check(import: &str, read: &str, why: &str) {
    let cat: Catalogue =
        serde_json::from_str(include_str!("../../../packages/catalogue/data/core.json"))
            .expect("catalogue");
    let files = [SourceFile {
        path: "page.ts".into(),
        text: format!("{import}\nexport async function run(id: string) {{ {GET} {read} }}"),
    }];
    let report = scan(&files, &cat);
    assert_eq!(report.report_only.len(), 1, "{read}");
    let found = &report.report_only[0];
    let reason = found
        .reason
        .as_ref()
        .expect("explain why we cannot adapt the call");
    assert!(reason.message.contains(why), "{}", reason.message);
    assert!(reason.plan_for.is_some());
    assert!(offer(&files, &found.id, &cat).is_empty());
    assert_eq!(swap_only(&files, &found.id), files);
    assert!(
        matches!(repair(&files, &found.id, Level::Cheap, &cat), RepairOutcome::Refused(r) if r.message == reason.message)
    );
}

#[test]
fn a_nested_read_can_throw_even_when_the_binding_is_unused() {
    check(
        IMPORT,
        "const data = await r.json(); const unused = data.body.storage; return data.title;",
        "body.storage",
    );
}

#[test]
fn a_local_client_can_have_a_forge_name() {
    check(
        "import { route } from '@forge/api'; const api = customClient();",
        TITLE,
        "Forge",
    );
}

#[test]
fn a_local_tag_can_have_a_forge_name() {
    check(
        "import api from '@forge/api'; const route = tag;",
        TITLE,
        "Forge",
    );
}

#[test]
fn one_json_expression_can_run_twice() {
    check(
        IMPORT,
        "const get = async () => (await r.json()).title; return [await get(), await get()];",
        "response",
    );
    check(
        IMPORT,
        "for (const x of [1, 2]) console.log((await r.json()).title);",
        "response",
    );
}

#[test]
fn a_field_read_does_not_excuse_a_second_use_of_the_response() {
    check(
        IMPORT,
        "const data = await r.json(); if (!r.ok) return r.text(); return data.title;",
        "response",
    );
    check(
        IMPORT,
        "const data = await r.json(); return [data.title, await r.json()];",
        "response",
    );
}

#[test]
fn a_stored_object_cannot_escape_through_an_alias() {
    check(
        IMPORT,
        "const data = await r.json(); const alias = data; return [data.title, save(alias)];",
        "answer",
    );
    check(
        IMPORT,
        "const data = await r.json(); const alias = data.version; return [data.title, save(alias)];",
        "version",
    );
}
