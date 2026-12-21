// Run node scripts/make-rust-types.mjs after changing packages/contracts/src/index.ts.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SourceFile {
    pub path: String,
    pub text: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Family {
    #[serde(rename = "board-issues")]
    BoardIssues,
    #[serde(rename = "search")]
    Search,
    #[serde(rename = "workflow-search")]
    WorkflowSearch,
    #[serde(rename = "confluence")]
    Confluence,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum CallFactsCallMethod {
    #[serde(rename = "GET")]
    Get,
    #[serde(rename = "POST")]
    Post,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum CallFactsCallWhich {
    #[serde(rename = "1")]
    V1,
    #[serde(rename = "2")]
    V2,
    #[serde(rename = "3")]
    V3,
    #[serde(rename = "4")]
    V4,
    #[serde(rename = "5")]
    V5,
    #[serde(rename = "6")]
    V6,
    #[serde(rename = "7")]
    V7,
    #[serde(rename = "8")]
    V8,
    #[serde(rename = "search")]
    Search,
    #[serde(rename = "workflow-search")]
    WorkflowSearch,
    #[serde(rename = "confluence")]
    Confluence,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CallFactsCall {
    pub method: CallFactsCallMethod,
    pub family: Family,
    pub path: String,
    #[serde(rename = "entryId")]
    pub entry_id: String,
    pub which: CallFactsCallWhich,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum CallFactsCaller {
    #[serde(rename = "requestConfluence")]
    RequestConfluence,
    #[serde(rename = "requestJira")]
    RequestJira,
    #[serde(rename = "bridge.requestJira")]
    BridgeRequestJira,
    #[serde(rename = "fetch")]
    Fetch,
    #[serde(rename = "wrapper")]
    Wrapper,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum CallFactsAs {
    #[serde(rename = "user")]
    User,
    #[serde(rename = "app")]
    App,
    #[serde(rename = "unknown")]
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum CallFactsRoute {
    #[serde(rename = "route-tag")]
    RouteTag,
    #[serde(rename = "trusted-route")]
    TrustedRoute,
    #[serde(rename = "string")]
    String,
    #[serde(rename = "url-params")]
    UrlParams,
    #[serde(rename = "not-readable")]
    NotReadable,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum CallFactsParamsStartAtKind {
    #[serde(rename = "none")]
    None,
    #[serde(rename = "zero")]
    Zero,
    #[serde(rename = "fixed")]
    Fixed,
    #[serde(rename = "moves-in-loop")]
    MovesInLoop,
    #[serde(rename = "from-caller")]
    FromCaller,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CallFactsParamsStartAt {
    pub kind: CallFactsParamsStartAtKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<serde_json::Number>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum CallFactsParamsMaxResultsKind {
    #[serde(rename = "none")]
    None,
    #[serde(rename = "fixed")]
    Fixed,
    #[serde(rename = "from-caller")]
    FromCaller,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CallFactsParamsMaxResults {
    pub kind: CallFactsParamsMaxResultsKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<serde_json::Number>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum CallFactsParamsJqlKind {
    #[serde(rename = "none")]
    None,
    #[serde(rename = "fixed")]
    Fixed,
    #[serde(rename = "built")]
    Built,
    #[serde(rename = "from-caller")]
    FromCaller,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum CallFactsParamsJqlBounded {
    #[serde(rename = "yes")]
    Yes,
    #[serde(rename = "no")]
    No,
    #[serde(rename = "unknown")]
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CallFactsParamsJql {
    pub kind: CallFactsParamsJqlKind,
    pub bounded: CallFactsParamsJqlBounded,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum CallFactsParamsFieldsKind {
    #[serde(rename = "none")]
    None,
    #[serde(rename = "fixed")]
    Fixed,
    #[serde(rename = "built")]
    Built,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CallFactsParamsFields {
    pub kind: CallFactsParamsFieldsKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub names: Option<Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CallFactsParams {
    #[serde(rename = "startAt")]
    pub start_at: CallFactsParamsStartAt,
    #[serde(rename = "maxResults")]
    pub max_results: CallFactsParamsMaxResults,
    pub jql: CallFactsParamsJql,
    pub fields: CallFactsParamsFields,
    pub expand: Vec<String>,
    #[serde(rename = "validateQuery", skip_serializing_if = "Option::is_none")]
    pub validate_query: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub properties: Option<Vec<String>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum CallFactsReadsTotal {
    #[serde(rename = "no")]
    No,
    #[serde(rename = "number")]
    Number,
    #[serde(rename = "loop-end-only")]
    LoopEndOnly,
    #[serde(rename = "zero-check-only")]
    ZeroCheckOnly,
    #[serde(rename = "guarded-fallback")]
    GuardedFallback,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum CallFactsReadsIssues {
    #[serde(rename = "no")]
    No,
    #[serde(rename = "items")]
    Items,
    #[serde(rename = "length")]
    Length,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum CallFactsReadsBodyEscapes {
    #[serde(rename = "no")]
    No,
    #[serde(rename = "returned")]
    Returned,
    #[serde(rename = "spread")]
    Spread,
    #[serde(rename = "stringified")]
    Stringified,
    #[serde(rename = "sent-to-page")]
    SentToPage,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CallFactsReads {
    pub total: CallFactsReadsTotal,
    #[serde(rename = "startAt")]
    pub start_at: bool,
    #[serde(rename = "maxResults")]
    pub max_results: bool,
    #[serde(rename = "isLast")]
    pub is_last: bool,
    pub issues: CallFactsReadsIssues,
    #[serde(rename = "fieldPaths")]
    pub field_paths: Vec<String>,
    #[serde(rename = "bodyEscapes")]
    pub body_escapes: CallFactsReadsBodyEscapes,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum CallFactsLoopKind {
    #[serde(rename = "none")]
    None,
    #[serde(rename = "while")]
    While,
    #[serde(rename = "do")]
    Do,
    #[serde(rename = "for")]
    For,
    #[serde(rename = "recursion")]
    Recursion,
    #[serde(rename = "parallel")]
    Parallel,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum CallFactsLoopStops {
    #[serde(rename = "total")]
    Total,
    #[serde(rename = "short-page")]
    ShortPage,
    #[serde(rename = "empty-page")]
    EmptyPage,
    #[serde(rename = "isLast")]
    IsLast,
    #[serde(rename = "cap")]
    Cap,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CallFactsLoop {
    pub kind: CallFactsLoopKind,
    pub stops: Vec<CallFactsLoopStops>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cap: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CallFactsRefusalFacts {
    #[serde(rename = "writesThenSearches")]
    pub writes_then_searches: bool,
    #[serde(rename = "alsoDataCenter")]
    pub also_data_center: bool,
    #[serde(rename = "connectSignIn")]
    pub connect_sign_in: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CallFacts {
    #[serde(rename = "alreadyMoved", skip_serializing_if = "Option::is_none")]
    pub already_moved: Option<bool>,
    pub id: String,
    pub file: String,
    pub line: u64,
    pub call: CallFactsCall,
    pub caller: CallFactsCaller,
    #[serde(rename = "as")]
    pub r#as: CallFactsAs,
    pub route: CallFactsRoute,
    pub params: CallFactsParams,
    pub reads: CallFactsReads,
    #[serde(rename = "loop")]
    pub r#loop: CallFactsLoop,
    #[serde(rename = "fallbackValue", skip_serializing_if = "Option::is_none")]
    pub fallback_value: Option<String>,
    pub scopes: Vec<String>,
    #[serde(rename = "refusalFacts")]
    pub refusal_facts: CallFactsRefusalFacts,
    pub unread: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum EntryPointFactory {
    #[serde(rename = "input")]
    Input,
    #[serde(rename = "kind")]
    Kind,
    #[serde(rename = "startAt")]
    StartAt,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum EntryPointParamsKind {
    #[serde(rename = "board")]
    Board,
    #[serde(rename = "sprint")]
    Sprint,
    #[serde(rename = "epic")]
    Epic,
    #[serde(rename = "jql")]
    Jql,
    #[serde(rename = "text")]
    Text,
    #[serde(rename = "number")]
    Number,
    #[serde(rename = "unknown")]
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EntryPointParams {
    pub name: String,
    pub kind: EntryPointParamsKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub field: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EntryPoint {
    pub file: String,
    #[serde(rename = "fn")]
    pub r#fn: String,
    pub exported: bool,
    #[serde(rename = "nonModule", skip_serializing_if = "Option::is_none")]
    pub non_module: Option<bool>,
    #[serde(rename = "enclosingFn", skip_serializing_if = "Option::is_none")]
    pub enclosing_fn: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub factory: Option<Vec<EntryPointFactory>>,
    #[serde(rename = "factoryVersion", skip_serializing_if = "Option::is_none")]
    pub factory_version: Option<u64>,
    pub params: Vec<EntryPointParams>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum OtherUse {
    #[serde(rename = "storage")]
    Storage,
    #[serde(rename = "writes")]
    Writes,
    #[serde(rename = "other-sites")]
    OtherSites,
    #[serde(rename = "sql")]
    Sql,
    #[serde(rename = "llm")]
    Llm,
    #[serde(rename = "unknown-package")]
    UnknownPackage,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ReportedCallReason {
    pub message: String,
    #[serde(rename = "planFor", deserialize_with = "Deserialize::deserialize")]
    pub plan_for: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ReportedCall {
    pub id: String,
    pub file: String,
    pub line: u64,
    pub method: String,
    pub path: String,
    #[serde(rename = "entryId")]
    pub entry_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<ReportedCallReason>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum FileIssue {
    #[serde(rename = "skipped")]
    Skipped,
    #[serde(rename = "failed")]
    Failed,
    #[serde(rename = "cut-short")]
    CutShort,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ScanReportSkipped {
    pub path: String,
    pub why: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<FileIssue>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ScanReportUntraced {
    pub file: String,
    pub line: u64,
    #[serde(rename = "entryId")]
    pub entry_id: String,
    pub path: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ScanReportUnreadable {
    pub file: String,
    pub line: u64,
    pub why: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ScanReport {
    #[serde(rename = "usesMoved", skip_serializing_if = "Option::is_none")]
    pub uses_moved: Option<bool>,
    #[serde(rename = "filesFound")]
    pub files_found: u64,
    #[serde(rename = "filesRead")]
    pub files_read: u64,
    #[serde(rename = "readPaths", skip_serializing_if = "Option::is_none")]
    pub read_paths: Option<Vec<String>>,
    pub skipped: Vec<ScanReportSkipped>,
    pub calls: Vec<CallFacts>,
    #[serde(rename = "reportOnly")]
    pub report_only: Vec<ReportedCall>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub untraced: Option<Vec<ScanReportUntraced>>,
    #[serde(rename = "untracedMore", skip_serializing_if = "Option::is_none")]
    pub untraced_more: Option<std::collections::BTreeMap<String, u64>>,
    pub unreadable: Vec<ScanReportUnreadable>,
    pub entries: std::collections::BTreeMap<String, EntryPoint>,
    #[serde(rename = "otherAtlassianCalls")]
    pub other_atlassian_calls: u64,
    #[serde(rename = "otherUses")]
    pub other_uses: Vec<OtherUse>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Need {
    #[serde(rename = "not-empty")]
    NotEmpty,
    #[serde(rename = "total-over-one-page")]
    TotalOverOnePage,
    #[serde(rename = "two-pages")]
    TwoPages,
    #[serde(rename = "walk-request-count")]
    WalkRequestCount,
    #[serde(rename = "zero-and-some")]
    ZeroAndSome,
    #[serde(rename = "fields-present")]
    FieldsPresent,
    #[serde(rename = "scope-seen")]
    ScopeSeen,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Level {
    #[serde(rename = "cheap")]
    Cheap,
    #[serde(rename = "fallback")]
    Fallback,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum RecipeId {
    #[serde(rename = "A1")]
    A1,
    #[serde(rename = "A2")]
    A2,
    #[serde(rename = "A3")]
    A3,
    #[serde(rename = "A4")]
    A4,
    #[serde(rename = "A5")]
    A5,
    #[serde(rename = "A6")]
    A6,
    #[serde(rename = "A7")]
    A7,
    #[serde(rename = "A8")]
    A8,
    #[serde(rename = "A9")]
    A9,
    #[serde(rename = "A10")]
    A10,
    #[serde(rename = "A11")]
    A11,
    #[serde(rename = "W1")]
    W1,
    #[serde(rename = "C1")]
    C1,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum RefusalId {
    #[serde(rename = "X1")]
    X1,
    #[serde(rename = "X2")]
    X2,
    #[serde(rename = "X3")]
    X3,
    #[serde(rename = "X4")]
    X4,
    #[serde(rename = "X5")]
    X5,
    #[serde(rename = "X6")]
    X6,
    #[serde(rename = "X7")]
    X7,
    #[serde(rename = "X8")]
    X8,
    #[serde(rename = "X9")]
    X9,
    #[serde(rename = "X10")]
    X10,
    #[serde(rename = "X11")]
    X11,
    #[serde(rename = "X12")]
    X12,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum PatchedKind {
    #[serde(rename = "patched")]
    Patched,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum HidWhat {
    #[serde(rename = "item")]
    Item,
    #[serde(rename = "count")]
    Count,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Patched {
    pub kind: PatchedKind,
    pub recipe: RecipeId,
    pub level: Level,
    pub files: Vec<SourceFile>,
    pub diff: String,
    #[serde(rename = "patchSha256")]
    pub patch_sha256: String,
    pub needs: Vec<Need>,
    #[serde(rename = "usesApproximate")]
    pub uses_approximate: bool,
    #[serde(rename = "mustCatch")]
    pub must_catch: Vec<HidWhat>,
    #[serde(rename = "holdsTotal")]
    pub holds_total: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum RefusedKind {
    #[serde(rename = "refused")]
    Refused,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Refused {
    pub kind: RefusedKind,
    pub code: RefusalId,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum RepairOutcome {
    Patched(Patched),
    Refused(Refused),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Which {
    #[serde(rename = "old")]
    Old,
    #[serde(rename = "swap")]
    Swap,
    #[serde(rename = "new")]
    New,
    #[serde(rename = "old2")]
    Old2,
    #[serde(rename = "old3")]
    Old3,
    #[serde(rename = "swap2")]
    Swap2,
    #[serde(rename = "new2")]
    New2,
    #[serde(rename = "control")]
    Control,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum WalkEnded {
    #[serde(rename = "isLast")]
    IsLast,
    #[serde(rename = "empty-page")]
    EmptyPage,
    #[serde(rename = "no-token")]
    NoToken,
    #[serde(rename = "cut")]
    Cut,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Walk {
    #[serde(rename = "attemptId")]
    pub attempt_id: String,
    pub who: String,
    #[serde(rename = "targetSha256")]
    pub target_sha256: String,
    pub failures: u64,
    pub items: u64,
    #[serde(rename = "uniqueIds")]
    pub unique_ids: u64,
    #[serde(rename = "idsSha256")]
    pub ids_sha256: String,
    pub pages: u64,
    pub ended: WalkEnded,
    #[serde(rename = "startedAt")]
    pub started_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum CallRole {
    #[serde(rename = "old-call")]
    OldCall,
    #[serde(rename = "new-call")]
    NewCall,
    #[serde(rename = "count-call")]
    CountCall,
    #[serde(rename = "other")]
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum TapeEntryMethod {
    #[serde(rename = "GET")]
    Get,
    #[serde(rename = "POST")]
    Post,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum TapeEntryAsked {
    #[serde(rename = "user")]
    User,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum TapeEntryCodeAskedAs {
    #[serde(rename = "user")]
    User,
    #[serde(rename = "app")]
    App,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum TapeEntryScopesSeen {
    #[serde(rename = "global")]
    Global,
    #[serde(rename = "project")]
    Project,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TapeEntry {
    pub n: u64,
    pub method: TapeEntryMethod,
    pub path: String,
    pub role: CallRole,
    #[serde(rename = "targetSha256")]
    pub target_sha256: String,
    pub asked: TapeEntryAsked,
    #[serde(rename = "codeAskedAs")]
    pub code_asked_as: TapeEntryCodeAskedAs,
    pub status: i64,
    #[serde(rename = "bodyValid")]
    pub body_valid: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total: Option<u64>,
    #[serde(rename = "pageSize", skip_serializing_if = "Option::is_none")]
    pub page_size: Option<u64>,
    pub items: u64,
    #[serde(rename = "newItems")]
    pub new_items: u64,
    #[serde(rename = "fieldsSeen")]
    pub fields_seen: Vec<String>,
    #[serde(rename = "scopesSeen", skip_serializing_if = "Option::is_none")]
    pub scopes_seen: Option<Vec<TapeEntryScopesSeen>>,
    #[serde(rename = "idsSha256")]
    pub ids_sha256: String,
    pub ended: bool,
    pub bytes: u64,
    pub sha256: String,
    pub ms: serde_json::Number,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum RefusalReason {
    #[serde(rename = "write")]
    Write,
    #[serde(rename = "other-site")]
    OtherSite,
    #[serde(rename = "bad-path")]
    BadPath,
    #[serde(rename = "limit")]
    Limit,
    #[serde(rename = "storage")]
    Storage,
    #[serde(rename = "missing-part")]
    MissingPart,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Refusal {
    pub method: String,
    pub path: String,
    pub reason: RefusalReason,
    pub detail: String,
    #[serde(rename = "bodySha256", skip_serializing_if = "Option::is_none")]
    pub body_sha256: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Limits {
    #[serde(rename = "cpuMs")]
    pub cpu_ms: serde_json::Number,
    #[serde(rename = "wallMs")]
    pub wall_ms: serde_json::Number,
    #[serde(rename = "memBytes")]
    pub mem_bytes: u64,
    #[serde(rename = "maxCalls")]
    pub max_calls: u64,
    #[serde(rename = "maxLog")]
    pub max_log: u64,
    #[serde(rename = "maxTimers")]
    pub max_timers: u64,
    #[serde(rename = "maxRequestBytes")]
    pub max_request_bytes: u64,
    #[serde(rename = "maxResultBytes")]
    pub max_result_bytes: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum BoxRunState {
    #[serde(rename = "ok")]
    Ok,
    #[serde(rename = "threw")]
    Threw,
    #[serde(rename = "stopped")]
    Stopped,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum BoxRunStoppedBy {
    #[serde(rename = "cpuMs")]
    CpuMs,
    #[serde(rename = "wallMs")]
    WallMs,
    #[serde(rename = "memBytes")]
    MemBytes,
    #[serde(rename = "maxCalls")]
    MaxCalls,
    #[serde(rename = "maxLog")]
    MaxLog,
    #[serde(rename = "maxTimers")]
    MaxTimers,
    #[serde(rename = "maxRequestBytes")]
    MaxRequestBytes,
    #[serde(rename = "maxResultBytes")]
    MaxResultBytes,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BoxRun {
    pub state: BoxRunState,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tagged: Option<String>,
    #[serde(rename = "errorName", skip_serializing_if = "Option::is_none")]
    pub error_name: Option<String>,
    #[serde(rename = "errorMessage", skip_serializing_if = "Option::is_none")]
    pub error_message: Option<String>,
    #[serde(rename = "stoppedBy", skip_serializing_if = "Option::is_none")]
    pub stopped_by: Option<BoxRunStoppedBy>,
    pub tape: Vec<TapeEntry>,
    pub refusals: Vec<Refusal>,
    #[serde(rename = "cpuMs")]
    pub cpu_ms: serde_json::Number,
    #[serde(rename = "peakBytes")]
    pub peak_bytes: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum RunRecordState {
    #[serde(rename = "ok")]
    Ok,
    #[serde(rename = "error")]
    Error,
    #[serde(rename = "cut")]
    Cut,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum RunRecordCutWhy {
    #[serde(rename = "time")]
    Time,
    #[serde(rename = "calls")]
    Calls,
    #[serde(rename = "rate")]
    Rate,
    #[serde(rename = "points")]
    Points,
    #[serde(rename = "memory")]
    Memory,
    #[serde(rename = "size")]
    Size,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum RunRecordFailuresKind {
    #[serde(rename = "status")]
    Status,
    #[serde(rename = "bad-body")]
    BadBody,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RunRecordFailures {
    pub role: CallRole,
    pub path: String,
    pub status: i64,
    pub kind: RunRecordFailuresKind,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RunRecordWantedWrites {
    pub method: String,
    pub path: String,
    #[serde(rename = "bodySha256")]
    pub body_sha256: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum RunRecordCodeAskedAs {
    #[serde(rename = "user")]
    User,
    #[serde(rename = "app")]
    App,
    #[serde(rename = "both")]
    Both,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RunRecord {
    pub which: Which,
    #[serde(rename = "attemptId")]
    pub attempt_id: String,
    #[serde(rename = "executedSha256")]
    pub executed_sha256: String,
    #[serde(rename = "patchSha256", skip_serializing_if = "Option::is_none")]
    pub patch_sha256: Option<String>,
    #[serde(rename = "argsSha256")]
    pub args_sha256: String,
    pub now: u64,
    pub seed: u64,
    pub state: RunRecordState,
    #[serde(rename = "answerText", skip_serializing_if = "Option::is_none")]
    pub answer_text: Option<String>,
    #[serde(rename = "answerSha256", skip_serializing_if = "Option::is_none")]
    pub answer_sha256: Option<String>,
    #[serde(rename = "notComparable", skip_serializing_if = "Option::is_none")]
    pub not_comparable: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(rename = "cutWhy", skip_serializing_if = "Option::is_none")]
    pub cut_why: Option<RunRecordCutWhy>,
    pub who: String,
    #[serde(rename = "usedOld")]
    pub used_old: bool,
    #[serde(rename = "usedNew")]
    pub used_new: bool,
    #[serde(rename = "usedCount")]
    pub used_count: bool,
    pub failures: Vec<RunRecordFailures>,
    #[serde(rename = "wantedWrites")]
    pub wanted_writes: Vec<RunRecordWantedWrites>,
    pub refusals: Vec<Refusal>,
    #[serde(rename = "targetsSha256")]
    pub targets_sha256: Vec<String>,
    #[serde(rename = "jiraTotal", skip_serializing_if = "Option::is_none")]
    pub jira_total: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hid: Option<Hid>,
    #[serde(rename = "readStorage")]
    pub read_storage: bool,
    #[serde(rename = "codeAskedAs")]
    pub code_asked_as: RunRecordCodeAskedAs,
    pub covers: Vec<Need>,
    pub requests: u64,
    pub items: u64,
    #[serde(rename = "pointsEstimate")]
    pub points_estimate: serde_json::Number,
    pub ms: serde_json::Number,
    #[serde(rename = "startedAt")]
    pub started_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Hid {
    pub what: HidWhat,
    #[serde(rename = "inCall")]
    pub in_call: String,
    pub role: CallRole,
    pub position: u64,
    pub tried: u64,
    #[serde(rename = "itemSha256")]
    pub item_sha256: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Scope {
    #[serde(rename = "code")]
    Code,
    #[serde(rename = "call")]
    Call,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Pins {
    #[serde(rename = "attemptId")]
    pub attempt_id: String,
    pub who: String,
    #[serde(rename = "argsSha256")]
    pub args_sha256: String,
    pub now: u64,
    pub seed: u64,
    pub unread: u64,
    pub scope: Scope,
    #[serde(rename = "oldExecutedSha256")]
    pub old_executed_sha256: String,
    #[serde(rename = "swapExecutedSha256")]
    pub swap_executed_sha256: String,
    #[serde(rename = "newExecutedSha256")]
    pub new_executed_sha256: String,
    #[serde(rename = "sourceSha256")]
    pub source_sha256: String,
    #[serde(rename = "patchSha256")]
    pub patch_sha256: String,
    #[serde(rename = "targetSha256")]
    pub target_sha256: String,
    #[serde(rename = "holdsTotal")]
    pub holds_total: bool,
    #[serde(rename = "mustCatch")]
    pub must_catch: Vec<HidWhat>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FirstDifference {
    pub path: String,
    pub old: String,
    pub new: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NotComparable {
    pub why: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Result {
    #[serde(rename = "SAME")]
    Same,
    #[serde(rename = "DIFFERENT")]
    Different,
    #[serde(rename = "NOT PROVEN")]
    NotProven,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ReasonId {
    #[serde(rename = "not-pinned")]
    NotPinned,
    #[serde(rename = "read-missing")]
    ReadMissing,
    #[serde(rename = "read-failed")]
    ReadFailed,
    #[serde(rename = "tried-to-change-jira")]
    TriedToChangeJira,
    #[serde(rename = "reads-saved-settings")]
    ReadsSavedSettings,
    #[serde(rename = "old-call-gone")]
    OldCallGone,
    #[serde(rename = "wrong-question")]
    WrongQuestion,
    #[serde(rename = "not-comparable")]
    NotComparable,
    #[serde(rename = "data-moved")]
    DataMoved,
    #[serde(rename = "our-count-failed")]
    OurCountFailed,
    #[serde(rename = "our-count-disagrees")]
    OurCountDisagrees,
    #[serde(rename = "need-not-tested")]
    NeedNotTested,
    #[serde(rename = "control-not-caught")]
    ControlNotCaught,
    #[serde(rename = "same")]
    Same,
    #[serde(rename = "different-twice")]
    DifferentTwice,
    #[serde(rename = "difference-not-repeated")]
    DifferenceNotRepeated,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum CautionId {
    #[serde(rename = "asked-as-you-not-as-the-app")]
    AskedAsYouNotAsTheApp,
    #[serde(rename = "count-is-approximate")]
    CountIsApproximate,
    #[serde(rename = "call-only")]
    CallOnly,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ControlState {
    #[serde(rename = "caught")]
    Caught,
    #[serde(rename = "not-caught")]
    NotCaught,
    #[serde(rename = "not-run")]
    NotRun,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Verdict {
    pub result: Result,
    pub reason: ReasonId,
    pub say: String,
    pub cautions: Vec<CautionId>,
    pub scope: Scope,
    pub control: ControlState,
    #[serde(rename = "firstDifference", skip_serializing_if = "Option::is_none")]
    pub first_difference: Option<FirstDifference>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PullRequest {
    pub url: String,
    #[serde(rename = "headSha")]
    pub head_sha: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(try_from = "u8", into = "u8")]
pub enum ReceiptV {
    V1,
}
impl TryFrom<u8> for ReceiptV {
    type Error = &'static str;
    fn try_from(value: u8) -> std::result::Result<Self, Self::Error> {
        match value {
            1 => Ok(Self::V1),
            _ => Err("Unknown version"),
        }
    }
}
impl From<ReceiptV> for u8 {
    fn from(_: ReceiptV) -> Self {
        1
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ReceiptShown {
    #[serde(deserialize_with = "Deserialize::deserialize")]
    pub old: Option<serde_json::Number>,
    #[serde(deserialize_with = "Deserialize::deserialize")]
    pub new: Option<serde_json::Number>,
    #[serde(deserialize_with = "Deserialize::deserialize")]
    pub counted: Option<serde_json::Number>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ReceiptExecuted {
    pub old: String,
    pub new: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Receipt {
    pub v: ReceiptV,
    #[serde(rename = "pullRequest", skip_serializing_if = "Option::is_none")]
    pub pull_request: Option<PullRequest>,
    #[serde(rename = "keyName")]
    pub key_name: String,
    pub scope: Scope,
    pub control: ControlState,
    pub result: Result,
    pub reason: ReasonId,
    pub cautions: Vec<CautionId>,
    pub app: String,
    #[serde(rename = "sourceSha256")]
    pub source_sha256: String,
    #[serde(rename = "patchSha256")]
    pub patch_sha256: String,
    #[serde(rename = "inputsSha256")]
    pub inputs_sha256: String,
    #[serde(rename = "siteHash")]
    pub site_hash: String,
    #[serde(rename = "accountHash")]
    pub account_hash: String,
    pub old: String,
    pub new: String,
    pub old2: String,
    pub shown: ReceiptShown,
    pub executed: ReceiptExecuted,
    #[serde(rename = "madeAt")]
    pub made_at: u64,
    #[serde(rename = "callEnds", deserialize_with = "Deserialize::deserialize")]
    pub call_ends: Option<String>,
    pub signature: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum CheckWord {
    #[serde(rename = "SAME ANSWER")]
    SameAnswer,
    #[serde(rename = "DIFFERENT ANSWER")]
    DifferentAnswer,
    #[serde(rename = "NOT PROVEN")]
    NotProven,
    #[serde(rename = "CHANGED AFTER SIGNING")]
    ChangedAfterSigning,
    #[serde(rename = "NOT SIGNED BY US")]
    NotSignedByUs,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Check {
    pub word: CheckWord,
    #[serde(rename = "pullRequest", skip_serializing_if = "Option::is_none")]
    pub pull_request: Option<PullRequest>,
    #[serde(rename = "madeAt", skip_serializing_if = "Option::is_none")]
    pub made_at: Option<u64>,
    #[serde(rename = "agedDays", skip_serializing_if = "Option::is_none")]
    pub aged_days: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shown: Option<ReceiptShown>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scope: Option<Scope>,
    pub cautions: Vec<CautionId>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EntryReplacements {
    pub method: String,
    pub path: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EntryReplacement {
    pub method: String,
    pub path: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum EntryDatesSource {
    #[serde(rename = "spec")]
    Spec,
    #[serde(rename = "changelog")]
    Changelog,
    #[serde(rename = "header")]
    Header,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EntryDates {
    pub source: EntryDatesSource,
    pub date: String,
    pub words: String,
    pub url: String,
    #[serde(rename = "readAt")]
    pub read_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum EntryLost {
    #[serde(rename = "total")]
    Total,
    #[serde(rename = "startAt")]
    StartAt,
    #[serde(rename = "default-fields")]
    DefaultFields,
    #[serde(rename = "scope")]
    Scope,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum EntryStatus {
    #[serde(rename = "retiring")]
    Retiring,
    #[serde(rename = "overdue")]
    Overdue,
    #[serde(rename = "gone")]
    Gone,
    #[serde(rename = "withdrawn")]
    Withdrawn,
    #[serde(rename = "unknown")]
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Entry {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub product: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub replacements: Option<Vec<EntryReplacements>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub family: Option<Family>,
    pub method: String,
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub replacement: Option<EntryReplacement>,
    pub dates: Vec<EntryDates>,
    #[serde(rename = "planFor", deserialize_with = "Deserialize::deserialize")]
    pub plan_for: Option<String>,
    #[serde(rename = "datesDisagree")]
    pub dates_disagree: bool,
    pub lost: Vec<EntryLost>,
    #[serde(rename = "countCall", skip_serializing_if = "Option::is_none")]
    pub count_call: Option<String>,
    pub status: EntryStatus,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Catalogue {
    #[serde(rename = "builtAt")]
    pub built_at: String,
    pub entries: Vec<Entry>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ScanSourceSampleKind {
    #[serde(rename = "sample")]
    Sample,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ScanSourceSample {
    pub kind: ScanSourceSampleKind,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ScanSourcePullRequestKind {
    #[serde(rename = "pull-request")]
    PullRequest,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ScanSourcePullRequest {
    pub kind: ScanSourcePullRequestKind,
    pub url: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ScanSourceRepoKind {
    #[serde(rename = "repo")]
    Repo,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ScanSourceRepo {
    pub kind: ScanSourceRepoKind,
    pub url: String,
    #[serde(rename = "ref")]
    pub r#ref: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ScanSourceFilesKind {
    #[serde(rename = "files")]
    Files,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ScanSourceFiles {
    pub kind: ScanSourceFilesKind,
    pub files: Vec<SourceFile>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum ScanSource {
    Sample(ScanSourceSample),
    PullRequest(ScanSourcePullRequest),
    Repo(ScanSourceRepo),
    Files(ScanSourceFiles),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StepResultRun {
    pub which: Which,
    #[serde(rename = "attemptId")]
    pub attempt_id: String,
    #[serde(rename = "executedSha256")]
    pub executed_sha256: String,
    #[serde(rename = "patchSha256", skip_serializing_if = "Option::is_none")]
    pub patch_sha256: Option<String>,
    #[serde(rename = "argsSha256")]
    pub args_sha256: String,
    pub now: u64,
    pub seed: u64,
    pub state: RunRecordState,
    #[serde(rename = "answerSha256", skip_serializing_if = "Option::is_none")]
    pub answer_sha256: Option<String>,
    #[serde(rename = "notComparable", skip_serializing_if = "Option::is_none")]
    pub not_comparable: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(rename = "cutWhy", skip_serializing_if = "Option::is_none")]
    pub cut_why: Option<RunRecordCutWhy>,
    pub who: String,
    #[serde(rename = "usedOld")]
    pub used_old: bool,
    #[serde(rename = "usedNew")]
    pub used_new: bool,
    #[serde(rename = "usedCount")]
    pub used_count: bool,
    pub failures: Vec<RunRecordFailures>,
    #[serde(rename = "wantedWrites")]
    pub wanted_writes: Vec<RunRecordWantedWrites>,
    pub refusals: Vec<Refusal>,
    #[serde(rename = "targetsSha256")]
    pub targets_sha256: Vec<String>,
    #[serde(rename = "jiraTotal", skip_serializing_if = "Option::is_none")]
    pub jira_total: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hid: Option<Hid>,
    #[serde(rename = "readStorage")]
    pub read_storage: bool,
    #[serde(rename = "codeAskedAs")]
    pub code_asked_as: RunRecordCodeAskedAs,
    pub covers: Vec<Need>,
    pub requests: u64,
    pub items: u64,
    #[serde(rename = "pointsEstimate")]
    pub points_estimate: serde_json::Number,
    pub ms: serde_json::Number,
    #[serde(rename = "startedAt")]
    pub started_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StepResult {
    pub run: StepResultRun,
    #[serde(deserialize_with = "Deserialize::deserialize")]
    pub shown: Option<serde_json::Number>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BestInputArgs {
    pub args: Vec<serde_json::Value>,
    pub label: String,
    pub items: u64,
    #[serde(rename = "pointsEstimate")]
    pub points_estimate: serde_json::Number,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum BestInputNoneNone {
    #[serde(rename = "empty-site")]
    EmptySite,
    #[serde(rename = "one-page")]
    OnePage,
    #[serde(rename = "too-big")]
    TooBig,
    #[serde(rename = "too-slow")]
    TooSlow,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BestInputNone {
    pub none: BestInputNoneNone,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub largest: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum BestInput {
    Args(BestInputArgs),
    None(BestInputNone),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum RepositoryLimitError {
    #[serde(rename = "limited")]
    Limited,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RepositoryLimit {
    pub error: RepositoryLimitError,
    #[serde(rename = "retryAt", skip_serializing_if = "Option::is_none")]
    pub retry_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RepositoryResultCommit {
    pub commit: String,
    pub count: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub moved: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub untraced: Option<bool>,
    #[serde(deserialize_with = "Deserialize::deserialize")]
    pub earliest: Option<String>,
    pub partial: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum RepositoryResultErrorError {
    #[serde(rename = "empty-repo")]
    EmptyRepo,
    #[serde(rename = "network")]
    Network,
    #[serde(rename = "not-found")]
    NotFound,
    #[serde(rename = "too-big")]
    TooBig,
    #[serde(rename = "no-code")]
    NoCode,
    #[serde(rename = "timeout")]
    Timeout,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RepositoryResultError {
    pub error: RepositoryResultErrorError,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum RepositoryResult {
    Commit(RepositoryResultCommit),
    RepositoryLimit(RepositoryLimit),
    Error(RepositoryResultError),
}
