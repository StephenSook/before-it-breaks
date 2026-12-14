//! JSON boundary shared by the native and WebAssembly exports.
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct SourceFile {
    pub path: String,
    pub text: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Catalogue {
    pub built_at: String,
    pub entries: Vec<Entry>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    pub family: Option<String>,
    pub method: String,
    pub path: String,
    pub replacement: Option<Endpoint>,
    pub count_call: Option<String>,
    pub status: String,
    #[serde(flatten)]
    pub metadata: BTreeMap<String, serde_json::Value>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Endpoint {
    pub method: String,
    pub path: String,
}

#[derive(Default, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanReport {
    pub files_found: usize,
    pub files_read: usize,
    pub skipped: Vec<Skipped>,
    pub calls: Vec<CallFacts>,
    pub entries: BTreeMap<String, EntryPoint>,
    pub other_atlassian_calls: usize,
    pub other_uses: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Skipped {
    pub path: String,
    pub why: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct EntryPoint {
    pub file: String,
    pub r#fn: String,
    pub exported: bool,
    pub params: Vec<Input>,
}
#[derive(Debug, Serialize, Deserialize)]
pub struct Input {
    pub name: String,
    pub kind: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CallFacts {
    pub id: String,
    pub file: String,
    pub line: usize,
    pub call: Call,
    pub caller: String,
    pub r#as: String,
    pub route: String,
    pub params: Params,
    pub reads: Reads,
    pub r#loop: Loop,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fallback_value: Option<String>,
    pub scopes: Vec<String>,
    pub refusal_facts: RefusalFacts,
    pub unread: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Call {
    pub method: String,
    pub family: String,
    pub path: String,
    pub entry_id: String,
    pub which: String,
}

#[derive(Default, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RefusalFacts {
    pub writes_then_searches: bool,
    pub also_data_center: bool,
    pub connect_sign_in: bool,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Params {
    pub start_at: Parameter,
    pub max_results: Parameter,
    pub jql: Parameter,
    pub fields: Parameter,
    pub expand: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub validate_query: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub properties: Option<Vec<String>>,
}

impl Default for Params {
    fn default() -> Self {
        Self {
            start_at: Parameter::new("none"),
            max_results: Parameter::new("none"),
            jql: Parameter {
                bounded: Some("unknown".into()),
                ..Parameter::new("none")
            },
            fields: Parameter::new("none"),
            expand: vec![],
            validate_query: None,
            properties: None,
        }
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Parameter {
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub names: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bounded: Option<String>,
}

impl Parameter {
    pub(crate) fn new(kind: &str) -> Self {
        Self {
            kind: kind.into(),
            value: None,
            names: None,
            bounded: None,
        }
    }
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Reads {
    pub total: String,
    pub start_at: bool,
    pub max_results: bool,
    pub is_last: bool,
    pub issues: String,
    pub field_paths: Vec<String>,
    pub body_escapes: String,
}

impl Default for Reads {
    fn default() -> Self {
        Self {
            total: "no".into(),
            start_at: false,
            max_results: false,
            is_last: false,
            issues: "no".into(),
            field_paths: vec![],
            body_escapes: "no".into(),
        }
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Loop {
    pub kind: String,
    pub stops: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cap: Option<u32>,
}

impl Default for Loop {
    fn default() -> Self {
        Self {
            kind: "none".into(),
            stops: vec![],
            cap: None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    Cheap,
    Fallback,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
pub enum RepairOutcome {
    Patched {
        recipe: String,
        level: Level,
        files: Vec<SourceFile>,
        diff: String,
        patch_sha256: String,
        needs: Vec<String>,
        uses_approximate: bool,
    },
    Refused {
        code: String,
        message: String,
    },
}
