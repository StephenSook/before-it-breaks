//! The wire tags remain part of the answer, including inside lists and objects.
use crate::types::{FirstDifference, NotComparable};
use serde_json::Value;

fn invalid() -> NotComparable {
    NotComparable {
        why: "The answer has a missing or unsupported value tag.".into(),
    }
}

fn number(text: &str) -> bool {
    if text == "NaN" || text == "-0" {
        return true;
    }
    // Check the JSON number grammar as well as the range after conversion to a JS number.
    text.trim() == text
        && serde_json::from_str::<serde_json::Number>(text).is_ok()
        && text
            .parse::<f64>()
            .is_ok_and(|n| n.abs() <= 9_007_199_254_740_991.0)
}

fn normalize(value: &mut Value) -> Result<(), NotComparable> {
    let parts = value.as_array_mut().ok_or_else(invalid)?;
    match parts.as_mut_slice() {
        [Value::String(tag)] if matches!(tag.as_str(), "z" | "u") => Ok(()),
        [Value::String(tag), Value::Bool(_)] if tag == "b" => Ok(()),
        [Value::String(tag), Value::String(s)] => match tag.as_str() {
            "s" | "d" => Ok(()),
            "n" if number(s) => Ok(()),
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
                    why: "An object has the same name twice.".into(),
                });
            }
            Ok(())
        }
        _ => Err(invalid()),
    }
}

pub(crate) fn parse(tagged: &str) -> Result<Value, NotComparable> {
    // Keep serde_json's recursion limit. It bounds all later walks, including drop.
    let mut value = serde_json::from_str(tagged).map_err(|_| NotComparable {
        why: "The answer is too deeply nested or is not valid JSON.".into(),
    })?;
    normalize(&mut value)?;
    Ok(value)
}

/// Return compact tagged JSON with only the order of object fields changed.
pub fn canonical(tagged: &str) -> Result<String, NotComparable> {
    Ok(parse(tagged)?.to_string())
}

fn property(path: &str, name: &str) -> String {
    let simple = !name.is_empty()
        && name.bytes().enumerate().all(|(i, b)| {
            b.is_ascii_alphabetic() || b == b'_' || b == b'$' || (i > 0 && b.is_ascii_digit())
        });
    if !simple {
        format!("{path}[{}]", Value::String(name.to_owned()))
    } else if path.is_empty() {
        name.to_owned()
    } else {
        format!("{path}.{name}")
    }
}

fn change(path: &str, a: Option<&Value>, b: Option<&Value>) -> FirstDifference {
    // A key that does not exist differs even from a key explicitly set to undefined.
    let show = |v: Option<&Value>| v.map_or_else(|| "absent".into(), ToString::to_string);
    FirstDifference {
        path: if path.is_empty() { "$" } else { path }.into(),
        old: show(a),
        new: show(b),
    }
}

fn difference(a: &Value, b: &Value, path: &str) -> Option<FirstDifference> {
    let tag = a[0].as_str()?;
    if a[0] != b[0] || !matches!(tag, "a" | "o") {
        return (a != b).then(|| change(path, Some(a), Some(b)));
    }
    let (left, right) = (a[1].as_array()?, b[1].as_array()?);
    for i in 0..left.len().max(right.len()) {
        let (x, y) = (left.get(i), right.get(i));
        let diff = if tag == "a" {
            let next = format!("{path}[{i}]");
            match (x, y) {
                (Some(x), Some(y)) => difference(x, y, &next),
                _ => Some(change(&next, x, y)),
            }
        } else {
            // The first unmatched name in sorted order is a deletion or insertion.
            let old = x.and_then(|pair| pair[0].as_str());
            let new = y.and_then(|pair| pair[0].as_str());
            let key = old.into_iter().chain(new).min()?;
            let next = property(path, key);
            let old_value = x.filter(|_| old == Some(key)).map(|p| &p[1]);
            let new_value = y.filter(|_| new == Some(key)).map(|p| &p[1]);
            match (old_value, new_value) {
                (Some(x), Some(y)) => difference(x, y, &next),
                _ => Some(change(&next, old_value, new_value)),
            }
        };
        if diff.is_some() {
            return diff;
        }
    }
    None
}

/// Invalid answers have no comparable path. Call canonical before deciding equality.
pub fn first_difference(a: &str, b: &str) -> Option<FirstDifference> {
    difference(&parse(a).ok()?, &parse(b).ok()?, "")
}
