use bib_scan::{SourceFile, scan};
use serde_json::{Value, json};

fn files(text: &str) -> Vec<SourceFile> {
    vec![SourceFile {
        path: "load.ts".into(),
        text: text.into(),
    }]
}

fn catalogue() -> bib_scan::Catalogue {
    serde_json::from_str(include_str!("../../../packages/catalogue/data/core.json"))
        .expect("catalogue")
}

fn read(text: &str) -> Value {
    let report = scan(&files(text), &catalogue());
    assert!(report.skipped.is_empty(), "{text}");
    json!(report)
}

const PAGE: &str = "const response = await requestJira('/rest/api/3/search/jql?jql=project%3DX'); const page = await response.json();";

#[test]
fn only_actual_reads_of_this_answer_count() {
    for statement in [
        "return page.total || page.issues.length;",
        "return page.total || 0;",
        "return page.total ?? 0;",
        "return typeof page.total === 'number' ? page.total : page.issues.length;",
        "return page.total > page.issues.length;",
        "const {issues} = page; return offset + issues.length < (page.total ?? 0);",
        "more = offset < page.total;",
        "const { total: n = 0 } = page; return n;",
        "const issues = page.issues ?? []; return { total: issues.length };",
        "const {issues} = page; return { count: issues.length };",
        "return { totalIssues: page.issues.length };",
        "const found = page.issues.length; return {found};",
        "const totalIssues = page.issues.length; return totalIssues;",
        "return page['total'];",
    ] {
        let r = read(&format!("async function f() {{ {PAGE} {statement} }}"));
        assert_eq!(r["calls"][0]["alreadyMoved"], true, "{statement}");
        assert_eq!(r["usesMoved"], true);
        assert_eq!(
            r["calls"][0]["call"]["entryId"],
            "GET /rest/api/3/search/jql"
        );
    }
}

#[test]
fn ignores_other_totals_and_paging() {
    for statement in [
        "return page;",
        "return { pageSize: page.issues.length };",
        "return { success: true, issueCount: page.issues.length };",
        "return { count: page.issues.length, token: page.nextPageToken };",
        "return page.issues[0].fields.worklog.total;",
        "return page.issues[0].fields.comment.total;",
        "return page.issues[0].changelog.total;",
        "return page.issues.map(page => page.total);",
        "const c = await requestJira('/rest/api/3/search/approximate-count',{method:'POST'}); return {total:(await c.json()).count};",
        "page.total = another.count; return page.total;",
        "const stale = await requestJira('/rest/api/3/search'); return (await stale.json()).total;",
        "return page.issues.length;",
    ] {
        let r = read(&format!("async function f() {{ {PAGE} {statement} }}"));
        assert_eq!(r["usesMoved"], true);
        assert!(
            r["calls"]
                .as_array()
                .unwrap()
                .iter()
                .all(|c| c["alreadyMoved"].is_null()),
            "{statement}"
        );
    }
    let r = read(&format!(
        "async function f() {{let token; const all = []; do {{ {PAGE} all.push(...page.issues); token = page.nextPageToken; }} while (token); return {{ total: all.length }};}}"
    ));
    assert_eq!(r["calls"], json!([]));
    for path in [
        "issue/1/comment",
        "issue/2/worklog",
        "issue/3/changelog",
        "issue/createmeta",
        "user/search",
        "search/approximate-count",
    ] {
        let r = read(&format!(
            "async function f() {{const r = await requestJira('/rest/api/3/{path}');return (await r.json()).total;}}"
        ));
        assert!(r["usesMoved"].is_null());
    }
}

#[test]
fn catalogue_has_ten_moved_routes_without_new_retirements() {
    let mut hits = 0;
    for e in catalogue().entries {
        if !matches!(
            e.family,
            Some(bib_core::types::Family::BoardIssues | bib_core::types::Family::Search)
        ) {
            continue;
        }
        let route = e.replacement.unwrap();
        let path = ["boardId", "sprintId", "epicId", "epicIdOrKey"]
            .iter()
            .fold(route.path, |p, k| p.replace(&format!("{{{k}}}"), "7"));
        let r = read(&format!(
            "async function load() {{ const r = await requestJira('{path}', {{method:'{}'}}); return (await r.json()).total; }}",
            route.method
        ));
        assert_eq!(r["calls"][0]["alreadyMoved"], true, "{path}");
        hits += 1;
    }
    assert_eq!(hits, 10);
}

fn repair(request: &str, use_page: &str) -> Value {
    let src = format!(
        "export async function load(boardId: number, jql: string) {{
  const r = await api.asUser().requestJira({request});
  if (!r.ok) throw Error();
  const page = await r.json();
  {use_page}
}}"
    );
    let cat = catalogue();
    let input = files(&src);
    let report = scan(&input, &cat);
    let id = &report.calls[0].id;
    assert_eq!(bib_scan::swap_only(&input, id), input);
    json!(bib_scan::repair(&input, id, bib_scan::Level::Cheap, &cat))
}

#[test]
fn adds_only_the_matching_count() {
    for (request, output, count) in [
        (
            "route`/rest/software/1.0/board/${boardId}/backlog?maxResults=50`",
            "return {issues: page.issues, total: page.total || page.issues.length};",
            "/board/${boardId}/backlog/approximate-count",
        ),
        (
            "route`/rest/api/3/search/jql?jql=${jql}`",
            "return page.total ?? 0;",
            "/search/approximate-count",
        ),
        (
            "route`/rest/api/3/search/jql`, { method: 'POST', body: JSON.stringify({ jql, maxResults: 20 }) }",
            "const issues = page.issues || []; return { count: issues.length };",
            "/search/approximate-count",
        ),
        (
            "'/rest/api/3/search/jql?jql=project%3DX'",
            "return {found: page.issues.length};",
            "/search/approximate-count",
        ),
        (
            "route`/rest/software/1.0/board/42/issue`",
            "return typeof page.total === 'number' ? page.total : page.issues.length;",
            "/board/42/issue/approximate-count",
        ),
        (
            "route`/rest/software/1.0/board/42/issue`",
            "return page.total > page.issues.length;",
            "/board/42/issue/approximate-count",
        ),
    ] {
        let result = repair(request, output);
        assert_eq!(result["kind"], "patched", "{result}");
        let text = result["files"][0]["text"].as_str().unwrap();
        assert!(text.contains(request) && text.contains(count), "{text}");
        assert!(!text.contains("page.total"));
        assert_eq!(result["holdsTotal"], true);
        assert_eq!(result["usesApproximate"], true);
        assert_eq!(
            result["mustCatch"],
            if output.contains("issues:") {
                json!(["item", "count"])
            } else {
                json!(["count"])
            }
        );
        assert_eq!(read(text)["calls"], json!([]));
    }
}

#[test]
fn refuses_an_uncertain_question() {
    for (request, why) in [
        (
            "route`/rest/api/3/search/jql`, { method: 'POST', body: JSON.stringify({ jql: makeFilter() }) }",
            "JQL",
        ),
        ("route`/rest/api/3/search/jql?jql=${jql}&jql=other`", "JQL"),
        ("route`/rest/software/1.0/board/${choose()}/issue`", "board"),
        (
            "route`/rest/software/1.0/board/42/epic/none/issue`",
            "no epic",
        ),
    ] {
        let result = repair(request, "return page.total || 0;");
        assert_eq!(result["kind"], "refused");
        assert!(
            result["message"].as_str().unwrap().contains(why),
            "{result}"
        );
    }
}
