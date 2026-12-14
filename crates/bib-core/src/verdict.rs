//! Each proof concerns one attempt and compares the complete returned answers.
use crate::{
    canonical::{canonical, first_difference},
    types::{
        CallRole, CautionId, ControlState, HidWhat, Need, Pins, ReasonId, RefusalReason,
        Result as Outcome, RunRecord, RunRecordCodeAskedAs, RunRecordState, Scope, Verdict, Walk,
        WalkEnded, Which,
    },
};
use sha2::{Digest, Sha256};

fn old(which: Which) -> bool {
    matches!(which, Which::Old | Which::Old2 | Which::Old3)
}

fn new_code(which: Which) -> bool {
    matches!(which, Which::New | Which::New2)
}

fn valid_kinds(kinds: &[HidWhat]) -> bool {
    matches!(kinds, [_]) || matches!(kinds, [a, b] if a != b)
}

// 1
fn not_pinned(p: &Pins) -> bool {
    p.unread != 0
        || !valid_kinds(&p.must_catch)
        || [
            &p.attempt_id,
            &p.who,
            &p.args_sha256,
            &p.old_executed_sha256,
            &p.swap_executed_sha256,
            &p.new_executed_sha256,
            &p.source_sha256,
            &p.patch_sha256,
            &p.target_sha256,
        ]
        .iter()
        .any(|s| s.trim().is_empty())
}

fn bound(p: &Pins, r: &RunRecord) -> bool {
    r.attempt_id == p.attempt_id
        && r.who == p.who
        && r.args_sha256 == p.args_sha256
        && r.now == p.now
        && r.seed == p.seed
        && if old(r.which) {
            r.executed_sha256 == p.old_executed_sha256
        } else {
            r.executed_sha256 == p.new_executed_sha256
                && r.patch_sha256.as_ref() == Some(&p.patch_sha256)
        }
}

// A large answer may only have its digest. If both are present the digest
// must cover the complete canonical value, including every returned field.
fn has_evidence(r: &RunRecord) -> bool {
    let Some(hash) = r
        .answer_sha256
        .as_deref()
        .filter(|s| s.len() == 64 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')))
    else {
        return r
            .not_comparable
            .as_ref()
            .is_some_and(|s| !s.trim().is_empty());
    };
    r.answer_text.as_deref().is_none_or(|text| {
        canonical(text).is_ok_and(|s| format!("{:x}", Sha256::digest(s.as_bytes())) == hash)
    })
}

// 2
fn read_missing(p: &Pins, reads: &[&RunRecord]) -> bool {
    let count = |which| reads.iter().filter(|r| r.which == which).count();
    [Which::Old, Which::New, Which::Old2, Which::Old3]
        .into_iter()
        .any(|which| count(which) != 1)
        || count(Which::New2) > 1
        || reads.iter().any(|r| {
            !bound(p, r)
                || r.hid.is_some()
                || r.state == RunRecordState::Cut
                || r.cut_why.is_some()
                || r.state == RunRecordState::Ok && !has_evidence(r)
        })
}

// 3
fn tried_write(r: &RunRecord) -> bool {
    !r.wanted_writes.is_empty()
        || r.refusals
            .iter()
            .any(|entry| entry.reason == RefusalReason::Write)
}

fn saved_settings(r: &RunRecord) -> bool {
    r.read_storage
        || r.refusals
            .iter()
            .any(|entry| entry.reason == RefusalReason::Storage)
}

// 4. Error messages are not status codes.
fn old_gone(r: &RunRecord) -> bool {
    r.failures
        .iter()
        .any(|failure| failure.role == CallRole::OldCall && failure.status == 410)
}

// 5. A failure can carry status 200 if the body could not be read.
fn failed(r: &RunRecord) -> bool {
    r.state != RunRecordState::Ok
        || r.error.is_some()
        || !r.failures.is_empty()
        || !r.refusals.is_empty()
}

// 6
fn wrong_question(p: &Pins, r: &RunRecord) -> bool {
    (r.which != Which::Control && r.requests == 0)
        || r.used_old != old(r.which)
        || r.used_new == old(r.which)
        || r.targets_sha256.is_empty()
        || r.targets_sha256.iter().any(|hash| hash != &p.target_sha256)
}

// 6b. A failed conversion was recorded before the original text expired.
fn not_comparable(r: &RunRecord) -> bool {
    r.not_comparable.is_some()
}

// 7
fn moved(original: &RunRecord, reads: &[&RunRecord]) -> bool {
    reads
        .iter()
        .any(|r| old(r.which) && r.answer_sha256 != original.answer_sha256)
}

// 8. The absence of another page token is not an end mark.
fn count_failed(p: &Pins, reads: &[&RunRecord], walk: Option<&Walk>) -> bool {
    p.holds_total
        && (walk.is_none_or(|w| {
            w.attempt_id != p.attempt_id
                || w.who != p.who
                || w.target_sha256 != p.target_sha256
                || w.failures != 0
                || !matches!(w.ended, WalkEnded::IsLast | WalkEnded::EmptyPage)
                || w.items != w.unique_ids
                || w.pages == 0
                || w.ids_sha256.trim().is_empty()
                || w.started_at.trim().is_empty()
        }) || reads.iter().any(|r| old(r.which) && r.jira_total.is_none()))
}

// 9. Compare Jira's original totals, even if the function returned a subset.
fn count_disagrees(p: &Pins, reads: &[&RunRecord], walk: Option<&Walk>) -> bool {
    p.holds_total
        && walk.is_some_and(|w| {
            reads
                .iter()
                .any(|r| old(r.which) && r.jira_total != Some(w.unique_ids))
        })
}

// 10. The caller derives coverage from the tape. A single set of inputs
// cannot demonstrate both halves of the empty/nonempty case.
fn need_not_tested(p: &Pins, needs: &[Need], reads: &[&RunRecord]) -> bool {
    needs.contains(&Need::ZeroAndSome)
        || reads.iter().any(|r| {
            let positive_total = r.jira_total.is_some_and(|n| n > 0);
            let not_empty = if old(r.which) {
                r.items > 0 || positive_total
            } else if p.must_catch.contains(&HidWhat::Item) {
                r.items > 0
            } else {
                positive_total
            };
            !r.covers.contains(&Need::NotEmpty)
                || !not_empty
                || (old(r.which) && needs.iter().any(|need| !r.covers.contains(need)))
        })
}

// The original repair and its replay must both stand on their own.
fn sound(p: &Pins, r: &RunRecord) -> bool {
    bound(p, r)
        && !wrong_question(p, r)
        && r.cut_why.is_none()
        && !failed(r)
        && !tried_write(r)
        && !saved_settings(r)
        && !not_comparable(r)
        && has_evidence(r)
}

fn caught(p: &Pins, new: &RunRecord, r: &RunRecord, kind: HidWhat) -> bool {
    let Some(hid) = &r.hid else { return false };
    let lost = match kind {
        HidWhat::Item => hid.role == CallRole::NewCall && hid.tried <= 100 && r.items < new.items,
        HidWhat::Count => {
            hid.role == CallRole::CountCall
                && matches!((new.jira_total, r.jira_total), (Some(n), Some(m)) if n > 0 && m < n)
        }
    };
    lost && hid.position > 0
        && hid.tried > 0
        && !hid.in_call.trim().is_empty()
        && !hid.item_sha256.trim().is_empty()
        && sound(p, r)
        && r.answer_sha256 != new.answer_sha256
}

// 10b. Compute this separately for the receipt even when an earlier row wins.
// A replay can veto a match. It can never supply the second repaired read.
fn control_state(p: &Pins, runs: &[RunRecord]) -> ControlState {
    let controls = runs.iter().filter(|r| r.which == Which::Control);
    let count = controls.clone().count();
    if count == 0 {
        return ControlState::NotRun;
    }
    let mut repairs = runs.iter().filter(|r| r.which == Which::New);
    let Some(new) = repairs.next() else {
        return ControlState::NotCaught;
    };
    if count != p.must_catch.len()
        || !valid_kinds(&p.must_catch)
        || repairs.next().is_some()
        || new.hid.is_some()
        || !sound(p, new)
    {
        return ControlState::NotCaught;
    }
    for &kind in &p.must_catch {
        let mut matches = controls
            .clone()
            .filter(|r| r.hid.as_ref().is_some_and(|h| h.what == kind));
        let Some(r) = matches.next() else {
            return ControlState::NotCaught;
        };
        if matches.next().is_some() || !caught(p, new, r, kind) {
            return ControlState::NotCaught;
        }
    }
    ControlState::Caught
}

// 11
fn all_agree(original: &RunRecord, reads: &[&RunRecord]) -> bool {
    reads
        .iter()
        .all(|r| !new_code(r.which) || r.answer_sha256 == original.answer_sha256)
}

// 12. Row 2 has already ruled out duplicates.
fn different_twice(original: &RunRecord, reads: &[&RunRecord]) -> bool {
    let mut repairs = reads.iter().filter(|r| new_code(r.which));
    matches!((repairs.next(), repairs.next()), (Some(a), Some(b))
        if a.answer_sha256 != original.answer_sha256 && a.answer_sha256 == b.answer_sha256)
}

fn decide(
    p: &Pins,
    needs: &[Need],
    reads: &[&RunRecord],
    walk: Option<&Walk>,
    control: ControlState,
) -> ReasonId {
    use ReasonId::*;
    if not_pinned(p) {
        return NotPinned;
    }
    if read_missing(p, reads) {
        return ReadMissing;
    }
    if reads.iter().any(|r| tried_write(r)) {
        return TriedToChangeJira;
    }
    if reads.iter().any(|r| saved_settings(r)) {
        return ReadsSavedSettings;
    }
    if reads.iter().any(|r| old_gone(r)) {
        return OldCallGone;
    }
    if reads.iter().any(|r| failed(r)) {
        return ReadFailed;
    }
    if reads.iter().any(|r| wrong_question(p, r)) {
        return WrongQuestion;
    }

    if reads.iter().any(|r| not_comparable(r)) {
        return NotComparable;
    }
    let Some(original) = reads.iter().find(|r| r.which == Which::Old) else {
        return ReadMissing;
    };
    if moved(original, reads) {
        return DataMoved;
    }
    if count_failed(p, reads, walk) {
        return OurCountFailed;
    }
    if count_disagrees(p, reads, walk) {
        return OurCountDisagrees;
    }
    if all_agree(original, reads) {
        if need_not_tested(p, needs, reads) {
            return NeedNotTested;
        }
        if control != ControlState::Caught {
            return ControlNotCaught;
        }
        return Same;
    }
    if different_twice(original, reads) {
        return DifferentTwice;
    }
    // 13
    DifferenceNotRepeated
}

// Keep the attempted operations visible without repeating them for every read.
fn wanted_changes(reads: &[&RunRecord]) -> String {
    let operations: std::collections::BTreeSet<_> = reads
        .iter()
        .flat_map(|r| {
            r.wanted_writes.iter().map(|w| (&w.method, &w.path)).chain(
                r.refusals
                    .iter()
                    .filter(|r| r.reason == RefusalReason::Write)
                    .map(|r| (&r.method, &r.path)),
            )
        })
        .map(|(method, path)| {
            let path = path.split(['?', '#']).next().unwrap_or_default();
            format!("{method} {path}").escape_default().to_string()
        })
        .collect();
    let list = operations.into_iter().collect::<Vec<_>>().join(", ");
    format!("Jira changes were blocked ({list}), so choose a function that only reads.")
}

fn say(why: ReasonId, reads: &[&RunRecord]) -> String {
    use ReasonId::*;
    match why {
        NotPinned => "Some code or input was missing, so scan the whole project again.",
        ReadMissing => "A read was missing, repeated or incomplete, so start a fresh check.",
        TriedToChangeJira => return wanted_changes(reads),
        ReadsSavedSettings => {
            "The code reads saved settings, so supply them as inputs and check again."
        }
        OldCallGone => "Jira says the old call is gone, so review the last dated result.",
        ReadFailed
            if reads.iter().filter(|r| failed(r)).count() == 2
                && reads.iter().all(|r| !failed(r) || new_code(r.which)) =>
        {
            "Only the new code failed twice, so check its requests and try again."
        }
        ReadFailed => "A read failed, so check access and try again.",
        WrongQuestion => {
            "The calls did not ask the same question, so check the target and filters."
        }
        NotComparable => "We could not compare the answers, so return plain data and check again.",
        DataMoved => "The original answer changed, so try again when the data settles.",
        OurCountFailed => "We could not count every item once, so retry with a smaller board.",
        OurCountDisagrees => {
            "Our count disagrees with the original total, so check the filters and try again."
        }
        NeedNotTested => "These items did not test every case, so choose another input.",
        ControlNotCaught => {
            "The check could not detect a loss, so try a result that shows individual changes."
        }
        Same => "The answers match and the check caught each loss, so review the repair.",
        DifferentTwice => {
            "Both new reads agreed but differed from the old answer, so review the change."
        }
        DifferenceNotRepeated => "The difference did not repeat, so run a fresh check.",
    }
    .into()
}

pub fn verdict(pins: &Pins, needs: &[Need], runs: &[RunRecord], walk: Option<&Walk>) -> Verdict {
    let reads: Vec<_> = runs
        .iter()
        .filter(|r| old(r.which) || new_code(r.which))
        .collect();
    let control = control_state(pins, runs);
    let reason = decide(pins, needs, &reads, walk, control);
    let result = match reason {
        ReasonId::Same => Outcome::Same,
        ReasonId::DifferentTwice => Outcome::Different,
        _ => Outcome::NotProven,
    };
    let mut cautions = Vec::new();
    if reads
        .iter()
        .any(|r| r.code_asked_as != RunRecordCodeAskedAs::User)
    {
        cautions.push(CautionId::AskedAsYouNotAsTheApp);
    }
    if reads.iter().any(|r| new_code(r.which) && r.used_count) {
        cautions.push(CautionId::CountIsApproximate);
    }
    if pins.scope == Scope::Call {
        cautions.push(CautionId::CallOnly);
    }
    let first_difference = if reason == ReasonId::DifferentTwice {
        reads
            .iter()
            .find(|r| r.which == Which::Old)
            .and_then(|before| {
                let a = before.answer_text.as_deref()?;
                reads
                    .iter()
                    .filter(|r| new_code(r.which))
                    .find_map(|r| first_difference(a, r.answer_text.as_deref()?))
            })
    } else {
        None
    };
    Verdict {
        result,
        reason,
        say: say(reason, &reads),
        cautions,
        scope: pins.scope,
        control,
        first_difference,
    }
}
