use bib_core::types::{
    BestInput, BoxRun, Check, Pins, Receipt, RepairOutcome, RunRecord, ScanReport, ScanSource,
    StepResult, Walk,
};
use serde::{Serialize, de::DeserializeOwned};
use serde_json::{Value, json};

fn round_trip<T: DeserializeOwned + Serialize>(value: &Value) {
    let data: T = serde_json::from_value(value.clone()).expect("read the contract");
    assert_eq!(
        serde_json::to_value(data).expect("write the contract"),
        *value
    );
}

fn closed<T: DeserializeOwned + Serialize>(mut value: Value) {
    round_trip::<T>(&value);
    value["extra"] = json!(true);
    assert!(serde_json::from_value::<T>(value).is_err());
}

#[test]
fn proof_records_are_closed_and_keep_their_exact_names() {
    closed::<Pins>(json!({
        "who":"u","argsSha256":"a","attemptId":"id","unread":0,"scope":"code",
        "oldExecutedSha256":"o","newExecutedSha256":"n","swapExecutedSha256":"s",
        "sourceSha256":"src","patchSha256":"p","targetSha256":"t","holdsTotal":false,
        "now":123,"seed":0,"mustCatch":["item","count"]
    }));
    let run = json!({
        "which":"old2","attemptId":"id","executedSha256":"o","argsSha256":"a","who":"u",
        "now":123,"seed":0,"state":"ok","usedOld":true,"usedNew":false,"usedCount":false,"wantedWrites":[],
        "failures":[{"role":"other","path":"/items","status":200,"kind":"bad-body"}],
        "jiraTotal":2,"notComparable":"Map",
        "refusals":[],"targetsSha256":["t"],"readStorage":false,"codeAskedAs":"user",
        "covers":["fields-present"],"requests":1,"items":2,"pointsEstimate":3,"ms":4,"startedAt":"now"
    });
    closed::<RunRecord>(run.clone());
    round_trip::<StepResult>(&json!({"run":run,"shown":null}));
    let mut step = json!({"run":run,"shown":null});
    step["run"]["answerText"] = json!("secret");
    assert!(serde_json::from_value::<StepResult>(step).is_err());
    closed::<Walk>(json!({
        "attemptId":"id","who":"u","targetSha256":"t","failures":0,"items":2,
        "uniqueIds":2,"idsSha256":"a","pages":1,"ended":"empty-page","startedAt":"now"
    }));
    let mut receipt = json!({
        "v":1,"keyName":"k","scope":"call","control":"not-run","result":"NOT PROVEN",
        "reason":"read-failed","cautions":["call-only"],"app":"test","sourceSha256":"s",
        "patchSha256":"p","inputsSha256":"i","siteHash":"s","accountHash":"u","old":"a",
        "new":"b","old2":"a","shown":{"old":null,"new":null,"counted":null},
        "executed":{"old":"o","new":"n"},"madeAt":1,"callEnds":null,"signature":"sig"
    });
    closed::<Receipt>(receipt.clone());
    receipt["v"] = json!(2);
    assert!(serde_json::from_value::<Receipt>(receipt).is_err());
}

#[test]
fn variants_and_nullable_fields_round_trip() {
    round_trip::<RepairOutcome>(&json!({"kind":"refused","code":"X12","message":"stop"}));
    round_trip::<RepairOutcome>(
        &json!({"kind":"patched","recipe":"A10","level":"cheap","files":[],
        "diff":"x","patchSha256":"p","needs":["two-pages"],"usesApproximate":true,
        "mustCatch":["item","count"],"holdsTotal":true}),
    );
    round_trip::<ScanReport>(&json!({
        "filesFound":1,"filesRead":1,"skipped":[],"calls":[],"reportOnly":[],"entries":{},
        "unreadable":[{"file":"a.js","line":5,"why":"The address changes."}],
        "otherAtlassianCalls":0,"otherUses":[]
    }));
    round_trip::<ScanSource>(&json!({"kind":"repo","url":"site","ref":"main"}));
    round_trip::<BestInput>(
        &json!({"args":[1,null,{"k":false}],"label":"test","items":2,"pointsEstimate":3}),
    );
    round_trip::<BestInput>(&json!({"none":"too-big"}));
    round_trip::<BoxRun>(
        &json!({"state":"stopped","stoppedBy":"maxRequestBytes","tape":[],"refusals":[],"cpuMs":1,"peakBytes":2}),
    );
    round_trip::<Check>(
        &json!({"word":"SAME ANSWER","shown":{"old":null,"new":null,"counted":null},"cautions":[]}),
    );
    assert!(
        serde_json::from_value::<Check>(json!({"word":"SAME ANSWER","shown":{},"cautions":[]}))
            .is_err()
    );
}
