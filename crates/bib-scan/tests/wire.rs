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
