use crate::*;
use bib_core::types::{Need, Pins, RunRecord, Walk};
use serde::Deserialize;

#[derive(Deserialize)]
struct Proof {
    pins: Pins,
    needs: Vec<Need>,
    runs: Vec<RunRecord>,
    walk: Option<Walk>,
}

#[derive(Deserialize)]
struct Answer {
    tagged: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    files: Vec<SourceFile>,
    call_id: Option<String>,
    level: Option<Level>,
    catalogue: Option<Catalogue>,
}

/// Use the same JSON input and output for both hosts. Malformed input must
/// never look like a successful scan with no findings.
pub fn run_json(operation: &str, input: &str) -> Result<String, &'static str> {
    if operation == "verdict" {
        let proof: Proof = serde_json::from_str(input).map_err(|_| "Invalid proof.")?;
        return serde_json::to_string(&bib_core::verdict(
            &proof.pins,
            &proof.needs,
            &proof.runs,
            proof.walk.as_ref(),
        ))
        .map_err(|_| "Cannot write verdict.");
    }
    if operation == "canonical" {
        let answer: Answer = serde_json::from_str(input).map_err(|_| "Invalid answer.")?;
        return Ok(match bib_core::canonical(&answer.tagged) {
            Ok(text) => serde_json::json!({"ok":true,"text":text}),
            Err(reason) => serde_json::json!({"ok":false,"why":reason.why}),
        }
        .to_string());
    }
    let r: Request = serde_json::from_str(input).map_err(|_| "Invalid request.")?;
    let files = &r.files;
    let id = || r.call_id.as_deref().ok_or("Missing call id.");
    let cat = || r.catalogue.as_ref().ok_or("Missing catalogue.");
    match operation {
        "scan" => serde_json::to_string(&scan(files, cat()?)),
        "functionNames" => serde_json::to_string(
            &files
                .first()
                .and_then(|file| parse::with_file(file, entry::function_names)),
        ),
        "offer" => serde_json::to_string(&offer(files, id()?, cat()?)),
        "repair" => serde_json::to_string(&repair(
            files,
            id()?,
            match r.level {
                Some(level) => level,
                None => offer(files, id()?, cat()?)
                    .first()
                    .copied()
                    .unwrap_or(Level::Cheap),
            },
            cat()?,
        )),
        "swapOnly" => serde_json::to_string(&swap_only(files, id()?)),
        "toJs" => serde_json::to_string(&to_js(files)),
        _ => return Err("Unknown operation."),
    }
    .map_err(|_| "Cannot write result.")
}
