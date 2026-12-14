use crate::*;
use serde::Deserialize;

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
    let r: Request = serde_json::from_str(input).map_err(|_| "Invalid request.")?;
    let files = &r.files;
    let id = || r.call_id.as_deref().ok_or("Missing call id.");
    let cat = || r.catalogue.as_ref().ok_or("Missing catalogue.");
    match operation {
        "scan" => serde_json::to_string(&scan(files, cat()?)),
        "repair" => serde_json::to_string(&repair(
            files,
            id()?,
            r.level.ok_or("Missing level.")?,
            cat()?,
        )),
        "swapOnly" => serde_json::to_string(&swap_only(files, id()?)),
        "toJs" => serde_json::to_string(&to_js(files)),
        _ => return Err("Unknown operation."),
    }
    .map_err(|_| "Cannot write result.")
}
