use bib_core::{
    canonical,
    types::{
        CallRole, CautionId, ControlState, Hid, HidWhat, Need, Pins, ReasonId as Why, Refusal,
        RefusalReason, Result as Outcome, RunRecord, RunRecordCodeAskedAs, RunRecordCutWhy,
        RunRecordFailures, RunRecordFailuresKind, RunRecordState, RunRecordWantedWrites, Scope,
        Verdict, Walk, WalkEnded, Which,
    },
    verdict,
};
use proptest::{
    prelude::*,
    test_runner::{Config, RngSeed, TestError, TestRunner},
};
use sha2::{Digest, Sha256};
use std::cell::Cell;

const TOTAL: &str = r#"["n","51"]"#;
const SHORT: &str = r#"["n","50"]"#;
const OTHER: &str = r#"["n","52"]"#;
const TIME: &str = "2027-01-29T23:59:59.000Z";
const OLDS: [Which; 3] = [Which::Old, Which::Old2, Which::Old3];

#[derive(Clone)]
struct Case {
    pins: Pins,
    needs: Vec<Need>,
    runs: Vec<RunRecord>,
    walk: Option<Walk>,
}

fn hash(text: &str) -> String {
    format!("{:x}", Sha256::digest(text.as_bytes()))
}

fn answer(r: &mut RunRecord, text: &str) {
    r.answer_text = Some(text.into());
    r.answer_sha256 = Some(hash(&canonical(text).expect("test answer")));
}

fn read(which: Which) -> RunRecord {
    let old = OLDS.contains(&which);
    let control = which == Which::Control;
    let text = if control { SHORT } else { TOTAL };
    RunRecord {
        which,
        attempt_id: "one".into(),
        who: "user".into(),
        args_sha256: "args".into(),
        executed_sha256: if old { "before" } else { "after" }.into(),
        patch_sha256: (!old).then(|| "patch".into()),
        now: 1_700_000_000_000,
        seed: 0,
        state: RunRecordState::Ok,
        error: None,
        cut_why: None,
        answer_text: Some(text.into()),
        answer_sha256: Some(hash(text)),
        not_comparable: None,
        used_old: old,
        used_new: !old,
        used_count: false,
        targets_sha256: vec!["board".into()],
        failures: vec![],
        wanted_writes: vec![],
        refusals: vec![],
        read_storage: false,
        code_asked_as: RunRecordCodeAskedAs::User,
        covers: if old {
            vec![Need::NotEmpty, Need::TotalOverOnePage]
        } else if control {
            vec![]
        } else {
            vec![Need::NotEmpty]
        },
        requests: if control { 0 } else { 1 },
        items: if control { 49 } else { 50 },
        jira_total: old.then_some(51),
        points_estimate: 0.into(),
        ms: 1.into(),
        started_at: TIME.into(),
        hid: control.then(|| Hid {
            what: HidWhat::Item,
            in_call: "/items".into(),
            role: CallRole::NewCall,
            position: 1,
            tried: 1,
            item_sha256: "item".into(),
        }),
    }
}

impl Case {
    fn good() -> Self {
        Self {
            pins: Pins {
                attempt_id: "one".into(),
                who: "user".into(),
                args_sha256: "args".into(),
                now: 1_700_000_000_000,
                seed: 0,
                scope: Scope::Code,
                unread: 0,
                source_sha256: "source".into(),
                patch_sha256: "patch".into(),
                old_executed_sha256: "before".into(),
                swap_executed_sha256: "address".into(),
                new_executed_sha256: "after".into(),
                target_sha256: "board".into(),
                holds_total: true,
                must_catch: vec![HidWhat::Item],
            },
            needs: vec![Need::TotalOverOnePage],
            runs: [
                Which::Old,
                Which::New,
                Which::Old2,
                Which::Old3,
                Which::Control,
            ]
            .map(read)
            .into(),
            walk: Some(Walk {
                attempt_id: "one".into(),
                who: "user".into(),
                target_sha256: "board".into(),
                failures: 0,
                items: 51,
                unique_ids: 51,
                pages: 2,
                ids_sha256: "ids".into(),
                ended: WalkEnded::IsLast,
                started_at: TIME.into(),
            }),
        }
    }

    fn both() -> Self {
        let mut case = Self::good();
        case.pins.must_catch.push(HidWhat::Count);
        case.run(Which::New).jira_total = Some(51);
        case.run(Which::New).used_count = true;
        case.run(Which::Control).used_count = true;
        let mut count = read(Which::Control);
        count.used_count = true;
        count.items = case.run(Which::New).items;
        count.hid = Some(Hid {
            what: HidWhat::Count,
            in_call: "/count".into(),
            role: CallRole::CountCall,
            position: 51,
            tried: 1,
            item_sha256: "count".into(),
        });
        count.jira_total = Some(50);
        case.runs.push(count);
        case
    }
    fn run(&mut self, which: Which) -> &mut RunRecord {
        self.runs
            .iter_mut()
            .find(|r| r.which == which)
            .expect("fixture read")
    }

    fn answers(&mut self, old: &str, new: &str) {
        self.pins.holds_total = false;
        self.walk = None;
        self.needs.clear();
        for which in [Which::Old, Which::Old2, Which::Old3] {
            answer(self.run(which), old);
        }
        answer(self.run(Which::New), new);
    }

    fn repeat(&mut self) {
        let mut run = self.run(Which::New).clone();
        run.which = Which::New2;
        self.runs.push(run);
    }

    fn check(&self, why: Why) -> Verdict {
        let v = verdict(&self.pins, &self.needs, &self.runs, self.walk.as_ref());
        let expected = match why {
            Why::Same => Outcome::Same,
            Why::DifferentTwice => Outcome::Different,
            _ => Outcome::NotProven,
        };
        assert_eq!((v.result, v.reason), (expected, why), "{v:?}");
        assert!(
            v.say.is_ascii() && v.say.ends_with('.') && v.say.split_whitespace().count() <= 20,
            "{}",
            v.say
        );
        v
    }
}

fn failure(status: i64) -> RunRecordFailures {
    RunRecordFailures {
        path: "/items".into(),
        status,
        role: if status == 410 {
            CallRole::OldCall
        } else {
            CallRole::Other
        },
        kind: if status == 200 {
            RunRecordFailuresKind::BadBody
        } else {
            RunRecordFailuresKind::Status
        },
    }
}

fn refusal(reason: RefusalReason) -> Refusal {
    Refusal {
        method: "GET".into(),
        path: "/other".into(),
        reason,
        detail: "refused".into(),
        body_sha256: None,
    }
}

fn write() -> RunRecordWantedWrites {
    RunRecordWantedWrites {
        method: "POST".into(),
        path: "/items".into(),
        body_sha256: "body".into(),
    }
}

#[test]
fn pinned_inputs_and_all_read_slots_are_required() {
    let good = Case::good();
    let v = good.check(Why::Same);
    assert_eq!(v.control, ControlState::Caught);
    assert!(v.cautions.is_empty() && v.first_difference.is_none());
    for mutator in [
        |p: &mut Pins| p.attempt_id.clear(),
        |p: &mut Pins| p.who.clear(),
        |p: &mut Pins| p.args_sha256.clear(),
        |p: &mut Pins| p.source_sha256.clear(),
        |p: &mut Pins| p.old_executed_sha256.clear(),
        |p: &mut Pins| p.new_executed_sha256.clear(),
        |p: &mut Pins| p.swap_executed_sha256.clear(),
        |p: &mut Pins| p.patch_sha256.clear(),
        |p: &mut Pins| p.target_sha256 = " ".into(),
        |p: &mut Pins| p.unread = 1,
        |p: &mut Pins| p.must_catch.clear(),
    ] {
        let mut c = good.clone();
        mutator(&mut c.pins);
        c.runs.clear();
        c.check(Why::NotPinned);
    }
    for i in 0..4 {
        let mut c = good.clone();
        let missing = c.runs.remove(i);
        c.check(Why::ReadMissing);
        c.runs.push(missing.clone());
        c.runs.push(missing);
        c.check(Why::ReadMissing);
    }
    let mut c = good;
    c.repeat();
    c.runs.reverse();
    c.check(Why::Same);
    c.run(Which::New2).patch_sha256 = Some("wrong".into());
    c.check(Why::ReadMissing);
}

#[test]
fn first_matching_rule_wins() {
    let mut c = Case::good();
    answer(c.run(Which::Old3), OTHER);
    c.walk = None;
    c.run(Which::New).used_new = false;
    c.run(Which::Old2).not_comparable = Some("Map".into());
    c.run(Which::Old2)
        .refusals
        .push(refusal(RefusalReason::BadPath));
    c.run(Which::Old).failures.push(failure(410));
    c.run(Which::Old2).read_storage = true;
    c.run(Which::New).wanted_writes.push(write());
    c.run(Which::New).state = RunRecordState::Cut;
    c.check(Why::ReadMissing);
    c.run(Which::New).state = RunRecordState::Ok;
    c.check(Why::TriedToChangeJira);
    c.run(Which::New).wanted_writes.clear();
    c.check(Why::ReadsSavedSettings);
    c.run(Which::Old2).read_storage = false;
    c.check(Why::OldCallGone);
    c.run(Which::Old).failures.clear();
    c.check(Why::ReadFailed);
    c.run(Which::Old2).refusals.clear();
    c.check(Why::WrongQuestion);
    c.run(Which::New).used_new = true;
    c.check(Why::NotComparable);
    c.run(Which::Old2).not_comparable = None;
    c.check(Why::DataMoved);
    answer(c.run(Which::Old3), TOTAL);
    c.check(Why::OurCountFailed);
    c.walk = Case::good().walk;
    c.run(Which::Old3).jira_total = Some(52);
    c.run(Which::New).covers.clear();
    c.run(Which::Control).hid = None;
    c.check(Why::OurCountDisagrees);
    c.run(Which::Old3).jira_total = Some(51);
    c.check(Why::NeedNotTested);
    c.run(Which::New).covers.push(Need::NotEmpty);
    c.check(Why::ControlNotCaught);
}

#[test]
fn swaps_have_no_effect_on_any_verdict_field() {
    let mut c = Case::good();
    let before = c.check(Why::Same);
    for which in [Which::Swap, Which::Swap2, Which::Swap2] {
        let mut r = read(which);
        r.seed += 1;
        r.code_asked_as = RunRecordCodeAskedAs::App;
        r.jira_total = Some(0);
        r.failures.push(failure(410));
        r.wanted_writes.push(write());
        c.runs.insert(0, r);
    }
    assert_eq!(c.check(Why::Same), before);
}

#[test]
fn a_hash_without_text_must_be_64_lowercase_hex_digits() {
    let mut c = Case::good();
    for r in &mut c.runs {
        r.answer_text = None;
    }
    c.check(Why::Same);
    for bad in [
        "a".repeat(63),
        "0".repeat(65),
        "A".repeat(64),
        "g".repeat(64),
    ] {
        let mut replay = c.clone();
        replay.run(Which::Control).answer_sha256 = Some(bad.clone());
        replay.check(Why::ControlNotCaught);
        let mut read = c.clone();
        read.run(Which::New).answer_sha256 = Some(bad);
        read.check(Why::ReadMissing);
    }
}

#[test]
fn a_hash_can_stand_alone_but_must_match_available_text() {
    let mut c = Case::good();
    c.repeat();
    for r in &mut c.runs {
        r.answer_text = None;
    }
    c.check(Why::Same);
    c.run(Which::New).answer_sha256 = Some(hash(SHORT));
    c.check(Why::DifferenceNotRepeated);
    c.run(Which::New2).answer_sha256 = Some(hash(SHORT));
    assert!(c.check(Why::DifferentTwice).first_difference.is_none());
    c.run(Which::New2).answer_text = Some(TOTAL.into());
    c.check(Why::ReadMissing);

    let mut c = Case::good();
    for r in &mut c.runs {
        r.answer_sha256 = None;
    }
    c.check(Why::ReadMissing);
    for r in &mut c.runs {
        r.answer_text = None;
        r.not_comparable = Some("Map".into());
    }
    c.check(Why::NotComparable);

    let mut c = Case::good();
    for r in &mut c.runs {
        let raw = if r.which == Which::Control {
            r#"["x","Set"]"#
        } else {
            r#"["x","Map"]"#
        };
        r.answer_text = Some(raw.into());
        r.answer_sha256 = Some(hash(raw));
    }
    c.check(Why::ReadMissing);
    for r in &mut c.runs {
        r.answer_sha256 = None;
        r.not_comparable = Some("unsupported".into());
    }
    c.check(Why::NotComparable);
}

#[test]
fn only_a_count_call_in_a_new_read_warns_about_approximation() {
    let mut c = Case::good();
    c.run(Which::Old).used_count = true;
    c.run(Which::Control).used_count = true;
    c.run(Which::New).jira_total = Some(51);
    assert!(c.check(Why::Same).cautions.is_empty());
    c.run(Which::New).jira_total = None;
    c.repeat();
    c.run(Which::New2).used_count = true;
    assert_eq!(c.check(Why::Same).cautions, [CautionId::CountIsApproximate]);
}

#[test]
fn only_a_gone_old_call_means_the_old_call_is_gone() {
    let mut c = Case::good();
    c.check(Why::Same);
    for role in [CallRole::Other, CallRole::CountCall, CallRole::NewCall] {
        c.run(Which::New).used_count = role == CallRole::CountCall;
        c.run(Which::New).failures = vec![RunRecordFailures {
            role,
            ..failure(410)
        }];
        let v = c.check(Why::ReadFailed);
        assert_eq!(
            v.cautions.contains(&CautionId::CountIsApproximate),
            role == CallRole::CountCall
        );
    }
    c.run(Which::New).failures = vec![failure(410)];
    c.check(Why::OldCallGone);
}

#[test]
fn no_write_or_hidden_failure_can_pass() {
    let mut c = Case::good();
    c.check(Why::Same);
    for r in &mut c.runs {
        r.wanted_writes.push(write());
    }
    let v = c.check(Why::TriedToChangeJira);
    assert_eq!(v.say.matches("POST /items").count(), 1);
    let mut c = Case::good();
    let answer = r#"["o",[["total",["n","0"]],["issues",["a",[]]]]]"#;
    c.answers(answer, answer);
    for r in &mut c.runs {
        r.failures.push(failure(403));
        r.items = 0;
        r.covers.clear();
    }
    c.check(Why::ReadFailed);
}

#[test]
fn even_a_hidden_or_repeated_failure_blocks_both_verdicts() {
    for status in [0, 200, 403, 404, 429, 500] {
        let mut c = Case::good();
        for r in &mut c.runs {
            r.failures.push(failure(status));
        }
        c.check(Why::ReadFailed);
    }
    let mut c = Case::good();
    answer(c.run(Which::New), SHORT);
    c.repeat();
    c.check(Why::DifferentTwice);
    for r in &mut c.runs {
        if r.which == Which::Control {
            continue;
        }
        r.failures.push(failure(200));
        assert_eq!(r.failures.len(), 1);
    }
    c.check(Why::ReadFailed);
    for status in [400, 500] {
        let mut c = Case::good();
        let new = c.run(Which::New);
        new.failures.push(failure(status));
        new.state = RunRecordState::Error;
        new.answer_text = None;
        c.repeat();
        let v = c.check(Why::ReadFailed);
        assert!(v.say.to_lowercase().contains("only the new") && v.say.contains("twice"));
    }
    let mut c = Case::good();
    c.run(Which::New).state = RunRecordState::Error;
    c.run(Which::New).error = Some("410".into());
    c.run(Which::Old).state = RunRecordState::Error;
    c.check(Why::ReadFailed);
    c.run(Which::Old).failures.push(failure(410));
    c.check(Why::OldCallGone);
}

#[test]
fn bad_targets_and_unsupported_answers_cannot_give_a_difference() {
    let mut c = Case::good();
    answer(c.run(Which::New), SHORT);
    c.repeat();
    c.check(Why::DifferentTwice);
    for i in [0, 1, 2, 3, 5] {
        let mut bad = c.clone();
        bad.runs[i].targets_sha256.push("another".into());
        bad.check(Why::WrongQuestion);
        bad.runs[i].targets_sha256.clear();
        bad.check(Why::WrongQuestion);
        let mut bad = c.clone();
        bad.runs[i].not_comparable = Some("class".into());
        bad.check(Why::NotComparable);
        let mut bad = c.clone();
        bad.runs[i].failures.push(failure(403));
        bad.check(Why::ReadFailed);
    }
}

#[test]
fn the_walk_must_confirm_the_old_total_before_any_comparison() {
    for mutate in [
        |w: &mut Walk| w.unique_ids -= 1,
        |w: &mut Walk| w.pages = 0,
        |w: &mut Walk| w.ended = WalkEnded::Cut,
        |w: &mut Walk| w.ended = WalkEnded::NoToken,
        |w: &mut Walk| w.ids_sha256.clear(),
    ] {
        let mut c = Case::good();
        mutate(c.walk.as_mut().expect("walk"));
        c.check(Why::OurCountFailed);
    }
    let mut c = Case::good();
    answer(c.run(Which::New), SHORT);
    c.repeat();
    c.check(Why::DifferentTwice);
    let w = c.walk.as_mut().expect("walk");
    w.items = 50;
    w.unique_ids = 50;
    c.check(Why::OurCountDisagrees);
    c.walk = None;
    c.check(Why::OurCountFailed);
    let mut c = Case::good();
    let page = r#"["o",[["total",["n","51"]],["expand",["s","fields"]]]]"#;
    c.answers(page, page);
    c.pins.holds_total = true;
    c.walk = Case::good().walk;
    c.check(Why::Same);
    answer(c.run(Which::New), r#"["o",[["total",["n","51"]]]]"#);
    c.repeat();
    let v = c.check(Why::DifferentTwice);
    assert_eq!(v.first_difference.expect("dropped field").path, "expand");
}

#[test]
fn old_totals_come_from_the_call_even_for_renamed_or_filtered_results() {
    let mut c = Case::good();
    for r in &mut c.runs {
        if r.which != Which::Control {
            answer(r, r#"["o",[["selected",["n","12"]]]]"#);
        }
    }
    c.walk.as_mut().expect("fixture walk").ended = WalkEnded::EmptyPage;
    c.check(Why::Same);
    for which in OLDS {
        c.run(which).jira_total = Some(12);
        c.check(Why::OurCountDisagrees);
        c.run(which).jira_total = None;
        c.check(Why::OurCountFailed);
        c.run(which).jira_total = Some(51);
    }
    c.pins.holds_total = false;
    c.walk = None;
    c.check(Why::Same);
}

#[test]
fn a_changed_answer_must_follow_a_real_loss() {
    let mut c = Case::both();
    c.run(Which::New).jira_total = Some(1);
    let count = c.runs.last_mut().expect("count control");
    count.hid.as_mut().expect("hidden count").position = 1;
    count.jira_total = Some(0);
    assert_eq!(c.check(Why::Same).control, ControlState::Caught);

    c.run(Which::Control).items = 51;
    c.check(Why::ControlNotCaught);
    c.run(Which::Control).items = 49;
    c.runs.last_mut().expect("count control").jira_total = Some(2);
    c.check(Why::ControlNotCaught);
}

#[test]
fn item_and_count_must_each_change_the_answer() {
    let mut c = Case::both();
    c.check(Why::Same);
    c.runs.reverse();
    c.check(Why::Same);
    // The list changes, but the code returns a constant for the count.
    answer(c.run(Which::Control), TOTAL);
    assert_eq!(
        c.check(Why::ControlNotCaught).control,
        ControlState::NotCaught
    );
    c.runs.remove(0);
    c.check(Why::ControlNotCaught);
    c.pins.must_catch = vec![HidWhat::Item, HidWhat::Item];
    c.check(Why::NotPinned);
    c = Case::both();
    c.pins.must_catch.pop();
    c.check(Why::ControlNotCaught);
}

#[test]
fn an_old_total_can_be_checked_by_reading_items() {
    let mut c = Case::good();
    c.needs = vec![Need::NotEmpty];
    for which in OLDS {
        c.run(which).items = 0;
        c.run(which).covers = vec![Need::NotEmpty];
    }
    c.repeat();
    c.check(Why::Same);
    c.run(Which::New2).jira_total = Some(51);
    c.run(Which::New2).items = 0;
    c.check(Why::NeedNotTested);
}

#[test]
fn a_count_only_repair_needs_a_positive_total() {
    let mut c = Case::both();
    c.runs.remove(4);
    c.pins.must_catch = vec![HidWhat::Count];
    c.needs = vec![Need::NotEmpty];
    for r in &mut c.runs {
        r.items = 0;
    }
    assert_eq!(c.check(Why::Same).cautions, [CautionId::CountIsApproximate]);
    c.repeat();
    c.run(Which::New2).items = 1;
    c.run(Which::New2).jira_total = None;
    c.check(Why::NeedNotTested);
    c.run(Which::New2).jira_total = Some(51);
    c.run(Which::Control)
        .hid
        .as_mut()
        .expect("fixture hid a value")
        .position = 0;
    c.check(Why::ControlNotCaught);
    c.run(Which::New).jira_total = Some(0);
    c.check(Why::NeedNotTested);
}

#[test]
fn one_input_cannot_prove_both_zero_and_some() {
    let mut c = Case::good();
    c.needs.clear();
    c.check(Why::Same);
    c.needs.push(Need::ZeroAndSome);
    for r in &mut c.runs {
        r.covers.push(Need::ZeroAndSome);
    }
    c.check(Why::NeedNotTested);
}

#[test]
fn one_input_cannot_prove_the_walk_request_count() {
    let mut c = Case::good();
    c.needs.push(Need::TwoPages);
    for r in &mut c.runs {
        r.covers.push(Need::TwoPages);
        r.covers.push(Need::WalkRequestCount);
    }
    c.check(Why::Same);
    c.needs.push(Need::WalkRequestCount);
    let verdict = c.check(Why::NeedNotTested);
    assert!(verdict.say.contains("requests"));
    assert!(!verdict.say.contains("Pick a bigger one"));
}

#[test]
fn no_union_of_coverage_and_no_required_old_page_on_new() {
    for need in [
        Need::TotalOverOnePage,
        Need::TwoPages,
        Need::FieldsPresent,
        Need::ScopeSeen,
    ] {
        let mut c = Case::good();
        c.needs = vec![need];
        for which in OLDS {
            c.run(which).covers = vec![Need::NotEmpty, need];
        }
        c.repeat();
        c.check(Why::Same);
        for which in OLDS {
            c.run(which).covers.pop();
            c.check(Why::NeedNotTested);
            c.run(which).covers.push(need);
        }
        c.run(Which::New2).covers.clear();
        c.check(Why::NeedNotTested);
    }
    let mut c = Case::good();
    c.needs.clear();
    c.check(Why::Same);
    c.run(Which::Old2).covers.clear();
    c.check(Why::NeedNotTested);
    let list = r#"["o",[["label",["s","open"]],["items",["a",[]]]]]"#;
    c.answers(list, list);
    for r in &mut c.runs {
        r.items = 0;
        r.covers.clear();
    }
    c.check(Why::NeedNotTested);
}

#[test]
fn control_only_tests_a_match() {
    let mut c = Case::good();
    c.check(Why::Same);
    c.runs.retain(|r| r.which != Which::Control);
    assert_eq!(c.check(Why::ControlNotCaught).control, ControlState::NotRun);
    answer(c.run(Which::New), SHORT);
    c.check(Why::DifferenceNotRepeated);
    c.repeat();
    c.check(Why::DifferentTwice);
    let mut bad = read(Which::Control);
    bad.failures.push(failure(410));
    bad.code_asked_as = RunRecordCodeAskedAs::App;
    c.runs.push(bad);
    let v = c.check(Why::DifferentTwice);
    assert_eq!(v.control, ControlState::NotCaught);
    assert!(v.cautions.is_empty());
}

#[test]
fn only_a_replay_can_make_no_requests() {
    let mut c = Case::good();
    c.repeat();
    assert_eq!(c.run(Which::Control).requests, 0);
    c.check(Why::Same);
    for which in OLDS.into_iter().chain([Which::New, Which::New2]) {
        c.run(which).requests = 0;
        c.check(Why::WrongQuestion);
        c.run(which).requests = 1;
    }
    answer(c.run(Which::New), SHORT);
    answer(c.run(Which::New2), SHORT);
    c.check(Why::DifferentTwice);
    c.run(Which::New2).requests = 0;
    c.check(Why::WrongQuestion);
}

#[test]
fn last_item_can_be_caught_but_unchanged_boolean_cannot() {
    let mut c = Case::good();
    let h = c
        .run(Which::Control)
        .hid
        .as_mut()
        .expect("fixture hid a value");
    h.position = 50;
    h.tried = 2;
    c.check(Why::Same);
    c.run(Which::Control).hid.as_mut().expect("item").tried = 101;
    c.check(Why::ControlNotCaught);
    c.run(Which::Control).hid.as_mut().expect("item").tried = 2;
    for r in &mut c.runs {
        answer(r, r#"["b",true]"#);
    }
    c.check(Why::ControlNotCaught);
}

#[test]
fn every_new_answer_must_agree_or_repeat_the_same_other_value() {
    let mut c = Case::good();
    c.repeat();
    c.check(Why::Same);
    answer(c.run(Which::New2), OTHER);
    c.check(Why::DifferenceNotRepeated);
    answer(c.run(Which::New), SHORT);
    c.check(Why::DifferenceNotRepeated);
    answer(c.run(Which::New2), SHORT);
    c.check(Why::DifferentTwice);
    answer(c.run(Which::New2), TOTAL);
    c.check(Why::DifferenceNotRepeated);
    answer(c.run(Which::Old2), OTHER);
    c.check(Why::DataMoved);
}

#[test]
fn marker_objects_order_and_dates_are_part_of_the_answer() {
    for (old, new) in [
        (r#"["u"]"#, r#"["o",[["$",["s","missing"]]]]"#),
        (r#"["z"]"#, r#"["u"]"#),
        (
            r#"["a",[["n","1"],["n","2"]]]"#,
            r#"["a",[["n","2"],["n","1"]]]"#,
        ),
        (
            r#"["d","2027-01-29T23:59:59.000Z"]"#,
            r#"["d","2027-01-30T00:00:00.000Z"]"#,
        ),
        (
            r#"["d","2027-01-30T00:00:00.000Z"]"#,
            r#"["d","2027-01-30T00:00:01.000Z"]"#,
        ),
        (
            r#"["s","2027-01-29T16:00:00-08:00"]"#,
            r#"["s","2027-01-30T00:00:00Z"]"#,
        ),
    ] {
        let mut c = Case::good();
        c.answers(old, new);
        c.check(Why::DifferenceNotRepeated);
        c.repeat();
        assert!(c.check(Why::DifferentTwice).first_difference.is_some());
    }
    let mut c = Case::good();
    c.answers(
        r#"["o",[["a",["b",true]],["b",["n","2"]]]]"#,
        r#"["o",[["b",["n","2"]],["a",["b",true]]]]"#,
    );
    c.check(Why::Same);
}

#[test]
fn report_call_scope_and_user_identity_once() {
    let mut c = Case::both();
    c.pins.scope = Scope::Call;
    c.run(Which::Old).code_asked_as = RunRecordCodeAskedAs::Both;
    c.run(Which::New).code_asked_as = RunRecordCodeAskedAs::App;
    let v = c.check(Why::Same);
    assert_eq!(v.scope, Scope::Call);
    assert_eq!(
        v.cautions,
        vec![
            CautionId::AskedAsYouNotAsTheApp,
            CautionId::CountIsApproximate,
            CautionId::CallOnly
        ]
    );
}

// A read can be broken in each of these ways, even during playback.
const BAD_READ: &[fn(&mut RunRecord)] = &[
    |r| r.attempt_id.push('x'),
    |r| r.who.push('x'),
    |r| r.args_sha256.push('x'),
    |r| r.executed_sha256.push('x'),
    |r| r.now += 1,
    |r| r.seed ^= 1,
    |r| r.used_old = !r.used_old,
    |r| r.used_new = !r.used_new,
    |r| r.targets_sha256.clear(),
    |r| r.targets_sha256.push("other".into()),
    |r| r.read_storage = true,
    |r| r.wanted_writes.push(write()),
    |r| r.refusals.push(refusal(RefusalReason::MissingPart)),
    |r| r.failures.push(failure(410)),
    |r| r.failures.push(failure(200)),
    |r| r.failures.push(failure(403)),
    |r| r.state = RunRecordState::Cut,
    |r| r.cut_why = Some(RunRecordCutWhy::Size),
    |r| r.state = RunRecordState::Error,
    |r| r.error = Some("failed".into()),
    |r| r.answer_sha256 = None,
    |r| r.answer_sha256 = Some(String::new()),
    |r| r.answer_text = Some(OTHER.into()),
    |r| r.answer_text = Some(r#"["x","Map"]"#.into()),
    |r| r.not_comparable = Some("Map".into()),
];

const BAD_HID: &[fn(&mut Hid)] = &[
    |h| {
        h.what = if h.what == HidWhat::Item {
            HidWhat::Count
        } else {
            HidWhat::Item
        }
    },
    |h| h.in_call.clear(),
    |h| h.role = CallRole::Other,
    |h| h.role = CallRole::OldCall,
    |h| {
        h.role = if h.what == HidWhat::Item {
            CallRole::CountCall
        } else {
            CallRole::NewCall
        }
    },
    |h| h.tried = 0,
    |h| h.position = 0,
    |h| h.item_sha256.clear(),
];

const BAD_WALK: &[fn(&mut Walk)] = &[
    |w| w.attempt_id.push('x'),
    |w| w.who.push('x'),
    |w| w.target_sha256.push('x'),
    |w| w.failures = 1,
    |w| w.items += 1,
    |w| w.unique_ids -= 1,
    |w| w.ids_sha256.clear(),
    |w| w.pages = 0,
    |w| w.ended = WalkEnded::Cut,
    |w| w.ended = WalkEnded::NoToken,
    |w| w.started_at.clear(),
];

const BAD_PROOF: &[fn(&mut Case)] = &[
    |c| c.pins.unread = 1,
    |c| c.pins.source_sha256.clear(),
    |c| c.pins.must_catch.clear(),
    |c| c.pins.now += 1,
    |c| c.pins.seed ^= 1,
    |c| c.walk = None,
    |c| c.run(Which::Old2).jira_total = None,
    |c| c.run(Which::Old3).jira_total = Some(0),
    |c| c.run(Which::Old2).covers.clear(),
    |c| {
        c.run(Which::Old3)
            .covers
            .retain(|n| *n != Need::TotalOverOnePage)
    },
    |c| c.run(Which::New).covers.clear(),
    |c| c.needs.push(Need::FieldsPresent),
    |c| c.run(Which::New).patch_sha256 = None,
    |c| c.run(Which::New).patch_sha256 = Some("other".into()),
    |c| c.run(Which::Old3).answer_sha256 = Some(hash(OTHER)),
    |c| c.run(Which::New).answer_sha256 = Some(hash(SHORT)),
    |c| c.run(Which::New2).patch_sha256 = None,
    |c| c.run(Which::New2).covers.clear(),
    |c| c.run(Which::New2).requests = 0,
    |c| c.run(Which::Old).requests = 0,
];

#[test]
fn a_broken_new_read_cannot_support_a_caught_control() {
    let c = Case::both();
    assert_eq!(c.check(Why::Same).control, ControlState::Caught);
    for mutate in BAD_READ {
        let mut bad = c.clone();
        mutate(bad.run(Which::New));
        let v = verdict(&bad.pins, &bad.needs, &bad.runs, bad.walk.as_ref());
        assert_eq!(v.control, ControlState::NotCaught, "{v:?}");
    }
    let mut bad = c.clone();
    bad.run(Which::New).hid = bad.run(Which::Control).hid.clone();
    assert_eq!(bad.check(Why::ReadMissing).control, ControlState::NotCaught);
    let mut bad = c;
    bad.run(Which::New).requests = 0;
    assert_eq!(
        bad.check(Why::WrongQuestion).control,
        ControlState::NotCaught
    );
}

#[test]
fn each_control_field_and_walk_field_is_checked() {
    let c = Case::both();
    c.check(Why::Same);
    for i in [4, 5] {
        for mutate in BAD_READ {
            let mut bad = c.clone();
            mutate(&mut bad.runs[i]);
            assert_eq!(
                bad.check(Why::ControlNotCaught).control,
                ControlState::NotCaught
            );
        }
        for mutate in BAD_HID {
            let mut bad = c.clone();
            mutate(bad.runs[i].hid.as_mut().expect("fixture hid a value"));
            bad.check(Why::ControlNotCaught);
        }
    }
    for mutate in BAD_WALK {
        let mut bad = c.clone();
        mutate(bad.walk.as_mut().expect("fixture walk"));
        bad.check(Why::OurCountFailed);
    }
}

// Timing and accounting fields can vary without changing the verdict. Even these
// fields must have the right wire type before a control can be checked.
#[test]
fn malformed_control_fields_cannot_enter_the_checker() {
    TestRunner::new(Config {
        cases: 64,
        rng_seed: RngSeed::Fixed(0x5110_5eed),
        failure_persistence: None,
        ..Config::default()
    })
    .run(&(any::<u32>(), 1u32..3000), |(seed, ms)| {
        let mut c = Case::both();
        c.pins.seed = seed.into();
        for r in &mut c.runs {
            r.seed = c.pins.seed;
            r.ms = ms.into();
        }
        for slot in [4, 5] {
            let raw = serde_json::to_value(&c.runs[slot]).expect("serialize control");
            c.runs[slot] = serde_json::from_value(raw.clone()).expect("control");
            c.check(Why::Same);
            let fields = raw.as_object().expect("control").keys().map(String::as_str);
            for field in fields.chain(["error", "cutWhy", "notComparable"]) {
                let mut bad = raw.clone();
                bad[field] = serde_json::json!({});
                prop_assert!(
                    serde_json::from_value::<RunRecord>(bad).is_err(),
                    "{}",
                    field
                );
            }
        }
        Ok(())
    })
    .expect("accepted a malformed control field");
}

#[derive(Debug, Clone, Copy)]
enum Fault {
    Read(usize, usize),
    Walk(usize),
    Hide(usize, usize),
    Control(usize, usize),
    Proof(usize),
    Missing(usize),
    Duplicate(usize),
}

impl Fault {
    fn apply(self, c: &mut Case) {
        match self {
            Self::Read(slot, i) => BAD_READ[i](&mut c.runs[slot]),
            Self::Walk(i) => BAD_WALK[i](c.walk.as_mut().expect("fixture walk")),
            Self::Hide(slot, i) => {
                BAD_HID[i](c.runs[slot].hid.as_mut().expect("fixture hid a value"))
            }
            Self::Control(slot, i) => match i {
                0 => c.runs[slot].hid = None,
                1 => c.runs[slot].patch_sha256 = None,
                2 => c.runs[slot].patch_sha256 = Some("wrong".into()),
                3 => c.runs[slot].answer_sha256 = c.runs[1].answer_sha256.clone(),
                _ => unreachable!(),
            },
            Self::Proof(i) => BAD_PROOF[i](c),
            Self::Missing(i) => {
                c.runs.remove(i);
            }
            Self::Duplicate(i) => c.runs.push(c.runs[i].clone()),
        }
    }
}

fn faults() -> Vec<Fault> {
    let mut faults = Vec::new();
    for slot in 0..7 {
        faults.extend((0..BAD_READ.len()).map(|i| Fault::Read(slot, i)));
        faults.push(Fault::Duplicate(slot));
        if slot != 6 {
            faults.push(Fault::Missing(slot));
        } // new2 is optional
    }
    for slot in [4, 5] {
        faults.extend((0..BAD_HID.len()).map(|i| Fault::Hide(slot, i)));
        faults.extend((0..4).map(|i| Fault::Control(slot, i)));
    }
    faults.extend((0..BAD_WALK.len()).map(Fault::Walk));
    faults.extend((0..BAD_PROOF.len()).map(Fault::Proof));
    faults
}

type Decide = fn(&Pins, &[Need], &[RunRecord], Option<&Walk>) -> Verdict;
type Sample = (usize, u64, u32, u32);

fn rejects_broken_proofs(decide: Decide) -> Result<u32, TestError<Sample>> {
    let mut runner = TestRunner::new(Config {
        cases: 100_000,
        rng_seed: RngSeed::Fixed(0x5110_5eed),
        failure_persistence: None,
        max_shrink_iters: 0,
        ..Config::default()
    });
    let faults = faults();
    let seen: Vec<_> = faults.iter().map(|_| Cell::new(false)).collect();
    let checks = Cell::new(0);
    let mut base = Case::both();
    base.repeat();
    for r in &mut base.runs {
        r.answer_text = None;
    }
    runner.run(
        &(
            0..faults.len(),
            53u64..1_000_000,
            any::<u32>(),
            any::<u32>(),
        ),
        |(i, count, now, seed)| {
            let mut c = base.clone();
            c.pins.now = now.into();
            c.pins.seed = seed.into();
            let digest = hash(&format!(r#"["n","{count}"]"#));
            for r in &mut c.runs {
                r.now = c.pins.now;
                r.seed = c.pins.seed;
                if r.which != Which::Control {
                    r.answer_sha256 = Some(digest.clone());
                    r.jira_total = Some(count);
                }
            }
            c.runs[5]
                .hid
                .as_mut()
                .expect("fixture hid a value")
                .position = count;
            c.runs[5].jira_total = Some(count - 1);
            let w = c.walk.as_mut().expect("fixture walk");
            w.items = count;
            w.unique_ids = count;
            let check = |c: &Case| decide(&c.pins, &c.needs, &c.runs, c.walk.as_ref()).result;
            prop_assert_eq!(check(&c), Outcome::Same, "unbroken proof");
            let fault = faults[i];
            fault.apply(&mut c);
            prop_assert_ne!(check(&c), Outcome::Same, "accepted {:?}", fault);
            seen[i].set(true);
            checks.set(checks.get() + 1);
            Ok(())
        },
    )?;
    assert!(seen.iter().all(Cell::get));
    Ok(checks.get())
}

#[test]
fn no_broken_rule_ever_returns_same() {
    assert_eq!(
        rejects_broken_proofs(verdict).expect("false match"),
        100_000
    );
}

#[test]
fn the_same_property_catches_a_checker_that_ignores_the_control() {
    fn wrong(pins: &Pins, needs: &[Need], runs: &[RunRecord], walk: Option<&Walk>) -> Verdict {
        let mut v = verdict(pins, needs, runs, walk);
        if v.reason == Why::ControlNotCaught {
            v.result = Outcome::Same;
        }
        v
    }
    let Err(TestError::Fail(reason, (i, ..))) = rejects_broken_proofs(wrong) else {
        panic!("the broken checker escaped detection");
    };
    assert!(reason.to_string().contains("accepted"), "{reason}");
    assert!(matches!(
        faults()[i],
        Fault::Control(..)
            | Fault::Hide(..)
            | Fault::Read(4 | 5, _)
            | Fault::Missing(4 | 5)
            | Fault::Duplicate(4 | 5)
    ));
}
