mod common;
use bib_scan::{run_json, scan};
use common::{catalogue, fixture};

#[test]
fn same_json_at_both_boundaries() {
    let (files, _) = fixture("S02");
    let cat = catalogue();
    let report: bib_core::types::ScanReport = scan(&files, &cat);
    let request = serde_json::json!({"files":files,"catalogue":cat});
    assert_eq!(
        run_json("scan", &request.to_string()).unwrap(),
        serde_json::to_string(&report).unwrap()
    );
    for bad in ["{}", "not json", r#"{"files":1}"#] {
        assert!(run_json("scan", bad).is_err());
    }
    assert!(run_json("repair", &request.to_string()).is_err());
}

#[test]
fn use_the_core_for_both_proof_operations() {
    let rows: serde_json::Value =
        serde_json::from_str(include_str!("../../../tests/golden/verdicts.json"))
            .expect("verdicts");
    let row = &rows[0];
    let answer = run_json("verdict", &row.to_string()).expect("verdict");
    let result: serde_json::Value = serde_json::from_str(&answer).expect("verdict JSON");
    assert_eq!(result["result"], row["want"]["result"]);
    assert!(run_json("verdict", "{}").is_err());
    let encoded = run_json("canonical", r#"{"tagged":"[\"z\"]"}"#).expect("canonical");
    let result: serde_json::Value = serde_json::from_str(&encoded).expect("canonical JSON");
    assert_eq!(result, serde_json::json!({"ok":true,"text":"[\"z\"]"}));
}
