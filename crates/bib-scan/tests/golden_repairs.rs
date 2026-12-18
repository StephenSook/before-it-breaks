mod common;
use bib_core::types::Need;
use bib_scan::{Level, repair, scan};
use common::{catalogue, fixture};

#[test]
fn plain_page_preserves_default_fields_on_a_bridge_string() {
    let files = [bib_scan::SourceFile {
        path: "read.js".into(),
        text: r#"import {requestJira} from '@forge/bridge';
export async function read() {
  const res = await requestJira("/rest/api/3/search?jql=project=DEMO");
  const page = await res.json();
  return page.issues.map(i => i.key);
}"#
        .into(),
    }];
    let cat = catalogue();
    let site = &scan(&files, &cat).calls[0];
    let bib_scan::RepairOutcome::Patched(patch) = repair(&files, &site.id, Level::Cheap, &cat)
    else {
        panic!("bridge page")
    };
    assert!(
        patch.files[0]
            .text
            .contains("/search/jql?jql=project=DEMO&fields=*navigable")
    );
}

#[test]
fn unsupported_page_loops_explain_why_they_were_refused() {
    let cat = catalogue();
    let capped = r#"async function readPages() {
  const keys = [];
  for (let startAt = 0; startAt < 150; startAt += 50) {
    const res = await api.asApp().requestJira(route`/rest/agile/1.0/board/7/issue?startAt=${startAt}&maxResults=50`);
    const page = await res.json();
    keys.push(...page.issues.map(issue => issue.key));
  }
  return keys;
}"#;
    let until_empty = capped.replace("startAt < 150; startAt += 50", ";").replace(
        "keys.push",
        "if (!page.issues.length) break; startAt += page.issues.length; keys.push",
    );
    for text in [until_empty, capped.into()] {
        let files = [bib_scan::SourceFile {
            path: "pages.js".into(),
            text,
        }];
        let id = &scan(&files, &cat).calls[0].id;
        assert!(bib_scan::offer(&files, id, &cat).is_empty());
        let bib_scan::RepairOutcome::Refused(reason) = repair(&files, id, Level::Cheap, &cat)
        else {
            panic!("expected a refusal");
        };
        assert_eq!(reason.code, bib_core::types::RefusalId::X5);
        assert_eq!(
            reason.message,
            "Line 4 reads pages in a loop. We have not built a repair for this loop shape."
        );
    }
}

#[test]
fn plain_page_loop_keeps_the_limit_and_error_exit() {
    let cat = catalogue();
    let source = include_str!("../../../tests/fixtures/offset-loop.js");
    let get =
        "requestJira(route`/rest/api/3/search?jql=project=X&startAt=${offset}&maxResults=50`)";
    let post = "requestJira('/rest/api/3/search', {method: 'POST', body: JSON.stringify({jql:'project=X', startAt:offset, maxResults:50})})";
    let params = source.replace("const address = route`/rest/api/3/search?jql=project=X&startAt=${offset}&maxResults=50`;",
        "const q = new URLSearchParams({jql:'project=X', startAt:offset});")
        .replace("requestJira(address)", "requestJira(route`/rest/api/3/search?${q}`)")
        .replace("offset +=", "offset = offset +");
    for text in [
        source.to_string(),
        source.replace("requestJira(address)", get),
        source.replace("requestJira(address)", post),
        params,
    ] {
        let files = [bib_scan::SourceFile {
            path: "read.js".into(),
            text,
        }];
        let id = &scan(&files, &cat).calls[0].id;
        assert_eq!(bib_scan::offer(&files, id, &cat), [Level::Fallback]);
        let bib_scan::RepairOutcome::Patched(patch) = repair(&files, id, Level::Fallback, &cat)
        else {
            panic!("offset page")
        };
        assert!(!patch.uses_approximate && patch.holds_total);
        assert!(patch.needs.contains(&Need::TwoPages));
        assert!(patch.needs.contains(&Need::WalkRequestCount));
        assert!(patch.must_catch.contains(&bib_core::types::HidWhat::Item));
        assert!(patch.diff.starts_with("NOT PROVEN."));
        let text = &patch.files[0].text;
        for part in [
            "while (keys.length < 250)",
            "if (!r.ok) break;",
            "nextPageToken",
            "withOldShape(",
            if files[0].text.contains("offset = offset +") {
                "offset = offset + page.issues.length"
            } else {
                "offset += page.issues.length"
            },
        ] {
            assert!(text.contains(part), "{part}");
        }
        if files[0].text.contains("requestJira(address)") {
            assert!(text.contains("address.value.slice("));
        }
    }
    for text in [
        source.replace("offset = 0", "offset = 25"),
        source.replace("offset += page.issues.length", "offset = 0"),
        source.replace(
            "offset +=",
            "await api.asUser().requestJira('/rest/api/3/issue', {method:'PUT'}); offset +=",
        ),
    ] {
        let files = [bib_scan::SourceFile {
            path: "read.js".into(),
            text,
        }];
        assert!(bib_scan::offer(&files, &scan(&files, &cat).calls[0].id, &cat).is_empty());
    }
}

#[test]
fn exact_page_restart_fits_the_existing_patch_budget() {
    let cat = catalogue();
    let files = [bib_scan::SourceFile {
        path: "read.js".into(),
        text: r#"import api, { route } from '@forge/api';
export async function read() {
  const res = await api.asUser().requestJira(
    route`/rest/api/3/search?jql=project=DEMO&maxResults=25`,
    { headers: { Accept: 'application/json' } },
  );
  return res.json();
}
"#
        .into(),
    }];
    let report = scan(&files, &cat);
    let bib_scan::RepairOutcome::Patched(patch) =
        repair(&files, &report.calls[0].id, Level::Fallback, &cat)
    else {
        panic!("exact search page")
    };
    // The original helper used 32 edits here. Keep the same headroom.
    let changes = patch
        .diff
        .lines()
        .filter(|line| {
            line.starts_with(['+', '-']) && !line.starts_with("+++") && !line.starts_with("---")
        })
        .count();
    assert!(changes <= 32, "{changes} lines");
    assert!(patch.diff.contains("seen.clear()"));
}

#[test]
fn adapter_avoids_existing_names_including_escaped_identifiers() {
    let cat = catalogue();
    let (mut files, _) = fixture("X1");
    let source = files
        .iter_mut()
        .find(|f| f.text.contains("requestJira"))
        .unwrap();
    source
        .text
        .push_str("\nconst withOldShape = 1, withOldSh\\u0061pe2 = 2;\n");
    let id = &scan(&files, &cat).calls[0].id;
    let bib_scan::RepairOutcome::Patched(patch) = repair(&files, id, Level::Cheap, &cat) else {
        panic!("a free name is available")
    };
    assert!(patch.diff.contains("function withOldShape3("));
    assert!(patch.diff.contains("withOldShape3(new URLSearchParams("));
}

#[test]
fn explain_workflow_refusal_at_the_call() {
    let cat = catalogue();
    let rows: Vec<serde_json::Value> =
        serde_json::from_str(include_str!("../../../tests/golden/breadth.json")).unwrap();
    let row = rows.iter().find(|row| row["id"] == "workflow").unwrap();
    let mut files: Vec<bib_scan::SourceFile> =
        serde_json::from_value(row["files"].clone()).unwrap();
    let call = |files: &[_]| scan(files, &cat).calls[0].clone();
    assert!(matches!(
        repair(&files, &call(&files).id, Level::Cheap, &cat),
        bib_scan::RepairOutcome::Patched(p) if p.diff.starts_with("NOT PROVEN.") && p.diff.contains("project workflows")
    ));
    files[0].text = files[0].text.replace("orderBy=name", "expand=transitions");
    let site = call(&files);
    let bib_scan::RepairOutcome::Refused(reason) = repair(&files, &site.id, Level::Cheap, &cat)
    else {
        panic!("workflow expansion must not be lost")
    };
    assert!(reason.message.contains(&format!("Line {}", site.line)));
    assert!(reason.message.contains("workflow") && reason.message.contains("expand"));
}

#[test]
fn refusal_words() {
    let cat = catalogue();
    for n in 1..=12 {
        let (files, row) = fixture(&format!("X{n}"));
        let report = scan(&files, &cat);
        // These used to require a jump. Walking from the first token is slower but keeps the page.
        if matches!(n, 1 | 2) {
            for level in [Level::Cheap, Level::Fallback] {
                let result = repair(&files, &report.calls[0].id, level, &cat);
                assert!(
                    matches!(result, bib_scan::RepairOutcome::Patched(ref p) if p.diff.contains("withOldShape") && p.diff.contains("skip")),
                    "X{n} {level:?}"
                );
            }
            continue;
        }
        if n == 12 {
            assert_eq!(report.skipped.len(), 2);
        } else if n == 4 {
            assert_eq!(report.unreadable.len(), 1);
            assert!(report.calls.is_empty());
        } else {
            assert!(!report.calls.is_empty(), "X{n}");
        }
        for id in report
            .calls
            .iter()
            .map(|f| f.id.clone())
            .chain(
                report
                    .unreadable
                    .iter()
                    .map(|u| format!("{}:{}", u.file, u.line)),
            )
            .chain((n == 12).then_some(String::new()))
        {
            for level in [Level::Cheap, Level::Fallback] {
                let result = serde_json::to_value(repair(&files, &id, level, &cat)).unwrap();
                assert_eq!(result["kind"], "refused");
                assert_eq!(result["code"], row["want"]["code"], "X{n}");
                assert_eq!(result["message"], row["want"]["message"], "X{n}");
            }
        }
    }
}

#[test]
fn breadth() {
    let cat = catalogue();
    let rows: Vec<serde_json::Value> =
        serde_json::from_str(include_str!("../../../tests/golden/breadth.json")).unwrap();
    assert!(!rows.is_empty());
    for row in rows {
        let files: Vec<_> = serde_json::from_value(row["files"].clone()).unwrap();
        let report = scan(&files, &cat);
        let f = &report.calls[0];
        let level = if row["level"] == "fallback" {
            Level::Fallback
        } else {
            Level::Cheap
        };
        let result = repair(&files, &f.id, level, &cat);
        let out = serde_json::to_value(&result).unwrap();
        assert_eq!(out["recipe"], row["recipe"], "{} {out}", row["id"]);
        assert!(f.unread.is_empty(), "{} {:?}", row["id"], f.unread);
        if let bib_scan::RepairOutcome::Patched(p) = result {
            assert!(scan(&p.files, &cat).calls.is_empty());
            if row["recipe"] == "A11" {
                assert!(p.holds_total);
                let only_count = f.params.max_results.value == Some(0.into());
                assert_eq!(
                    p.must_catch.contains(&bib_core::types::HidWhat::Item),
                    !only_count || level == Level::Fallback
                );
                assert_eq!(p.uses_approximate, level == Level::Cheap);
                assert!(
                    p.diff.contains("withOldShape") && p.diff.contains("developer.atlassian.com")
                );
                assert!(
                    p.diff
                        .lines()
                        .filter(|l| l.starts_with('+') && !l.starts_with("+++"))
                        .count()
                        < 40
                );
            }
        }
    }
}

#[test]
fn lost_parts() {
    let cat = catalogue();
    for part in ["names", "schema", "warningMessages", "changelog"] {
        let files = [bib_scan::SourceFile {
            path: "read.js".into(),
            text: format!(
                "async function read(jql) {{ const r=await api.asUser().requestJira(route`/rest/api/3/search?jql=${{jql}}`);const d=await r.json();return d.{part}; }}"
            ),
        }];
        let f = &scan(&files, &cat).calls[0];
        assert!(
            matches!(repair(&files,&f.id,Level::Cheap,&cat),bib_scan::RepairOutcome::Refused(r) if r.message.contains(part))
        );
    }
}

fn golden(id: &str, level: Level, recipe: &str) {
    let cat = catalogue();
    let (files, row) = fixture(id);
    let report = scan(&files, &cat);
    let call = &report.calls[0].id;
    let request = serde_json::json!({"files": files,"callId":call,"catalogue": cat});
    let levels = bib_scan::run_json("offer", &request.to_string()).expect("offered levels");
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&levels).expect("level list"),
        row["offer"],
        "{id}"
    );
    let result = repair(&files, call, level, &cat);
    let out = serde_json::to_value(&result).expect("repair JSON");
    let key = if level == Level::Cheap {
        "cheap"
    } else {
        "fallback"
    };
    assert_eq!(out["kind"], "patched", "{id} {key}: {}", out["message"]);
    assert_eq!(out["level"], key);
    assert_eq!(out["recipe"], recipe);
    assert_eq!(
        out["diff"]
            .as_str()
            .expect("patch text")
            .starts_with("NOT PROVEN."),
        recipe == "A6"
    );
    assert_eq!(
        out["usesApproximate"],
        recipe == "A2" || (recipe == "A5" && level == Level::Cheap)
    );
    assert_eq!(out["needs"], row["needs"]);
    assert_eq!(out["mustCatch"], row["mustCatch"][key]);
    assert_eq!(out["holdsTotal"], row["holdsTotal"]);
    assert_eq!(out["files"], row[key], "{id} {key}");
    let new: Vec<_> = serde_json::from_value(out["files"].clone()).expect("output files");
    let after = scan(&new, &cat);
    assert!(after.calls.is_empty() && after.skipped.is_empty());
    assert!(
        after.unreadable.is_empty(),
        "{id} {key}: {:?}",
        after.unreadable
    );
    assert!(after.other_atlassian_calls > 0, "{id} {key}");
    assert!(matches!(
        repair(&new, call, level, &cat),
        bib_scan::RepairOutcome::Refused(_)
    ));
}

#[test]
fn cheap() {
    golden("S01", Level::Cheap, "A1");
    for id in ["S02", "S03", "S09", "S17"] {
        golden(id, Level::Cheap, "A2");
    }
}

#[test]
fn count_only() {
    golden("S08", Level::Cheap, "A5");
    golden("S08", Level::Fallback, "A5");
    golden("S10", Level::Cheap, "A6");
    let cat = catalogue();
    for path in [
        "board/1/issue",
        "board/1/backlog",
        "board/1/epic/2/issue",
        "board/1/epic/none/issue",
        "board/1/sprint/3/issue",
        "epic/4/issue",
        "epic/none/issue",
        "sprint/5/issue",
    ] {
        for (read, expected) in [
            ("d.total", "A5"),
            ("d.total === 0", "A6"),
            ("d.total + 0", "A5"),
        ] {
            let files = [bib_scan::SourceFile {
                path: "read.js".into(),
                text: format!(
                    "export async function run() {{ const r = await api.asUser().requestJira(route`/rest/agile/1.0/{path}?maxResults=0`); const d = await r.json(); return {read}; }}"
                ),
            }];
            let report = scan(&files, &cat);
            let id = &report.calls[0].id;
            for level in [Level::Cheap, Level::Fallback] {
                let out = serde_json::to_value(repair(&files, id, level, &cat)).unwrap();
                if (expected == "A6" && level == Level::Fallback)
                    || (expected == "A5" && path.contains("none") && level == Level::Cheap)
                {
                    assert_eq!(out["kind"], "refused");
                    continue;
                }
                assert_eq!(out["recipe"], expected, "{path} {read} {level:?} {out}");
                let src = out["files"][0]["text"].as_str().unwrap();
                assert!(!src.contains("maxResults=0") && !src.contains("parent = null"));
                assert_eq!(
                    src.contains("approximate-count"),
                    expected == "A5" && level == Level::Cheap
                );
                assert_eq!(src.contains("nextPageToken"), level == Level::Fallback);
            }
        }
    }
}

#[test]
fn search_bodies_and_partial_moves() {
    golden("S12", Level::Cheap, "A8");
    golden("S12", Level::Fallback, "A8");
    golden("S14", Level::Cheap, "A9");
}

#[test]
fn do_not_guess() {
    let cat = catalogue();
    let (mut files, _) = fixture("S02");
    files[0].text = files[0]
        .text
        .replace("expand?: string;", "newField: string;");
    let r = scan(&files, &cat);
    assert!(matches!(
        repair(&files, &r.calls[0].id, Level::Cheap, &cat),
        bib_scan::RepairOutcome::Refused(_)
    ));
}

#[test]
fn new_permission() {
    let cat = catalogue();
    let (mut files, _) = fixture("S03");
    files[0].text = files[0].text.replace("    - read:jira-work\n", "");
    let r = scan(&files, &cat);
    let result = repair(&files, &r.calls[0].id, Level::Cheap, &cat);
    let bib_scan::RepairOutcome::Patched(bib_core::types::Patched { files, diff, .. }) = result
    else {
        panic!("{result:?}")
    };
    assert!(diff.contains("read:jira-work") && diff.contains("approve"));
    assert!(scan(&files, &cat).calls.is_empty());
}
#[test]
fn fallback() {
    golden("S01", Level::Fallback, "A10");
    for id in ["S02", "S03", "S09", "S17"] {
        golden(id, Level::Fallback, "A3");
    }
}
#[test]
fn swaps() {
    for i in 1..=17 {
        let (files, row) = fixture(&format!("S{i:02}"));
        let report = scan(&files, &catalogue());
        let id = &report.calls[0].id;
        let new = bib_scan::swap_only(&files, id);
        assert_eq!(serde_json::to_value(&new).unwrap(), row["swap"], "S{i}");
        assert_eq!(bib_scan::swap_only(&new, id), new);
        assert_eq!(bib_scan::swap_only(&files, "stale"), files);
    }
}

#[test]
fn avoid_shadowing_existing_names() {
    let cat = catalogue();
    let (mut files, _) = fixture("S03");
    let id = |files: &[_]| scan(files, &cat).calls[0].id.clone();
    for level in [Level::Cheap, Level::Fallback] {
        assert!(matches!(
            repair(&files, &id(&files), level, &cat),
            bib_scan::RepairOutcome::Patched(_)
        ));
    }
    files[1].text = String::from("const total = 7\n")
        + &files[1]
            .text
            .replace("first: body.issues", "prior: total, first: body.issues");
    assert!(files[1].text.contains("prior: total,"));
    for level in [Level::Cheap, Level::Fallback] {
        assert!(matches!(
            repair(&files, &id(&files), level, &cat),
            bib_scan::RepairOutcome::Refused(_)
        ));
    }
}

#[test]
fn insert_a_missing_scope_in_existing_manifests() {
    let cat = catalogue();
    for before in [
        "permissions:\n  scopes: [read:sprint:jira-software] # retained\n",
        "permissions:\n  external:\n    fetch:\n      backend: ['https://example.org']\n",
        "permissions: # retained\n  scopes: []\n",
        "modules: {}\n",
        "permissions:\n  scopes:\n    - read:jira-work\n",
    ] {
        let (mut files, _) = fixture("S03");
        files[0].text = before.replace('\n', "\r\n");
        let r = scan(&files, &cat);
        let result = repair(&files, &r.calls[0].id, Level::Cheap, &cat);
        let bib_scan::RepairOutcome::Patched(bib_core::types::Patched { files: next, .. }) = result
        else {
            panic!("{before}: {result:?}")
        };
        let manifest = &next[0].text;
        assert_eq!(manifest.matches("read:jira-work").count(), 1);
        assert!(!manifest.replace("\r\n", "").contains('\n'));
        for word in [
            "# retained",
            "read:sprint:jira-software",
            "https://example.org",
        ] {
            assert_eq!(before.contains(word), manifest.contains(word));
        }
        if before.contains("read:jira-work") {
            assert_eq!(files[0], next[0]);
        } else {
            assert!(manifest.contains("approve"));
        }
        let check = scan(&[next[0].clone(), files[1].clone()], &cat);
        assert!(check.calls[0].scopes.iter().any(|s| s == "read:jira-work"));
    }
}

#[test]
fn remove_only_a_retry_of_the_same_question() {
    let cat = catalogue();
    for id in ["S15", "S16"] {
        golden(id, Level::Cheap, "A9");
        let (mut files, _) = fixture(id);
        files[0].text = files[0].text.replacen("maxResults=", "maxResults=1", 1);
        let r = scan(&files, &cat);
        assert!(
            bib_scan::offer(&files, &r.calls[0].id, &cat).is_empty(),
            "{id}"
        );
    }
}

#[test]
fn no_epic_totals_only_count_pages() {
    let cat = catalogue();
    for path in ["board/${sprintId}/epic/none/issue", "epic/none/issue"] {
        let (mut files, _) = fixture("S03");
        files[1].text = files[1].text.replace("sprint/${sprintId}/issue", path);
        let r = scan(&files, &cat);
        let f = &r.calls[0];
        let entry = cat
            .entries
            .iter()
            .find(|e| e.id == f.call.entry_id)
            .expect("catalogue entry");
        assert!(entry.path.ends_with("epic/none/issue"));
        assert!(entry.count_call.is_none());
        assert_eq!(bib_scan::offer(&files, &f.id, &cat), [Level::Fallback]);
        let bib_scan::RepairOutcome::Refused(reason) = repair(&files, &f.id, Level::Cheap, &cat)
        else {
            panic!("no matching count call")
        };
        assert_eq!(
            reason.message,
            "The filter parent = null can miss items with no epic. Count the items on each page instead."
        );
        let bib_scan::RepairOutcome::Patched(patch) = repair(&files, &f.id, Level::Fallback, &cat)
        else {
            panic!("expected page count")
        };
        assert!(patch.holds_total && !patch.uses_approximate);
        assert_eq!(patch.must_catch, [bib_core::types::HidWhat::Item]);
        let code = &patch.files[1].text;
        assert!(code.contains(&format!("{path}?fields=status&maxResults=5000")));
        assert!(code.contains("total += page.issues.length"));
        assert!(!code.contains("approximate-count") && !code.contains("parent = null"));
    }
}

#[test]
fn token_loops() {
    for id in ["S04", "S05", "S06", "S07", "S13"] {
        golden(id, Level::Cheap, "A4");
    }
}

#[test]
fn loops_with_other_uses_of_the_offset_are_not_rewritten() {
    let cat = catalogue();
    for (id, before, after) in [
        ("S04", "return keys;", "return [startAt, keys];"),
        ("S05", "let start = 0;", "let start = 100;"),
        ("S06", "issue.key", "startAt + issue.key"),
        ("S06", "return out", "return out.slice(0, startAt)"),
        ("S07", "let total = 0;", "let total = 0; let nextPageToken;"),
        ("S13", "load(0)", "load(25)"),
    ] {
        let (mut files, _) = fixture(id);
        assert!(files[0].text.contains(before));
        files[0].text = files[0].text.replace(before, after);
        let report = scan(&files, &cat);
        assert!(
            bib_scan::offer(&files, &report.calls[0].id, &cat).is_empty(),
            "{id}"
        );
    }
}

#[test]
fn search_default_fields() {
    golden("S11", Level::Cheap, "A7");
    let cat = catalogue();
    let (mut files, _) = fixture("S11");
    let file = &mut files[0];
    file.text = file
        .text
        .replace("maxResults=10", "maxResults=10&fields=status");
    let report = scan(&files, &cat);
    let bib_scan::RepairOutcome::Patched(patch) =
        repair(&files, &report.calls[0].id, Level::Cheap, &cat)
    else {
        panic!("explicit fields")
    };
    assert!(patch.files[0].text.contains("fields=status"));
    assert!(!patch.files[0].text.contains("*navigable"));
}

#[test]
fn helper_requires_all_sites() {
    let cat = catalogue();
    let rows: Vec<serde_json::Value> =
        serde_json::from_str(include_str!("../../../tests/golden/breadth.json")).unwrap();
    for id in ["local-helper", "imported-helper"] {
        let row = rows.iter().find(|row| row["id"] == id).unwrap();
        let mut files: Vec<bib_scan::SourceFile> =
            serde_json::from_value(row["files"].clone()).unwrap();
        let report = scan(&files, &cat);
        assert_eq!(report.calls.len(), 1);
        let call = &report.calls[0].id;
        assert!(matches!(
            repair(&files, call, Level::Cheap, &cat),
            bib_scan::RepairOutcome::Patched(_)
        ));
        assert_ne!(bib_scan::swap_only(&files, call), files);
        for other in ["get(otherPath);", "const readMore = get;"] {
            files[0].text.push_str(other);
            let report = scan(&files, &cat);
            let call = &report.calls[0].id;
            assert!(matches!(
                repair(&files, call, Level::Cheap, &cat),
                bib_scan::RepairOutcome::Refused(_)
            ));
            assert_eq!(bib_scan::swap_only(&files, call), files);
            let end = files[0].text.len() - other.len();
            files[0].text.truncate(end);
        }
    }
}
