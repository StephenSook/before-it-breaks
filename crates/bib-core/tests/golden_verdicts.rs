use bib_core::{
    types::{CautionId, ControlState, Need, Pins, ReasonId, Result, RunRecord, Walk},
    verdict,
};
use serde::Deserialize;
use std::{collections::HashSet, fs, path::Path};

#[derive(Deserialize)]
struct Row {
    id: String,
    name: String,
    pins: Pins,
    needs: Vec<Need>,
    runs: Vec<RunRecord>,
    walk: Option<Walk>,
    want: Expected,
}

#[derive(Debug, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
struct Expected {
    result: Result,
    reason: ReasonId,
    control: ControlState,
    cautions: Vec<CautionId>,
}

#[test]
fn every_golden_verdict() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/golden/verdicts.json");
    let text = fs::read_to_string(path).expect("tests/golden/verdicts.json is required");
    let cases: Vec<Row> = serde_json::from_str(&text).expect("read golden verdicts");
    assert!(cases.len() >= 35, "incomplete verdict table");
    let mut seen = HashSet::new();
    let mut errors = Vec::new();
    for row in cases {
        assert!(seen.insert(row.id.clone()), "duplicate row {}", row.id);
        let v = verdict(&row.pins, &row.needs, &row.runs, row.walk.as_ref());
        assert_eq!(v.scope, row.pins.scope, "{}", row.id);
        assert!(!v.say.trim().is_empty() && v.say.is_ascii(), "{}", row.id);
        let actual = Expected {
            result: v.result,
            reason: v.reason,
            control: v.control,
            cautions: v.cautions,
        };
        if actual != row.want {
            errors.push(format!(
                "{} {}: expected {:?}, got {actual:?}",
                row.id, row.name, row.want
            ));
        }
    }
    assert!(errors.is_empty(), "{}", errors.join("\n"));
}
