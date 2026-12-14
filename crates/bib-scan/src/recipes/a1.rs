use crate::{CallFacts, Escape, Family, Issues};

/// One page, with no dependency on paging metadata or a search default.
pub(super) fn eligible(f: &CallFacts) -> bool {
    f.call.family == Family::BoardIssues
        && f.reads.body_escapes == Escape::No
        && !f.reads.start_at
        && !f.reads.max_results
        && f.reads.issues != Issues::No
}
