//! A short receipt checks the app's signed account of one comparison.
//! It does not contain the original reads. Only the app has a signing key.
//! All times are Unix milliseconds. Binary integers are big endian.

use crate::types::{
    CautionId, Check, CheckWord, ControlState, PullRequest, ReasonId, Receipt, ReceiptExecuted,
    ReceiptShown, ReceiptV, Result as Outcome, Scope,
};
use crate::verdict::{count_disagrees, outcome};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use ed25519_dalek::{Signature, VerifyingKey};
use serde::{Deserialize, Serialize};
use serde_json::Number;
use std::collections::BTreeMap;

/// Key name to unpadded base64url of the 32 public bytes.
pub type Keys = BTreeMap<String, String>;
const GITHUB: &str = "https://github.com/";
const PULL_FLAG: u8 = 1 << 5;
const MAX_PATH: usize = 179;
const COMMIT: usize = 20;
// Keep every original V1 byte. Only a pull request adds the path length, path and head commit.
pub const MAX_BYTES: usize = 400 + 1 + MAX_PATH + COMMIT;
const SIGNATURE: usize = 64;
const NULL_COUNT: u32 = 0xff_ffff;
const BROKEN: &str = "This receipt is broken or cut short.";
const CONFLICT: &str = "this receipt does not add up";
const COUNTS: &str = "The counts in this receipt do not support its answer.";
const DAY: u64 = 86_400_000;

// V1 tags are positions in these lists, independent of Rust's enum ordering.
const SCOPES: &[Scope] = &[Scope::Code, Scope::Call];
const CONTROLS: &[ControlState] = &[
    ControlState::Caught,
    ControlState::NotCaught,
    ControlState::NotRun,
];
const RESULTS: &[Outcome] = &[Outcome::Same, Outcome::Different, Outcome::NotProven];
const REASONS: &[ReasonId] = &[
    ReasonId::NotPinned,
    ReasonId::ReadMissing,
    ReasonId::ReadFailed,
    ReasonId::TriedToChangeJira,
    ReasonId::ReadsSavedSettings,
    ReasonId::OldCallGone,
    ReasonId::WrongQuestion,
    ReasonId::NotComparable,
    ReasonId::DataMoved,
    ReasonId::OurCountFailed,
    ReasonId::OurCountDisagrees,
    ReasonId::NeedNotTested,
    ReasonId::ControlNotCaught,
    ReasonId::Same,
    ReasonId::DifferentTwice,
    ReasonId::DifferenceNotRepeated,
];
const CAUTIONS: &[CautionId] = &[
    CautionId::AskedAsYouNotAsTheApp,
    CautionId::CountIsApproximate,
    CautionId::CallOnly,
];

fn tag<T: PartialEq>(list: &[T], value: T) -> Result<u8, &'static str> {
    list.iter()
        .position(|v| *v == value)
        .map(|i| i as u8)
        .ok_or(BROKEN)
}

fn cautions(bits: u8) -> Vec<CautionId> {
    CAUTIONS
        .iter()
        .enumerate()
        .filter_map(|(i, &v)| (bits & (1 << i) != 0).then_some(v))
        .collect()
}

fn hash(out: &mut Vec<u8>, text: &str, size: usize) -> Result<(), &'static str> {
    if text.len() != size * 2
        || !text
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    {
        return Err("Check the length and lowercase hex of each hash.");
    }
    for i in (0..text.len()).step_by(2) {
        out.push(u8::from_str_radix(&text[i..i + 2], 16).map_err(|_| BROKEN)?);
    }
    Ok(())
}

// Seven bits for the year from 2000, four for the month and five for the day.
// Zero means that there is no published date.
fn date(text: Option<&str>) -> Result<u16, &'static str> {
    let Some(text) = text else { return Ok(0) };
    let error = "Use a date from 2000 to 2127 in YYYY-MM-DD form.";
    let [a, b, c, d, b'-', e, f, b'-', g, h] = *text.as_bytes() else {
        return Err(error);
    };
    let digits = [a, b, c, d, e, f, g, h];
    if !digits.iter().all(u8::is_ascii_digit) {
        return Err(error);
    }
    let pair = |x: u8, y: u8| u16::from((x - b'0') * 10 + y - b'0');
    let year = 100 * pair(a, b) + pair(c, d);
    let month = pair(e, f);
    let day = pair(g, h);
    let last = match month {
        2 if year.is_multiple_of(4) && year != 2100 => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        1..=12 => 31,
        _ => return Err(error),
    };
    if !(2000..=2127).contains(&year) || !(1..=last).contains(&day) {
        return Err(error);
    }
    Ok(((year - 2000) << 9) | (month << 5) | day)
}

fn pull_path(url: &str) -> Option<&str> {
    let path = url.strip_prefix(GITHUB)?;
    if path.len() > MAX_PATH {
        return None;
    }
    let mut parts = path.split('/');
    for part in [parts.next()?, parts.next()?] {
        if matches!(part, "" | "." | "..")
            || !part
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_' | b'.'))
        {
            return None;
        }
    }
    if parts.next()? != "pull" {
        return None;
    }
    let number = parts.next()?;
    (!number.is_empty()
        && !number.starts_with('0')
        && number.bytes().all(|c| c.is_ascii_digit())
        && parts.next().is_none())
    .then_some(path)
}

/// The exact bytes to sign. The signature field is not part of this input.
pub fn build_body(r: &Receipt) -> Result<Vec<u8>, &'static str> {
    if !(1..=6).contains(&r.key_name.len())
        || !r
            .key_name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
    {
        return Err("Use 1 to 6 letters, digits, underscores or hyphens for the key name.");
    }
    if r.app.chars().count() > 24 || r.app.chars().any(char::is_control) {
        return Err("Use at most 24 characters on one line for the app name.");
    }
    let mut out = Vec::with_capacity(MAX_BYTES);
    out.extend([u8::from(r.v), r.key_name.len() as u8]);
    out.extend(r.key_name.as_bytes());
    let pull = if r.pull_request.is_some() {
        PULL_FLAG
    } else {
        0
    };
    out.push(
        tag(SCOPES, r.scope)?
            | tag(CONTROLS, r.control)? << 1
            | tag(RESULTS, r.result)? << 3
            | pull,
    );
    let mut bits = 0;
    for &c in &r.cautions {
        bits |= 1 << tag(CAUTIONS, c)?;
    }
    if cautions(bits) != r.cautions {
        return Err("Use the cautions in order, once each.");
    }
    out.push(tag(REASONS, r.reason)? | bits << 5);
    out.push(r.app.len() as u8);
    out.extend(r.app.as_bytes());
    for h in [
        &r.source_sha256,
        &r.patch_sha256,
        &r.inputs_sha256,
        &r.site_hash,
        &r.account_hash,
    ] {
        hash(&mut out, h, 32)?;
    }
    for h in [&r.old, &r.new, &r.old2] {
        hash(&mut out, h, 12)?;
    }
    for n in [&r.shown.old, &r.shown.new, &r.shown.counted] {
        let count = match n {
            None => NULL_COUNT,
            Some(n) => n
                .as_u64()
                .filter(|&v| v < u64::from(NULL_COUNT))
                .ok_or("Use a whole count from 0 to 16777214.")? as u32,
        };
        out.extend(&count.to_be_bytes()[1..]);
    }
    for h in [&r.executed.old, &r.executed.new] {
        hash(&mut out, h, 8)?;
    }
    if r.made_at >= 1 << 48 {
        return Err("The receipt time is out of range.");
    }
    out.extend(&r.made_at.to_be_bytes()[2..]);
    out.extend(date(r.call_ends.as_deref())?.to_be_bytes());
    if let Some(source) = &r.pull_request {
        if r.scope != Scope::Code {
            return Err("A pull request needs a check of the code.");
        }
        let path = pull_path(&source.url).ok_or("Check the GitHub pull request address.")?;
        out.push(path.len() as u8);
        out.extend(path.as_bytes());
        hash(&mut out, &source.head_sha, COMMIT)?;
    }
    Ok(out)
}

/// A text bridge for hosts. Decode as base64url before signing the bytes.
pub fn sign_text(r: &Receipt) -> Result<String, &'static str> {
    build_body(r).map(|bytes| B64.encode(bytes))
}

/// Ask the host to sign without putting its private key in a receipt.
pub fn sign(
    r: &Receipt,
    signer: impl FnOnce(&[u8]) -> [u8; SIGNATURE],
) -> Result<Receipt, &'static str> {
    let mut signed = r.clone();
    signed.signature = B64.encode(signer(&build_body(r)?));
    Ok(signed)
}

/// Invalid input has no encoding. An empty slice is never a valid receipt.
pub fn short_encode(r: &Receipt) -> Vec<u8> {
    let Ok(mut body) = build_body(r) else {
        return Vec::new();
    };
    if r.signature.len() != 86 {
        return Vec::new();
    }
    let Ok(signature) = B64.decode(&r.signature) else {
        return Vec::new();
    };
    body.extend(signature);
    body
}

struct Reader<'a>(&'a [u8]);

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Option<&'a [u8]> {
        let (head, tail) = self.0.split_at_checked(n)?;
        self.0 = tail;
        Some(head)
    }
    fn byte(&mut self) -> Option<u8> {
        Some(self.take(1)?[0])
    }
    fn text(&mut self) -> Option<&'a str> {
        let len = self.byte()?;
        std::str::from_utf8(self.take(len.into())?).ok()
    }
    fn hex(&mut self, n: usize) -> Option<String> {
        use std::fmt::Write;
        let mut text = String::with_capacity(2 * n);
        for byte in self.take(n)? {
            write!(text, "{byte:02x}").ok()?;
        }
        Some(text)
    }
    fn integer(&mut self, n: usize) -> Option<u64> {
        Some(
            self.take(n)?
                .iter()
                .fold(0, |v, &b| (v << 8) | u64::from(b)),
        )
    }
    fn count(&mut self) -> Option<Option<Number>> {
        let n = self.integer(3)?;
        Some((n != u64::from(NULL_COUNT)).then(|| n.into()))
    }
}

fn parse(bytes: &[u8]) -> Option<Receipt> {
    let mut input = Reader(bytes);
    let v = ReceiptV::try_from(input.byte()?).ok()?;
    let key_name = input.text()?.to_owned();
    let flags = input.byte()? as usize;
    let reason = input.byte()?;
    let mut r = Receipt {
        v,
        key_name,
        scope: SCOPES[flags & 1],
        control: *CONTROLS.get((flags >> 1) & 3)?,
        result: *RESULTS.get((flags & !usize::from(PULL_FLAG)) >> 3)?,
        reason: *REASONS.get((reason & 31) as usize)?,
        cautions: cautions(reason >> 5),
        app: input.text()?.to_owned(),
        source_sha256: input.hex(32)?,
        patch_sha256: input.hex(32)?,
        inputs_sha256: input.hex(32)?,
        site_hash: input.hex(32)?,
        account_hash: input.hex(32)?,
        old: input.hex(12)?,
        new: input.hex(12)?,
        old2: input.hex(12)?,
        shown: ReceiptShown {
            old: input.count()?,
            new: input.count()?,
            counted: input.count()?,
        },
        executed: ReceiptExecuted {
            old: input.hex(8)?,
            new: input.hex(8)?,
        },
        made_at: input.integer(6)?,
        call_ends: None,
        pull_request: None,
        signature: String::new(),
    };
    let day = input.integer(2)?;
    if day != 0 {
        r.call_ends = Some(format!(
            "{}-{:02}-{:02}",
            2000 + (day >> 9),
            (day >> 5) & 15,
            day & 31
        ));
    }
    if flags & usize::from(PULL_FLAG) != 0 {
        r.pull_request = Some(PullRequest {
            url: format!("{GITHUB}{}", input.text()?),
            head_sha: input.hex(COMMIT)?,
        });
    }
    r.signature = B64.encode(input.take(SIGNATURE)?);
    input.0.is_empty().then_some(r)
}

/// Structural check only. Never display a result before checking the signature.
pub fn short_decode(bytes: &[u8]) -> Result<Receipt, &'static str> {
    if bytes.len() > MAX_BYTES {
        return Err(BROKEN);
    }
    let r = parse(bytes).ok_or(BROKEN)?;
    if short_encode(&r) != bytes {
        return Err(BROKEN);
    }
    Ok(r)
}

#[derive(Debug, Serialize)]
pub struct Report {
    #[serde(flatten)]
    pub check: Check,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<&'static str>,
}

fn refuse(word: CheckWord, message: Option<&'static str>) -> Report {
    Report {
        check: Check {
            word,
            pull_request: None,
            made_at: None,
            aged_days: None,
            shown: None,
            scope: None,
            cautions: Vec::new(),
        },
        message,
    }
}

// Only the original answer, its first repeat and the repair fit here.
// The app attests to the rest of the reads through its reason.
fn decide(r: &Receipt) -> Result<CheckWord, &'static str> {
    let expected = outcome(r.reason);
    if (r.scope == Scope::Call) != r.cautions.contains(&CautionId::CallOnly) || r.result != expected
    {
        return Err(CONFLICT);
    }
    // These reasons come after the count check and require identical answers.
    // A different answer can still have the same total, for example after a reorder.
    let agrees = matches!(
        r.reason,
        ReasonId::Same | ReasonId::ControlNotCaught | ReasonId::NeedNotTested
    );
    if agrees && r.shown.old != r.shown.new {
        return Err(COUNTS);
    }
    if (agrees || expected == Outcome::Different)
        && count_disagrees(
            r.shown.old.as_ref().and_then(Number::as_u64),
            r.shown.counted.as_ref().and_then(Number::as_u64),
        )
    {
        return Err(COUNTS);
    }
    if agrees && (r.old != r.new || r.old != r.old2) {
        return Err(CONFLICT);
    }
    match r.reason {
        ReasonId::Same if r.control != ControlState::Caught => return Err(CONFLICT),
        ReasonId::DifferentTwice if r.old == r.new => return Err(CONFLICT),
        ReasonId::ControlNotCaught if r.control == ControlState::Caught => return Err(CONFLICT),
        _ => (),
    }
    if expected != Outcome::NotProven {
        let hashes = [
            &r.source_sha256,
            &r.patch_sha256,
            &r.inputs_sha256,
            &r.site_hash,
            &r.account_hash,
            &r.old,
            &r.new,
            &r.executed.old,
            &r.executed.new,
        ];
        if r.old != r.old2 || hashes.iter().any(|h| h.bytes().all(|b| b == b'0')) {
            return Err(CONFLICT);
        }
    }
    Ok(match expected {
        Outcome::Same => CheckWord::SameAnswer,
        Outcome::Different => CheckWord::DifferentAnswer,
        Outcome::NotProven => CheckWord::NotProven,
    })
}

// Read only the framing before verification. Even a changed version or a
// damaged UTF-8 name is a signature failure when the full message is present.
fn signer_name(bytes: &[u8]) -> Option<&str> {
    if bytes.len() > MAX_BYTES {
        return None;
    }
    let mut input = Reader(bytes);
    input.byte()?;
    let key = input.text()?;
    input.take(2)?;
    let app_len = input.byte()?;
    input.take(app_len.into())?;
    // Five hashes, three answers, three counts, two code hashes and two dates.
    input.take(5 * 32 + 3 * 12 + 3 * 3 + 2 * 8 + 6 + 2)?;
    if input.0.len() > SIGNATURE {
        let path_len = input.byte()?;
        input.take(usize::from(path_len) + COMMIT)?;
    }
    (input.0.len() == SIGNATURE).then_some(key)
}

pub fn inspect(bytes: &[u8], keys: &Keys, now: u64) -> Report {
    let broken = || refuse(CheckWord::NotProven, Some(BROKEN));
    let Some(name) = signer_name(bytes) else {
        return broken();
    };
    let Some(key) = keys
        .get(name)
        .and_then(|k| B64.decode(k).ok())
        .and_then(|b| VerifyingKey::try_from(b.as_slice()).ok())
        .filter(|k| !k.is_weak())
    else {
        return refuse(CheckWord::NotSignedByUs, None);
    };
    let (body, sig) = bytes.split_at(bytes.len() - SIGNATURE);
    let Ok(signature) = Signature::from_slice(sig) else {
        return broken();
    };
    if key.verify_strict(body, &signature).is_err() {
        return refuse(CheckWord::ChangedAfterSigning, None);
    }
    let Ok(r) = short_decode(bytes) else {
        return broken();
    };
    let word = match decide(&r) {
        Ok(word) => word,
        Err(message) => return refuse(CheckWord::NotProven, Some(message)),
    };
    Report {
        check: Check {
            word,
            pull_request: r.pull_request,
            made_at: Some(r.made_at),
            aged_days: Some(now.saturating_sub(r.made_at) / DAY),
            shown: Some(r.shown),
            scope: Some(r.scope),
            cautions: r.cautions,
        },
        message: None,
    }
}

pub fn check(bytes: &[u8], keys: &Keys, now: u64) -> Check {
    inspect(bytes, keys, now).check
}

/// The fragment contains only the unpadded base64url of the short bytes.
pub fn fragment(r: &Receipt) -> Result<String, &'static str> {
    let bytes = short_encode(r);
    if bytes.is_empty() {
        return Err(BROKEN);
    }
    Ok(B64.encode(bytes))
}

pub fn from_fragment(text: &str) -> Result<Vec<u8>, &'static str> {
    if text.is_empty() || text.len() > (MAX_BYTES * 8).div_ceil(6) {
        return Err(BROKEN);
    }
    B64.decode(text).map_err(|_| BROKEN)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    receipt: String,
    keys: Keys,
    now: u64,
    #[serde(default, rename = "changeNumber")]
    change_number: bool,
}

// Edit a copy in memory, preserving the original signature. The real checker
// then evaluates the changed bytes just as it would a second scan.
fn changed_copy(bytes: &[u8]) -> Result<Vec<u8>, &'static str> {
    let mut r = short_decode(bytes)?;
    let count = r
        .shown
        .new
        .as_mut()
        .or(r.shown.old.as_mut())
        .or(r.shown.counted.as_mut())
        .ok_or(BROKEN)?;
    let n = count.as_u64().ok_or(BROKEN)?;
    *count = if n == 0 { 1 } else { n - 1 }.into();
    Ok(short_encode(&r))
}

/// Shared JSON interface for the app engine and the smaller web module.
pub fn check_json(input: &str) -> Result<String, &'static str> {
    let request: Request = serde_json::from_str(input).map_err(|_| BROKEN)?;
    let mut bytes = from_fragment(&request.receipt).unwrap_or_default();
    if request.change_number {
        bytes = changed_copy(&bytes).unwrap_or_default();
    }
    serde_json::to_string(&inspect(&bytes, &request.keys, request.now)).map_err(|_| BROKEN)
}
