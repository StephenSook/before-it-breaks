use bib_scan::{Catalogue, SourceFile};
use serde_json::Value;

pub fn catalogue() -> Catalogue {
    serde_json::from_str(include_str!(
        "../../../../packages/catalogue/data/core.json"
    ))
    .expect("core catalogue")
}

pub fn fixture(id: &str) -> (Vec<SourceFile>, Value) {
    let folder = if id.starts_with('S') {
        "shapes"
    } else {
        "refusals"
    };
    let path = format!(
        "{}/../../tests/golden/{folder}/{id}.json",
        env!("CARGO_MANIFEST_DIR")
    );
    let row: Value =
        serde_json::from_slice(&std::fs::read(path).expect("fixture file")).expect("fixture JSON");
    (
        serde_json::from_value(row["files"].clone()).expect("input files"),
        row,
    )
}
