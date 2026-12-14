use bib_core::{
    types::{
        CautionId, ControlState, Need, Pins, ReasonId as Why, Refusal, RefusalReason,
        Result as Outcome, RunRecord, RunRecordCodeAskedAs, RunRecordFailures, RunRecordHid,
        RunRecordHidWhat, RunRecordState, RunRecordWantedWrites, Scope, Verdict, Walk, WalkEnded,
        Which,
    },
    verdict,
};
use proptest::{
    prelude::*,
    test_runner::{Config, RngSeed, TestError, TestRunner},
};
use std::cell::Cell;

const TOTAL: &str = r#"["n","51"]"#;
const SHORT: &str = r#"["n","50"]"#;
const OTHER: &str = r#"["n","52"]"#;
const TIME: &str = "2027-01-29T23:59:59.000Z";

#[derive(Clone)]
struct Case {
    pins: Pins,
    needs: Vec<Need>,
    runs: Vec<RunRecord>,
    walk: Option<Walk>,
}

fn read(which: Which) -> RunRecord {
    let old = matches!(which, Which::Old | Which::Old2 | Which::Old3);
    let swap = matches!(which, Which::Swap | Which::Swap2);
    let control = which == Which::Control;
    RunRecord {
        which,
        attempt_id: "one".into(),
        who: "user".into(),
        args_sha256: "args".into(),
        executed_sha256: if old {
            "before"
        } else if swap {
            "address"
        } else {
            "after"
        }
        .into(),
        patch_sha256: (!old && !swap).then(|| "patch".into()),
        state: RunRecordState::Ok,
        error: None,
        cut_why: None,
        answer_text: Some(if swap || control { SHORT } else { TOTAL }.into()),
        // Even different answers come with the same untrusted digest.
        answer_sha256: Some("untrusted".into()),
        used_old: old,
        used_new: !old,
        targets_sha256: vec!["board".into()],
        failures: vec![],
        wanted_writes: vec![],
        refusals: vec![],
        read_storage: false,
        code_asked_as: RunRecordCodeAskedAs::User,
        covers: vec![Need::NotEmpty, Need::TotalOverOnePage],
        requests: if control { 0 } else { 1 },
        items: 50,
        points_estimate: 0.into(),
        ms: 1.into(),
        started_at: TIME.into(),
        hid: control.then(|| RunRecordHid {
            what: RunRecordHidWhat::FirstItem,
            in_call: "/items".into(),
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
                scope: Scope::Code,
                unread: 0,
                source_sha256: "source".into(),
                patch_sha256: "patch".into(),
                old_executed_sha256: "before".into(),
                swap_executed_sha256: "address".into(),
                new_executed_sha256: "after".into(),
                target_sha256: "board".into(),
                holds_total: true,
            },
            needs: vec![Need::TotalOverOnePage],
            runs: [
                Which::Old,
                Which::Swap,
                Which::New,
                Which::Old2,
                Which::Old3,
                Which::Swap2,
                Which::Control,
            ]
            .map(read)
            .into(),
            walk: Some(Walk {
                items: 51,
                unique_ids: 51,
                pages: 2,
                ids_sha256: "ids".into(),
                ended: WalkEnded::IsLast,
                started_at: TIME.into(),
            }),
        }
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
            self.run(which).answer_text = Some(old.into());
        }
        self.run(Which::New).answer_text = Some(new.into());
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
    }
}

fn refusal(reason: RefusalReason) -> Refusal {
    Refusal {
        method: "GET".into(),
        path: "/other".into(),
        reason,
        detail: "refused".into(),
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
    ] {
        let mut c = good.clone();
        mutator(&mut c.pins);
        c.runs.clear();
        c.check(Why::NotPinned);
    }
    for i in 0..6 {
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
    c.run(Which::Old3).answer_text = Some(OTHER.into());
    c.walk = None;
    c.run(Which::New).used_new = false;
    c.run(Which::Swap2)
        .refusals
        .push(refusal(RefusalReason::BadPath));
    c.run(Which::Old).failures.push(failure(410));
    c.run(Which::Old2).read_storage = true;
    c.run(Which::New).wanted_writes.push(write());
    c.run(Which::Swap).state = RunRecordState::Cut;
    c.check(Why::ReadMissing);
    c.run(Which::Swap).state = RunRecordState::Ok;
    c.check(Why::TriedToChangeJira);
    c.run(Which::New).wanted_writes.clear();
    c.check(Why::ReadsSavedSettings);
    c.run(Which::Old2).read_storage = false;
    c.check(Why::OldCallGone);
    c.run(Which::Old).failures.clear();
    c.check(Why::ReadFailed);
    c.run(Which::Swap2).refusals.clear();
    c.check(Why::WrongQuestion);
    c.run(Which::New).used_new = true;
    c.check(Why::DataMoved);
    c.run(Which::Old3).answer_text = Some(TOTAL.into());
    c.check(Why::OurCountFailed);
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
    c.run(Which::New).answer_text = Some(SHORT.into());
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
    c.run(Which::New).answer_text = Some(SHORT.into());
    c.repeat();
    c.check(Why::DifferentTwice);
    for i in [0, 1, 2, 3, 4, 5, 7] {
        let mut bad = c.clone();
        bad.runs[i].targets_sha256.push("another".into());
        bad.check(Why::WrongQuestion);
        bad.runs[i].targets_sha256.clear();
        bad.check(Why::WrongQuestion);
        let mut bad = c.clone();
        bad.runs[i].answer_text = Some(r#"["x","class"]"#.into());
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
    c.run(Which::New).answer_text = Some(SHORT.into());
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
    c.run(Which::New).answer_text = Some(r#"["o",[["total",["n","51"]]]]"#.into());
    c.repeat();
    let v = c.check(Why::DifferentTwice);
    assert_eq!(v.first_difference.expect("dropped field").path, "expand");
    c.answers(r#"["s","51"]"#, r#"["s","51"]"#);
    c.pins.holds_total = true;
    c.walk = Case::good().walk;
    c.check(Why::OurCountFailed);
}

#[test]
fn equal_answers_need_real_items_and_every_required_observation() {
    let mut c = Case::good();
    c.needs.clear();
    c.check(Why::Same);
    c.run(Which::Old2).covers.retain(|n| *n != Need::NotEmpty);
    c.check(Why::NeedNotTested);
    for answer in [
        r#"["a",[]]"#,
        r#"["o",[]]"#,
        r#"["u"]"#,
        r#"["z"]"#,
        r#"["s",""]"#,
        r#"["o",[["label",["s","open"]],["items",["a",[]]]]]"#,
    ] {
        let mut c = Case::good();
        c.answers(answer, answer);
        c.check(Why::NeedNotTested);
    }
    for need in [Need::TwoPages, Need::FieldsPresent, Need::ScopeSeen] {
        let mut c = Case::good();
        c.needs.push(need);
        c.check(Why::NeedNotTested);
        for r in &mut c.runs {
            r.covers.push(need);
        }
        c.check(Why::Same);
    }
    let mut c = Case::good();
    c.needs.push(Need::ZeroAndSome);
    for r in &mut c.runs {
        r.covers.push(Need::ZeroAndSome);
    }
    // A single set of pinned inputs cannot establish both cases.
    c.check(Why::NeedNotTested);
}

#[test]
fn control_is_only_a_test_of_a_match() {
    let good = Case::good();
    let mut missing = good.clone();
    missing.runs.retain(|r| r.which != Which::Control);
    assert_eq!(
        missing.check(Why::ControlNotCaught).control,
        ControlState::NotRun
    );
    missing.run(Which::New).answer_text = Some(SHORT.into());
    missing.check(Why::DifferenceNotRepeated);
    missing.repeat();
    missing.check(Why::DifferentTwice);
    for mutate in [
        |r: &mut RunRecord| r.hid = None,
        |r: &mut RunRecord| r.hid.as_mut().expect("hid").item_sha256.clear(),
        |r: &mut RunRecord| r.answer_text = Some(TOTAL.into()),
        |r: &mut RunRecord| r.answer_text = Some("bogus".into()),
        |r: &mut RunRecord| r.executed_sha256.clear(),
        |r: &mut RunRecord| r.attempt_id.clear(),
        |r: &mut RunRecord| r.who.clear(),
        |r: &mut RunRecord| r.args_sha256.clear(),
        |r: &mut RunRecord| r.targets_sha256.clear(),
        |r: &mut RunRecord| r.state = RunRecordState::Error,
        |r: &mut RunRecord| r.used_new = false,
        |r: &mut RunRecord| r.failures.push(failure(200)),
        |r: &mut RunRecord| r.read_storage = true,
        |r: &mut RunRecord| r.wanted_writes.push(write()),
        |r: &mut RunRecord| r.refusals.push(refusal(RefusalReason::Limit)),
    ] {
        let mut bad = good.clone();
        mutate(bad.run(Which::Control));
        assert_eq!(
            bad.check(Why::ControlNotCaught).control,
            ControlState::NotCaught
        );
    }
    let mut c = good;
    c.runs.push(read(Which::Control));
    c.check(Why::ControlNotCaught);
    c.run(Which::New).covers.clear();
    c.check(Why::NeedNotTested);
}

#[test]
fn every_new_answer_must_agree_or_repeat_the_same_other_value() {
    let mut c = Case::good();
    c.repeat();
    c.run(Which::New2).answer_sha256 = None;
    c.run(Which::New).answer_sha256 = Some("mismatch".into());
    c.check(Why::Same);
    c.run(Which::New2).answer_text = Some(OTHER.into());
    c.check(Why::DifferenceNotRepeated);
    c.run(Which::New).answer_text = Some(SHORT.into());
    c.check(Why::DifferenceNotRepeated);
    c.run(Which::New2).answer_text = Some(SHORT.into());
    c.check(Why::DifferentTwice);
    c.run(Which::New2).answer_text = Some(TOTAL.into());
    c.check(Why::DifferenceNotRepeated);
    c.run(Which::Old2).answer_text = Some(OTHER.into());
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
    let mut c = Case::good();
    c.pins.scope = Scope::Call;
    c.run(Which::Old).code_asked_as = RunRecordCodeAskedAs::Both;
    c.run(Which::New).code_asked_as = RunRecordCodeAskedAs::App;
    let v = c.check(Why::Same);
    assert_eq!(v.scope, Scope::Call);
    assert_eq!(
        v.cautions,
        vec![CautionId::AskedAsYouNotAsTheApp, CautionId::CallOnly]
    );
}

// Generate a valid proof, then break one gate. Every mutation must stand on its own.
fn break_rule(c: &mut Case, fault: u8, slot: usize) {
    let which = c.runs[slot].which;
    match fault {
        0 => c.pins.unread = 1,
        1 => c.pins.source_sha256.clear(),
        2 => {
            c.runs.remove(slot);
        }
        3 => c.runs.push(c.runs[slot].clone()),
        4 => c.run(which).attempt_id.push('x'),
        5 => c.run(which).args_sha256.push('x'),
        6 => c.run(which).who.push('x'),
        7 => c.run(which).executed_sha256.push('x'),
        8 => c.run(which).state = RunRecordState::Cut,
        9 => c.run(which).wanted_writes.push(write()),
        10 => c.run(which).read_storage = true,
        11 => c.run(Which::Old3).failures.push(failure(410)),
        12 => c.run(which).failures.push(failure(200)),
        13 => c.run(which).state = RunRecordState::Error,
        14 => c.run(which).refusals.push(refusal(RefusalReason::BadPath)),
        15 => c.run(which).used_new = c.run(which).used_old,
        16 => c.run(which).targets_sha256.push("other".into()),
        17 => c.run(which).answer_text = Some(r#"["x","map"]"#.into()),
        18 => c.run(which).answer_text = None,
        19 => c.run(Which::Old3).answer_text = Some(OTHER.into()),
        20 => c.walk = None,
        21 => c.walk.as_mut().expect("walk").ended = WalkEnded::Cut,
        22 => c.walk.as_mut().expect("walk").unique_ids -= 1,
        23 => {
            let w = c.walk.as_mut().expect("walk");
            w.unique_ids += 1;
            w.items += 1;
        }
        24 => c.run(Which::New).covers.clear(),
        25 => c.needs.push(Need::FieldsPresent),
        26 => c.runs.retain(|r| r.which != Which::Control),
        27 => c.run(Which::Control).hid = None,
        28 => c.run(Which::Control).answer_text = c.run(Which::New).answer_text.clone(),
        29 => c.run(Which::Control).state = RunRecordState::Error,
        30 => c.run(Which::Control).executed_sha256.push('x'),
        31 => c.run(Which::New).answer_text = Some(SHORT.into()),
        32 => {
            c.repeat();
            c.run(Which::New2).answer_text = Some(SHORT.into());
        }
        33 => c.run(Which::Old2).items = 0,
        34 => c.run(which).targets_sha256.clear(),
        35 => c.run(which).requests = 0,
        36 => c.run(Which::New).patch_sha256 = Some("wrong".into()),
        37 => c.run(Which::Old2).covers.retain(|n| *n != Need::NotEmpty),
        38 => c
            .run(Which::Old2)
            .covers
            .retain(|n| *n != Need::TotalOverOnePage),
        39 => c.run(Which::Control).failures.push(failure(403)),
        _ => unreachable!(),
    }
}

type Decide = fn(&Pins, &[Need], &[RunRecord], Option<&Walk>) -> Verdict;

fn rejects_broken_proofs(
    decide: Decide,
) -> std::result::Result<u32, TestError<(u8, usize, u64, bool)>> {
    const CASES: u32 = 100_000;
    let mut runner = TestRunner::new(Config {
        cases: CASES,
        rng_seed: RngSeed::Fixed(0x51_10_5eed),
        failure_persistence: None,
        max_shrink_iters: 0,
        ..Config::default()
    });
    let base = Case::good();
    let checks = Cell::new(0u32);
    let covered = Cell::new(0u64);
    runner.run(
        &(0u8..40, 0usize..6, 53u64..1_000_000, any::<bool>()),
        |(fault, slot, count, repeat)| {
            let mut c = base.clone();
            let answer = format!(r#"["n","{count}"]"#);
            for w in [Which::Old, Which::Old2, Which::Old3, Which::New] {
                c.run(w).answer_text = Some(answer.clone());
            }
            let w = c.walk.as_mut().expect("walk");
            w.items = count;
            w.unique_ids = count;
            if repeat && fault != 32 {
                c.repeat();
            }
            break_rule(&mut c, fault, slot);
            let v = decide(&c.pins, &c.needs, &c.runs, c.walk.as_ref());
            prop_assert_ne!(v.result, Outcome::Same, "fault {} in slot {}", fault, slot);
            covered.set(covered.get() | (1u64 << fault));
            checks.set(checks.get() + 1);
            Ok(())
        },
    )?;
    assert_eq!(covered.get(), (1u64 << 40) - 1);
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
    assert!(matches!(
        rejects_broken_proofs(wrong),
        Err(TestError::Fail(_, (26..=30 | 39, _, _, _)))
    ));
}
