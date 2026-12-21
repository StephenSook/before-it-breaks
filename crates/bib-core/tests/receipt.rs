use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use bib_core::receipt::{
    Keys, build_body, check, inspect, short_decode, short_encode, sign, sign_text,
};
use bib_core::types::{
    CautionId, CheckWord, ControlState, PullRequest, ReasonId, Receipt, ReceiptExecuted,
    ReceiptShown, ReceiptV, Result as Outcome, Scope,
};
use ed25519_dalek::{Signer, SigningKey};
use proptest::{prelude::*, strategy::ValueTree, test_runner::TestRunner};

const DAY: u64 = 86_400_000;
const NOW: u64 = 20_000 * DAY;

fn key() -> SigningKey {
    let seed = any::<[u8; 32]>()
        .new_tree(&mut TestRunner::default())
        .expect("draw a fresh test key")
        .current();
    SigningKey::from_bytes(&seed)
}

fn facts() -> Receipt {
    Receipt {
        v: ReceiptV::V1,
        key_name: "main-1".into(),
        scope: Scope::Call,
        control: ControlState::Caught,
        result: Outcome::Same,
        reason: ReasonId::Same,
        cautions: vec![
            CautionId::AskedAsYouNotAsTheApp,
            CautionId::CountIsApproximate,
            CautionId::CallOnly,
        ],
        app: "\u{1f600}".repeat(24),
        source_sha256: "a1".repeat(32),
        patch_sha256: "b2".repeat(32),
        inputs_sha256: "c3".repeat(32),
        site_hash: "d4".repeat(32),
        account_hash: "e5".repeat(32),
        old: "ac".repeat(12),
        new: "ac".repeat(12),
        old2: "ac".repeat(12),
        shown: ReceiptShown {
            old: Some(4641.into()),
            new: Some(4641.into()),
            counted: Some(4641.into()),
        },
        executed: ReceiptExecuted {
            old: "a0".repeat(8),
            new: "b0".repeat(8),
        },
        made_at: NOW,
        call_ends: Some("2028-02-29".into()),
        pull_request: None,
        signature: String::new(),
    }
}

fn seal(r: &Receipt, sk: &SigningKey) -> Vec<u8> {
    short_encode(&sign(r, |body| sk.sign(body).to_bytes()).expect("valid receipt facts"))
}

fn trusted(sk: &SigningKey) -> Keys {
    Keys::from([("main-1".into(), B64.encode(sk.verifying_key().as_bytes()))])
}

#[test]
fn longest_original_receipt_has_one_encoding_including_its_signature() {
    let sk = key();
    let mut r = facts();
    for reason in [ReasonId::Same, ReasonId::DifferenceNotRepeated] {
        r.reason = reason;
        if reason != ReasonId::Same {
            r.result = Outcome::NotProven;
        }
        let bytes = seal(&r, &sk);
        assert_eq!(bytes.len(), 400);
        let signed = short_decode(&bytes).unwrap();
        let body = build_body(&r).unwrap();
        assert_eq!(body, bytes[..336]);
        assert_eq!(sign_text(&r).unwrap(), B64.encode(&body));
        let mut expected = r.clone();
        expected.signature = B64.encode(sk.sign(&body).to_bytes());
        assert_eq!(signed, expected);
        assert_eq!(short_encode(&signed), bytes);
    }
}

#[test]
fn only_a_verified_receipt_names_the_pull_request_and_commit() {
    let sk = key();
    let keys = trusted(&sk);
    let mut r = facts();
    r.scope = Scope::Code;
    r.cautions.clear();
    let original = seal(&r, &sk);
    assert!(check(&original, &keys, NOW).pull_request.is_none());
    r.pull_request = Some(PullRequest {
        url: "https://github.com/a-team/my.app/pull/123".into(),
        head_sha: "01fa".repeat(10),
    });
    let bytes = seal(&r, &sk);
    let result = check(&bytes, &keys, NOW);
    assert_eq!(result.word, CheckWord::SameAnswer);
    assert_eq!(result.pull_request, r.pull_request);
    assert_eq!(short_decode(&bytes).unwrap().pull_request, r.pull_request);
    for end in 0..bytes.len() {
        assert!(short_decode(&bytes[..end]).is_err());
    }
    for pos in [bytes.len() - 64 - 20 - 1, bytes.len() - 64 - 1] {
        let mut changed = bytes.clone();
        changed[pos] ^= 1;
        let result = check(&changed, &keys, NOW);
        assert_eq!(result.word, CheckWord::ChangedAfterSigning);
        assert!(result.pull_request.is_none());
    }
    r.pull_request = None;
    assert_eq!(seal(&r, &sk), original);
}

#[test]
fn a_pull_request_needs_a_public_address_and_a_whole_commit() {
    let mut r = facts();
    let mut pull = PullRequest {
        url: "https://github.com/org/repo/pull/3".into(),
        head_sha: "0a".repeat(20),
    };
    r.pull_request = Some(pull.clone());
    assert!(build_body(&r).is_err()); // A call-only comparison never ran the code.
    r.scope = Scope::Code;
    r.cautions.clear();
    pull.head_sha.pop();
    r.pull_request = Some(pull.clone());
    assert!(build_body(&r).is_err());
    pull.head_sha.push('a');
    for url in [
        "https://example.org/org/repo/pull/3",
        "https://github.com/org/repo/issues/3",
        "https://github.com/org/../pull/3",
        "https://github.com/org/repo/pull/3#x",
    ] {
        pull.url = url.into();
        r.pull_request = Some(pull.clone());
        assert!(build_body(&r).is_err());
    }
    pull.url = format!("https://github.com/org/{}/pull/1", "x".repeat(168));
    r.pull_request = Some(pull.clone());
    let bytes = seal(&r, &key());
    assert_eq!(bytes.len(), 600);
    assert_eq!(B64.encode(&bytes).len(), 800);
    assert_eq!(short_decode(&bytes).unwrap().pull_request, r.pull_request);
    pull.url.push('2');
    r.pull_request = Some(pull);
    assert!(build_body(&r).is_err());
}

#[test]
fn every_bit_and_every_cut_including_a_changed_number() {
    let sk = key();
    let keys = trusted(&sk);
    let bytes = seal(&facts(), &sk);
    assert_eq!(check(&bytes, &keys, NOW).word, CheckWord::SameAnswer);
    assert_eq!(bytes.len() * 8, 3200);
    for i in 0..bytes.len() {
        assert!(short_decode(&bytes[..i]).is_err());
        assert_eq!(
            inspect(&bytes[..i], &keys, NOW).message,
            Some("This receipt is broken or cut short.")
        );
        for bit in 0..8 {
            let mut edited = bytes.clone();
            edited[i] ^= 1 << bit;
            let bad = check(&edited, &keys, NOW);
            assert_ne!(bad.word, CheckWord::SameAnswer, "byte {i} bit {bit}");
            // Except for the key name and the two lengths, the envelope
            // still identifies our key and the exact message to verify.
            if i == 0 || i == 8 || i == 9 || i > 10 {
                assert_eq!(
                    bad.word,
                    CheckWord::ChangedAfterSigning,
                    "byte {i} bit {bit}"
                );
            }
            assert!(bad.shown.is_none());
        }
    }
    let mut r = short_decode(&bytes).unwrap();
    r.shown.new = Some(4640.into());
    assert_eq!(
        check(&short_encode(&r), &keys, NOW).word,
        CheckWord::ChangedAfterSigning
    );
    r = short_decode(&bytes).unwrap();
    std::mem::swap(&mut r.site_hash, &mut r.account_hash);
    assert_eq!(
        check(&short_encode(&r), &keys, NOW).word,
        CheckWord::ChangedAfterSigning
    );
}

// Check both the original signature and the consistency of the claimed SAME result.
fn refuse_changed_evidence(r: &Receipt, sk: &SigningKey, message: &str) {
    let keys = trusted(sk);
    let edited = check(&short_encode(r), &keys, NOW);
    assert_eq!(edited.word, CheckWord::ChangedAfterSigning);
    assert!(edited.shown.is_none());

    let signed = inspect(&seal(r, sk), &keys, NOW);
    assert_eq!(signed.check.word, CheckWord::NotProven);
    assert_eq!(signed.message, Some(message));
    assert!(signed.check.shown.is_none());
}

#[test]
fn receipt_refuses_a_substituted_run_from_another_valid_check() {
    let sk = key();
    let keys = trusted(&sk);
    let first = seal(&facts(), &sk);
    let mut other = facts();
    other.old = "de".repeat(12);
    other.new.clone_from(&other.old);
    other.old2.clone_from(&other.old);
    other.executed.new = "cd".repeat(8);
    let second = seal(&other, &sk);
    for bytes in [&first, &second] {
        assert_eq!(check(bytes, &keys, NOW).word, CheckWord::SameAnswer);
    }

    let mut mixed = short_decode(&first).unwrap();
    let replacement = short_decode(&second).unwrap();
    mixed.new = replacement.new;
    mixed.executed.new = replacement.executed.new;
    refuse_changed_evidence(&mixed, &sk, "this receipt does not add up");
}

#[test]
fn receipt_refuses_an_omitted_page_in_the_independent_count() {
    let sk = key();
    // Only the total of the pages is on the receipt. Drop the middle page from that count.
    let pages = [50_u32, 50, 3];
    let total = Some(pages.iter().sum::<u32>().into());
    let mut r = facts();
    r.shown = ReceiptShown {
        old: total.clone(),
        new: total.clone(),
        counted: total,
    };
    let complete = seal(&r, &sk);
    assert_eq!(
        check(&complete, &trusted(&sk), NOW).word,
        CheckWord::SameAnswer
    );

    let mut missing = short_decode(&complete).unwrap();
    missing.shown.counted = Some((pages[0] + pages[2]).into());
    refuse_changed_evidence(
        &missing,
        &sk,
        "The counts in this receipt do not support its answer.",
    );
}

#[test]
fn caught_and_coverage_reasons_require_the_answers_they_describe() {
    let sk = key();
    let mut r = facts();
    r.result = Outcome::NotProven;
    r.control = ControlState::NotCaught;
    let run = |r: &Receipt| inspect(&seal(r, &sk), &trusted(&sk), NOW);
    for reason in [ReasonId::ControlNotCaught, ReasonId::NeedNotTested] {
        r.reason = reason;
        assert_eq!(run(&r).message, None);
        for edit in [
            |r: &mut Receipt| r.old2 = "ff".repeat(12),
            |r: &mut Receipt| r.new = "ff".repeat(12),
        ] {
            let mut other = r.clone();
            edit(&mut other);
            assert_eq!(run(&other).message, Some("this receipt does not add up"));
        }
    }
}

#[test]
fn reject_even_signed_noncanonical_bytes() {
    let sk = key();
    let keys = trusted(&sk);
    let mut r = facts();
    r.app = "Board".into();
    let mut bytes = seal(&r, &sk);
    assert_eq!(check(&bytes, &keys, NOW).word, CheckWord::SameAnswer);
    bytes.push(0);
    assert!(short_decode(&bytes).is_err());
    assert_ne!(check(&bytes, &keys, NOW).word, CheckWord::SameAnswer);
    let body = build_body(&r).unwrap();
    let mut extra = body.clone();
    extra.push(0);
    // Version, invalid control, result, unused bits, reason, text length and UTF-8.
    let mut bad = vec![extra];
    for (index, value) in [
        (0, 2),
        (8, 6),
        (8, 24),
        (8, 32),
        (9, 16),
        (10, 0xff),
        (12, 0xff),
    ] {
        let mut b = body.clone();
        b[index] = value;
        bad.push(b);
    }
    for mut forged in bad {
        forged.extend(sk.sign(&forged).to_bytes());
        assert!(short_decode(&forged).is_err());
        assert_ne!(check(&forged, &keys, NOW).word, CheckWord::SameAnswer);
    }
}

#[test]
fn a_real_signature_cannot_set_the_answer() {
    let sk = key();
    let keys = trusted(&sk);
    let run = |r: &Receipt| inspect(&seal(r, &sk), &keys, NOW);
    let mut r = facts();
    assert_eq!(run(&r).check.word, CheckWord::SameAnswer);
    for edit in [
        |r: &mut Receipt| r.old2 = "ff".repeat(12),
        |r: &mut Receipt| r.new = "ff".repeat(12),
        |r: &mut Receipt| r.old = "ff".repeat(12),
        |r: &mut Receipt| r.result = Outcome::Different,
        |r: &mut Receipt| r.reason = ReasonId::ReadFailed,
        |r: &mut Receipt| r.reason = ReasonId::DifferentTwice,
        |r: &mut Receipt| r.control = ControlState::NotCaught,
        |r: &mut Receipt| r.control = ControlState::NotRun,
        |r: &mut Receipt| r.scope = Scope::Code,
        |r: &mut Receipt| r.executed.new = "00".repeat(8),
    ] {
        let mut other = r.clone();
        edit(&mut other);
        let out = run(&other);
        assert_eq!(out.check.word, CheckWord::NotProven);
        assert_eq!(out.message, Some("this receipt does not add up"));
    }
    for edit in [
        |r: &mut Receipt| r.shown.counted = Some(4640.into()),
        |r: &mut Receipt| r.shown.new = Some(4640.into()),
    ] {
        let mut other = r.clone();
        edit(&mut other);
        let out = run(&other);
        assert_eq!(out.check.word, CheckWord::NotProven);
        assert_eq!(
            out.message,
            Some("The counts in this receipt do not support its answer.")
        );
    }
    r.result = Outcome::Different;
    r.reason = ReasonId::DifferentTwice;
    assert_eq!(run(&r).check.word, CheckWord::NotProven);
    r.new = "ff".repeat(12);
    r.control = ControlState::NotRun;
    assert_eq!(run(&r).check.word, CheckWord::DifferentAnswer);
    r.reason = ReasonId::ReadFailed;
    r.result = Outcome::NotProven;
    assert_eq!(run(&r).check.word, CheckWord::NotProven);
    assert_eq!(run(&r).message, None);
}

#[test]
fn unknown_signer_bad_signature_and_rotated_key() {
    let sk = key();
    let mut keys = trusted(&sk);
    let mut r = facts();
    assert_eq!(
        check(&seal(&r, &sk), &keys, NOW).word,
        CheckWord::SameAnswer
    );
    let next = key();
    assert_eq!(
        check(&seal(&r, &next), &keys, NOW).word,
        CheckWord::ChangedAfterSigning
    );
    r.key_name = "next".into();
    let bytes = seal(&r, &next);
    assert_eq!(check(&bytes, &keys, NOW).word, CheckWord::NotSignedByUs);
    keys.insert("next".into(), B64.encode(next.verifying_key().as_bytes()));
    assert_eq!(check(&bytes, &keys, NOW).word, CheckWord::SameAnswer);
}

#[test]
fn nullable_dates_counts_and_elapsed_days_survive_midnight() {
    let sk = key();
    let keys = trusted(&sk);
    let mut r = facts();
    r.call_ends = None;
    r.shown = ReceiptShown {
        old: None,
        new: None,
        counted: None,
    };
    r.cautions.clear();
    r.scope = Scope::Code;
    let bytes = seal(&r, &sk);
    assert_eq!(short_decode(&bytes).unwrap().call_ends, None);
    for age in [DAY - 1000, DAY, DAY + 1000, 365 * DAY] {
        let out = check(&bytes, &keys, NOW + age);
        assert_eq!(out.word, CheckWord::SameAnswer);
        assert_eq!(out.aged_days, Some(age / DAY));
        assert_eq!(out.made_at, Some(NOW));
        assert_eq!(out.shown.as_ref(), Some(&r.shown));
    }
}

#[test]
fn no_silent_truncation_or_alternate_spellings() {
    assert!(build_body(&facts()).is_ok());
    for edit in [
        |r: &mut Receipt| r.app.push('x'),
        |r: &mut Receipt| r.key_name.push('x'),
        |r: &mut Receipt| r.old.push('0'),
        |r: &mut Receipt| r.new = r.new.to_uppercase(),
        |r: &mut Receipt| r.executed.old.clear(),
        |r: &mut Receipt| r.cautions.swap(0, 1),
        |r: &mut Receipt| r.cautions.push(CautionId::CallOnly),
        |r: &mut Receipt| r.made_at = u64::MAX,
        |r: &mut Receipt| r.call_ends = Some("2027-02-29".into()),
        |r: &mut Receipt| r.shown.new = Some(0xff_ffff.into()),
        |r: &mut Receipt| r.shown.new = Some((-1).into()),
    ] {
        let mut r = facts();
        edit(&mut r);
        assert!(build_body(&r).is_err());
    }
    let mut signed = short_decode(&seal(&facts(), &key())).unwrap();
    assert!(!short_encode(&signed).is_empty());
    signed.signature.push('=');
    assert!(short_encode(&signed).is_empty());
}
