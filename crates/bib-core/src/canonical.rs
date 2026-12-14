//! The wire tags remain part of the answer, including inside lists and objects.
use crate::types::{FirstDifference, NotComparable};
use serde_json::Value;
use std::collections::HashMap;

/// Each reason ends the sentence "We cannot compare this answer, because it holds ...".
fn invalid() -> NotComparable {
    NotComparable {
        why: "a kind of value we do not know".into(),
    }
}

fn number(text: &str) -> bool {
    if text == "NaN" || text == "-0" {
        return true;
    }
    let Ok(n) = text.parse::<f64>() else {
        return false;
    };
    if !n.is_finite() || n.abs() > 9_007_199_254_740_991.0 {
        return false;
    }
    if n.fract() == 0.0 {
        return (n as i64).to_string() == text;
    }
    // Both writers use shortest round-trip digits. JavaScript switches to
    // scientific notation below 1e-6, one place later than serde_json.
    let shortest = Value::from(n.abs()).to_string();
    let digits = if let Some(mantissa) = shortest.strip_suffix("e-6") {
        format!("0.00000{}", mantissa.replace('.', ""))
    } else {
        shortest
    };
    text.strip_prefix('-').unwrap_or(text) == digits
}

// Date.toISOString() uses UTC, milliseconds and either four year digits
// or a sign and six digits. Reject normalized dates such as February 30.
fn date(text: &str) -> bool {
    if !text.is_ascii() || !matches!(text.len(), 24 | 27) {
        return false;
    }
    const PATTERN: &[u8] = b"-00-00T00:00:00.000Z";
    let (year, tail) = text.split_at(text.len() - PATTERN.len());
    let year_digits = if year.len() == 7 {
        let Some(digits) = year.strip_prefix(['+', '-']) else {
            return false;
        };
        digits
    } else {
        year
    };
    if !year_digits.bytes().all(|b| b.is_ascii_digit())
        || !tail
            .bytes()
            .zip(PATTERN)
            .all(|(b, &expected)| b == expected || (expected == b'0' && b.is_ascii_digit()))
    {
        return false;
    }
    let Ok(y) = year.parse::<i32>() else {
        return false;
    };
    if (year.len() == 7 && (0..=9999).contains(&y))
        || (y, tail) < (-271821, "-04-20T00:00:00.000Z")
        || (y, tail) > (275760, "-09-13T00:00:00.000Z")
    {
        return false;
    }
    let leap = y % 4 == 0 && (y % 100 != 0 || y % 400 == 0);
    let last_day = match &tail[1..3] {
        "02" if leap => "29",
        "02" => "28",
        "04" | "06" | "09" | "11" => "30",
        "01" | "03" | "05" | "07" | "08" | "10" | "12" => "31",
        _ => return false,
    };
    let day = &tail[4..6];
    day != "00"
        && day <= last_day
        && &tail[7..9] <= "23"
        && &tail[10..12] <= "59"
        && &tail[13..15] <= "59"
}

fn normalize(value: &mut Value) -> Result<(), NotComparable> {
    let parts = value.as_array_mut().ok_or_else(invalid)?;
    match parts.as_mut_slice() {
        [Value::String(tag)] if matches!(tag.as_str(), "z" | "u") => Ok(()),
        [Value::String(tag), Value::Bool(_)] if tag == "b" => Ok(()),
        [Value::String(tag), Value::String(s)] => match tag.as_str() {
            "s" => Ok(()),
            "d" if date(s) => Ok(()),
            "n" if number(s) => Ok(()),
            // The box says what it could not write down, for example "a Map". The maker's code can choose that name.
            "x" if !s.is_empty() => Err(NotComparable {
                why: s.chars().take(60).collect(),
            }),
            _ => Err(invalid()),
        },
        [Value::String(tag), Value::Array(items)] if tag == "a" => {
            items.iter_mut().try_for_each(normalize)
        }
        [Value::String(tag), Value::Array(fields)] if tag == "o" => {
            for field in fields.iter_mut() {
                let [Value::String(_), child] =
                    field.as_array_mut().ok_or_else(invalid)?.as_mut_slice()
                else {
                    return Err(invalid());
                };
                normalize(child)?;
            }
            // Rust str ordering is bytewise. Check for duplicates after decoding escapes.
            fields.sort_unstable_by(|a, b| a[0].as_str().cmp(&b[0].as_str()));
            if fields.windows(2).any(|pair| pair[0][0] == pair[1][0]) {
                return Err(NotComparable {
                    why: "one name twice".into(),
                });
            }
            Ok(())
        }
        _ => Err(invalid()),
    }
}

fn parse(tagged: &str) -> Result<Value, NotComparable> {
    // Keep serde_json's recursion limit. It bounds all later walks, including drop.
    let mut value = serde_json::from_str(tagged).map_err(|_| NotComparable {
        why: "something too deep or too broken to read".into(),
    })?;
    normalize(&mut value)?;
    Ok(value)
}

/// Return compact tagged JSON with only the order of object fields changed.
pub fn canonical(tagged: &str) -> Result<String, NotComparable> {
    Ok(parse(tagged)?.to_string())
}

enum Step<'a> {
    Index(usize),
    Key(&'a str),
}

fn property(path: &mut String, name: &str) {
    let simple = !name.is_empty()
        && name.bytes().enumerate().all(|(i, b)| {
            b.is_ascii_alphabetic() || b == b'_' || b == b'$' || (i > 0 && b.is_ascii_digit())
        });
    if simple {
        if !path.is_empty() {
            path.push('.');
        }
        path.push_str(name);
    } else {
        path.push_str(&format!("[{}]", Value::String(name.to_owned())));
    }
}

fn change(steps: &[Step<'_>], a: Option<&Value>, b: Option<&Value>) -> FirstDifference {
    let mut path = String::new();
    if steps.is_empty() {
        path.push_str("the whole answer");
    }
    for step in steps {
        match step {
            Step::Index(i) => path.push_str(&format!("[{i}]")),
            Step::Key(name) => property(&mut path, name),
        }
    }
    FirstDifference {
        path,
        old: shown(a),
        new: shown(b),
    }
}

/// What a person reads. A text keeps its quotes, so `"5"` never looks like the number 5.
/// A key that does not exist differs even from a key explicitly set to undefined.
fn shown(value: Option<&Value>) -> String {
    let Some(value) = value else {
        return "not there".into();
    };
    let size = value[1].as_array().map_or(0, Vec::len);
    match value[0].as_str() {
        Some("u") => "undefined".into(),
        Some("z") => "null".into(),
        Some("a") => format!("a list of {size}"),
        Some("o") if size == 1 => "an object with 1 name".into(),
        Some("o") => format!("an object with {size} names"),
        Some("s") => value[1].to_string(),
        _ => value[1]
            .as_str()
            .map_or_else(|| value[1].to_string(), str::to_owned),
    }
}

// Borrow the names while walking. Only a mismatch needs a printable path.
fn difference<'a>(
    a: &'a Value,
    b: &'a Value,
    steps: &mut Vec<Step<'a>>,
) -> Option<FirstDifference> {
    let tag = a[0].as_str()?;
    if a[0] != b[0] || !matches!(tag, "a" | "o") {
        return (a != b).then(|| change(steps, Some(a), Some(b)));
    }
    let (left, right) = (a[1].as_array()?, b[1].as_array()?);
    if tag == "a" {
        return (0..left.len().max(right.len()))
            .find_map(|i| step_into(Step::Index(i), left.get(i), right.get(i), steps));
    }
    // What the old answer had comes first, because a lost name is what breaks the maker's code.
    let names = |pairs: &'a [Value]| -> HashMap<&'a str, &'a Value> {
        pairs
            .iter()
            .filter_map(|pair| Some((pair[0].as_str()?, &pair[1])))
            .collect()
    };
    let (before, after) = (names(left), names(right));
    let added = right.iter().filter(|pair| {
        pair[0]
            .as_str()
            .is_some_and(|key| !before.contains_key(key))
    });
    left.iter().chain(added).find_map(|pair| {
        let key = pair[0].as_str()?;
        let (x, y) = (before.get(key).copied(), after.get(key).copied());
        step_into(Step::Key(key), x, y, steps)
    })
}

fn step_into<'a>(
    step: Step<'a>,
    a: Option<&'a Value>,
    b: Option<&'a Value>,
    steps: &mut Vec<Step<'a>>,
) -> Option<FirstDifference> {
    steps.push(step);
    let found = match (a, b) {
        (Some(a), Some(b)) => difference(a, b, steps),
        _ => Some(change(steps, a, b)),
    };
    steps.pop();
    found
}

/// Invalid answers have no comparable path. Call canonical before deciding equality.
pub fn first_difference(a: &str, b: &str) -> Option<FirstDifference> {
    difference(&parse(a).ok()?, &parse(b).ok()?, &mut Vec::new())
}
