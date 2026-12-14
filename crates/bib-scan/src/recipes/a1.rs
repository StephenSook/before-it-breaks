use crate::CallFacts;

/// One page, with no dependency on paging metadata or a search default.
pub(super) fn eligible(f: &CallFacts) -> bool {
    f.call.family == "board-issues"
        && f.reads.body_escapes == "no"
        && !f.reads.start_at
        && !f.reads.max_results
        && f.reads.issues != "no"
}
