mod common;
use bib_scan::{Level, repair, scan};
use common::{catalogue, fixture};

#[test]
fn refusal_words() {
    let cat = catalogue();
    for n in 1..=12 {
        let (files, row) = fixture(&format!("X{n}"));
        let report = scan(&files, &cat);
        if n == 12 {
            assert_eq!(report.skipped.len(), 2);
        } else {
            assert!(!report.calls.is_empty(), "X{n}");
        }
        for id in report
            .calls
            .iter()
            .map(|f| f.id.as_str())
            .chain((n == 12).then_some(""))
        {
            for level in [Level::Cheap, Level::Fallback] {
                let result = serde_json::to_value(repair(&files, id, level, &cat)).unwrap();
                assert_eq!(result["kind"], "refused");
                assert_eq!(result["code"], row["want"]["code"], "X{n}");
                assert_eq!(result["message"], row["want"]["message"], "X{n}");
            }
        }
    }
}
