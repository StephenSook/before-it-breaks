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
pub(crate) fn count_disagrees(original: Option<u64>, counted: Option<u64>) -> bool {
    counted.is_some() && original != counted
}

// 10. A tape covers one input. It cannot show how requests grow with the
// list size or test both empty and nonempty lists, even if a read claims it.
fn one_run_cannot_cover(need: &Need) -> bool {
    matches!(need, Need::ZeroAndSome | Need::WalkRequestCount)
}

fn need_not_tested(p: &Pins, needs: &[Need], reads: &[&RunRecord]) -> bool {
    needs.iter().any(one_run_cannot_cover)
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
    if p.holds_total
        && reads
            .iter()
            .any(|r| old(r.which) && count_disagrees(r.jira_total, walk.map(|w| w.unique_ids)))
    {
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
    format!("This code tried to change Jira. We sent none of it: {list}.")
}

/// Says which part of the second rule stopped the check. `decide` has already found that one of them did.
fn what_is_missing(p: &Pins, reads: &[&RunRecord]) -> &'static str {
    let count = |which| reads.iter().filter(|r| r.which == which).count();
    let four = [Which::Old, Which::New, Which::Old2, Which::Old3];
    let any = |wrong: &dyn Fn(&RunRecord) -> bool| reads.iter().any(|r| wrong(r));
    if four.into_iter().any(|which| count(which) == 0) {
        "One of the reads is missing. Start a new check."
    } else if four.into_iter().any(|which| count(which) > 1) || count(Which::New2) > 1 {
        "One of the reads is there twice. Start a new check."
    } else if any(&|r| r.state == RunRecordState::Cut || r.cut_why.is_some()) {
        "One of the reads was cut short. Start a new check."
    } else if any(&|r| r.attempt_id != p.attempt_id) {
        "One of the reads is from another check. Start a new check."
    } else if any(&|r| r.who != p.who) {
        "The person or the permissions changed between the reads. Start a new check."
    } else if any(&|r| r.args_sha256 != p.args_sha256) {
        "One of the reads used another input. Start a new check."
    } else if any(&|r| !bound(p, r)) {
        "One of the reads ran another code, change or clock. Start a new check."
    } else {
        "We can no longer be sure of one of the answers. Start a new check."
    }
}

fn why_our_count_failed(p: &Pins, walk: Option<&Walk>) -> &'static str {
    match walk {
        None => "We did not count the items ourselves. Check again.",
        Some(w)
            if w.attempt_id != p.attempt_id
                || w.who != p.who
                || w.target_sha256 != p.target_sha256 =>
        {
            "Our own count belongs to another check, person or board. Check again."
        }
        Some(w) if w.failures != 0 => "Our own count could not read every page. Check again.",
        Some(w) if !matches!(w.ended, WalkEnded::IsLast | WalkEnded::EmptyPage) => {
            "Our own count stopped before the end. Check again."
        }
        Some(w) if w.items != w.unique_ids => "Our own count met the same item twice. Check again.",
        Some(_) => "Jira gave no total in one of the reads. Check again.",
    }
}

fn untested(needs: &[Need], reads: &[&RunRecord]) -> String {
    let missing: Vec<_> = needs
        .iter()
        .filter(|need| {
            one_run_cannot_cover(need)
                || reads
                    .iter()
                    .any(|r| old(r.which) && !r.covers.contains(need))
        })
        .map(|need| match need {
            Need::NotEmpty => "a list with items in it",
            Need::TotalOverOnePage => "a total bigger than one page",
            Need::TwoPages => "a second page",
            Need::WalkRequestCount => "extra requests on larger lists",
            Need::ZeroAndSome => "both an empty list and a full one",
            Need::FieldsPresent => "every field the code reads",
            Need::ScopeSeen => "both kinds of workflow",
        })
        .collect();
    let what = if missing.is_empty() {
        "a list with items in it".into()
    } else {
        missing.join(" or ")
    };
    let next = if needs.contains(&Need::WalkRequestCount) {
        "Each page starts over."
    } else {
        "Pick a bigger one."
    };
    format!("The answers match, but this data never tested {what}. {next}")
}

fn why_not_caught(p: &Pins, runs: &[RunRecord]) -> &'static str {
    let new = runs.iter().find(|r| r.which == Which::New);
    let missed = |kind| {
        runs.iter()
            .filter(|r| r.which == Which::Control)
            .find(|r| r.hid.as_ref().is_some_and(|h| h.what == kind))
            // The read lost something and still gave the same answer.
            .is_some_and(|r| sound(p, r) && new.is_some_and(|n| n.answer_sha256 == r.answer_sha256))
    };
    if p.must_catch.contains(&HidWhat::Item) && missed(HidWhat::Item) {
        "We hid one item and the answer did not change, so this check can't see a lost item."
    } else if p.must_catch.contains(&HidWhat::Count) && missed(HidWhat::Count) {
        "We took one off the count and the answer did not change, so this check can't see a wrong total."
    } else {
        "The test that must fail did not run the way it should. Check again."
    }
}

fn say(
    why: ReasonId,
    p: &Pins,
    needs: &[Need],
    reads: &[&RunRecord],
    runs: &[RunRecord],
    walk: Option<&Walk>,
) -> String {
    use ReasonId::*;
    match why {
        NotPinned if p.unread != 0 => {
            "We could not read part of this code, so we did not check it."
        }
        NotPinned => "Something in this check was not written down first. Start a new check.",
        ReadMissing => what_is_missing(p, reads),
        TriedToChangeJira => return wanted_changes(reads),
        ReadsSavedSettings => "This code reads its own saved settings, which we cannot see.",
        OldCallGone => {
            "Jira has switched the old call off here, so there is nothing left to compare with."
        }
        ReadFailed
            if reads.iter().filter(|r| failed(r)).count() == 2
                && reads.iter().all(|r| !failed(r) || new_code(r.which)) =>
        {
            "Only the new code failed, twice. Look at its error, then check again."
        }
        ReadFailed => "A read failed, so equal answers would prove nothing. Check again.",
        WrongQuestion
            if reads
                .iter()
                .any(|r| r.used_old != old(r.which) || r.used_new == old(r.which)) =>
        {
            "One of the reads did not use the call it should. Start a new check."
        }
        WrongQuestion => {
            "One of the reads asked about another board, query or filter. Start a new check."
        }
        NotComparable => {
            let odd = reads.iter().find_map(|r| r.not_comparable.as_deref());
            let odd = odd.unwrap_or("something we do not know").escape_debug();
            return format!("We cannot compare this answer, because it holds {odd}.");
        }
        DataMoved => "The data moved while we were checking. Check again.",
        OurCountFailed => why_our_count_failed(p, walk),
        OurCountDisagrees => {
            let ours = walk.map_or(0, |w| w.unique_ids);
            return format!(
                "We counted {ours} ourselves, and the old call gave another number. Check again."
            );
        }
        NeedNotTested => return untested(needs, reads),
        ControlNotCaught => why_not_caught(p, runs),
        Same => "The old code and the new code gave the same answer.",
        DifferentTwice => "The new code gave another answer, twice. Do not ship this change.",
        DifferenceNotRepeated => {
            "We saw a difference, but it did not come back the same way twice. Check again."
        }
    }
    .into()
}

pub(crate) fn outcome(reason: ReasonId) -> Outcome {
    match reason {
        ReasonId::Same => Outcome::Same,
        ReasonId::DifferentTwice => Outcome::Different,
        _ => Outcome::NotProven,
    }
}

pub fn verdict(pins: &Pins, needs: &[Need], runs: &[RunRecord], walk: Option<&Walk>) -> Verdict {
    let reads: Vec<_> = runs
        .iter()
        .filter(|r| old(r.which) || new_code(r.which))
        .collect();
    let control = control_state(pins, runs);
    let reason = decide(pins, needs, &reads, walk, control);
    let result = outcome(reason);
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
        say: say(reason, pins, needs, &reads, runs, walk),
        cautions,
        scope: pins.scope,
        control,
        first_difference,
    }
}
