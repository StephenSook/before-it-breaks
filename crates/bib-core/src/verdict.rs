//! Each proof concerns one attempt and compares the complete returned answers.
use crate::{
    canonical::{canonical, first_difference, parse},
    types::{
        CautionId, ControlState, Need, Pins, ReasonId, RefusalReason, Result as Outcome, RunRecord,
        RunRecordCodeAskedAs, RunRecordState, Scope, Verdict, Walk, WalkEnded, Which,
    },
};
use serde_json::Value;
use sha2::{Digest, Sha256};

#[derive(PartialEq)]
struct Answer {
    hash: [u8; 32],
    text: String,
}

fn answer(run: &RunRecord) -> Option<Answer> {
    let text = canonical(run.answer_text.as_deref()?).ok()?;
    let hash = Sha256::digest(text.as_bytes()).into();
    Some(Answer { hash, text })
}

fn old(which: Which) -> bool {
    matches!(which, Which::Old | Which::Old2 | Which::Old3)
}

fn new_code(which: Which) -> bool {
    matches!(which, Which::New | Which::New2)
}

// 1
fn not_pinned(p: &Pins) -> bool {
    p.unread != 0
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
    let expected = match r.which {
        Which::Old | Which::Old2 | Which::Old3 => &p.old_executed_sha256,
        Which::Swap | Which::Swap2 => &p.swap_executed_sha256,
        Which::New | Which::New2 | Which::Control => &p.new_executed_sha256,
    };
    r.attempt_id == p.attempt_id
        && r.who == p.who
        && r.args_sha256 == p.args_sha256
        && &r.executed_sha256 == expected
        && r.patch_sha256
            .as_ref()
            .is_none_or(|hash| hash == &p.patch_sha256)
        && r.state != RunRecordState::Cut
        && r.cut_why.is_none()
}

// 2. Only the second repaired read depends on the first result.
fn read_missing(p: &Pins, reads: &[&RunRecord]) -> bool {
    let required = [
        Which::Old,
        Which::Old2,
        Which::Old3,
        Which::Swap,
        Which::Swap2,
        Which::New,
    ];
    let count = |which| reads.iter().filter(|r| r.which == which).count();
    required.into_iter().any(|which| count(which) != 1)
        || count(Which::New2) > 1
        || reads.iter().any(|r| {
            !bound(p, r)
                || r.hid.is_some()
                || r.requests == 0 && !failed(r)
                || r.answer_text.is_none() && !failed(r)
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
    old(r.which) && r.failures.iter().any(|failure| failure.status == 410)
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
    r.used_old != old(r.which)
        || r.used_new == old(r.which)
        || r.targets_sha256.is_empty()
        || r.targets_sha256.iter().any(|hash| hash != &p.target_sha256)
}

// 7
fn moved(original: &Answer, answers: &[(Which, Answer)]) -> bool {
    answers
        .iter()
        .any(|(which, a)| old(*which) && a != original)
}

// 8. A missing token by itself cannot establish an empty last page.
fn complete(w: &Walk) -> bool {
    w.ended == WalkEnded::IsLast
        && w.pages > 0
        && w.items == w.unique_ids
        && !w.ids_sha256.trim().is_empty()
        && !w.started_at.trim().is_empty()
}

fn total(value: &Value) -> Option<u64> {
    if value[0] == "n" {
        value[1].as_str()?.parse().ok()
    } else if value[0] == "o" {
        let field = value[1]
            .as_array()?
            .iter()
            .find(|pair| pair[0] == "total")?;
        (field[1][0] == "n")
            .then_some(field[1][1].as_str()?)?
            .parse()
            .ok()
    } else {
        None
    }
}

// 9. A repair that returns the wrong total twice must still reach rule 12.
fn check_count(holds_total: bool, original: &Value, walk: Option<&Walk>) -> Option<ReasonId> {
    if !holds_total {
        return None;
    }
    match (total(original), walk.filter(|w| complete(w))) {
        (Some(n), Some(w)) if n == w.items => None,
        (Some(_), Some(_)) => Some(ReasonId::OurCountDisagrees),
        _ => Some(ReasonId::OurCountFailed),
    }
}

fn empty(value: &Value) -> bool {
    match value[0].as_str() {
        Some("z" | "u") => true,
        Some("s") => value[1] == "",
        Some("a") => value[1].as_array().is_none_or(Vec::is_empty),
        Some("o") => value[1].as_array().is_none_or(|fields| {
            fields.is_empty()
                || fields.iter().any(|pair| {
                    matches!(pair[0].as_str(), Some("items" | "issues" | "values"))
                        && empty(&pair[1])
                })
        }),
        _ => false,
    }
}

// 10. One pin set cannot witness both an empty input and a populated one.
fn need_not_tested(p: &Pins, needs: &[Need], reads: &[&RunRecord], original: &Value) -> bool {
    empty(original)
        || (p.holds_total && total(original) == Some(0))
        || needs.contains(&Need::ZeroAndSome)
        || reads
            .iter()
            .filter(|r| old(r.which) || new_code(r.which))
            .any(|r| {
                r.items == 0
                    || !r.covers.contains(&Need::NotEmpty)
                    || p.holds_total && !r.covers.contains(&Need::TotalOverOnePage)
                    || needs.iter().any(|need| !r.covers.contains(need))
            })
}

// 10b. The replay can veto a match. It is never a second observation of the repair.
fn control_state(p: &Pins, runs: &[RunRecord]) -> ControlState {
    let mut controls = runs.iter().filter(|r| r.which == Which::Control);
    let Some(control) = controls.next() else {
        return ControlState::NotRun;
    };
    let valid = |r: &RunRecord| {
        bound(p, r) && !failed(r) && !wrong_question(p, r) && !tried_write(r) && !saved_settings(r)
    };
    let mut repaired = runs.iter().filter(|r| r.which == Which::New);
    let Some(new) = repaired.next() else {
        return ControlState::NotCaught;
    };
    if controls.next().is_some()
        || repaired.next().is_some()
        || !valid(new)
        || !valid(control)
        || control
            .hid
            .as_ref()
            .is_none_or(|hid| hid.in_call.trim().is_empty() || hid.item_sha256.trim().is_empty())
    {
        return ControlState::NotCaught;
    }
    match (answer(new), answer(control)) {
        (Some(a), Some(b)) if a != b => ControlState::Caught,
        _ => ControlState::NotCaught,
    }
}

// 11
fn all_agree(original: &Answer, answers: &[(Which, Answer)]) -> bool {
    answers
        .iter()
        .all(|(which, a)| !new_code(*which) || a == original)
}

// 12
fn different_twice(original: &Answer, answers: &[(Which, Answer)]) -> bool {
    let mut repairs = answers
        .iter()
        .filter(|(which, _)| new_code(*which))
        .map(|(_, a)| a);
    matches!((repairs.next(), repairs.next()), (Some(a),Some(b)) if a != original && a == b)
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

    let Some(answers) = reads
        .iter()
        .map(|r| Some((r.which, answer(r)?)))
        .collect::<Option<Vec<_>>>()
    else {
        return NotComparable;
    };
    let Some((_, original)) = answers.iter().find(|(which, _)| *which == Which::Old) else {
        return ReadMissing;
    };
    if moved(original, &answers) {
        return DataMoved;
    }
    let Ok(value) = parse(&original.text) else {
        return NotComparable;
    };
    if let Some(reason) = check_count(p.holds_total, &value, walk) {
        return reason;
    }
    if all_agree(original, &answers) {
        if need_not_tested(p, needs, reads, &value) {
            return NeedNotTested;
        }
        if control != ControlState::Caught {
            return ControlNotCaught;
        }
        return Same;
    }
    if different_twice(original, &answers) {
        return DifferentTwice;
    }
    DifferenceNotRepeated
}

fn say(why: ReasonId, reads: &[&RunRecord]) -> &'static str {
    use ReasonId::*;
    match why {
        NotPinned => "Some code or input was missing, so scan the whole project again.",
        ReadMissing => "A read was missing, repeated or incomplete, so start a fresh check.",
        TriedToChangeJira => "The code tried to change Jira, so choose a function that only reads.",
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
            "The check could not show a lost item, so retry with an answer that includes items."
        }
        Same => "The answers match and the check caught a missing item, so review the repair.",
        DifferentTwice => {
            "The new code gave the same different answer twice, so review the first change."
        }
        DifferenceNotRepeated => "The difference did not repeat, so run a fresh check.",
    }
}

pub fn verdict(pins: &Pins, needs: &[Need], runs: &[RunRecord], walk: Option<&Walk>) -> Verdict {
    let reads: Vec<_> = runs.iter().filter(|r| r.which != Which::Control).collect();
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
    if pins.scope == Scope::Call {
        cautions.push(CautionId::CallOnly);
    }
    let first_difference = if matches!(
        reason,
        ReasonId::DifferentTwice | ReasonId::DifferenceNotRepeated
    ) {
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
        say: say(reason, &reads).into(),
        cautions,
        scope: pins.scope,
        control,
        first_difference,
    }
}
