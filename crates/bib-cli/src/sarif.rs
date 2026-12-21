//! The calls that Atlassian retires, as a SARIF 2.1.0 file. A pull request or an editor can show that file on the line.
use bib_core::types::{Catalogue, Entry, EntryStatus, ScanReport, SourceFile};
use bib_scan::folder::BUILT;
use serde_json::{Value, json};
use std::{
    fs,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

const USAGE: &str = "Use bib scan <folder> --sarif <file> [--strict].";
/// From here on a call is an error and no longer a warning.
const SOON: i64 = 60;
/// What one scan reads. `bib_scan` has the same limits.
const MOST_FILES: usize = 400;
const MOST_BYTES: usize = 1_048_576;
const MOST_IN_FILE: u64 = 204_800;
const CODE: [&str; 8] = ["js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts"];
/// The finder never names a call in a test, because no customer runs one. So these do not use up the limits.
const TESTS: [&str; 7] = [
    "test",
    "tests",
    "__tests__",
    "__mocks__",
    "fixtures",
    "e2e",
    "cypress",
];

/// Why a file was not read, beside its name.
type Missed = Vec<(String, String)>;

fn reads(name: &str) -> bool {
    matches!(name, "manifest.yml" | "manifest.yaml")
        || name
            .rsplit_once('.')
            .is_some_and(|(_, ext)| CODE.contains(&ext))
}

fn collect(root: &Path) -> Result<(Vec<SourceFile>, Missed), String> {
    let (mut files, mut missed, mut bytes) = (vec![], vec![], 0);
    let mut dirs = vec![root.to_path_buf()];
    while let Some(dir) = dirs.pop() {
        let no = |e: std::io::Error| format!("Could not read {}: {e}", dir.display());
        for item in fs::read_dir(&dir).map_err(no)? {
            let item = item.map_err(no)?;
            let (kind, path) = (item.file_type().map_err(no)?, item.path());
            let name = item.file_name().to_string_lossy().into_owned();
            if kind.is_dir() {
                if !BUILT.contains(&name.as_str())
                    && !TESTS.contains(&name.to_ascii_lowercase().as_str())
                {
                    dirs.push(path);
                }
                continue;
            }
            if !kind.is_file() || !reads(&name) {
                continue;
            }
            let relative = path
                .strip_prefix(root)
                .unwrap_or(&path)
                .to_string_lossy()
                .replace('\\', "/");
            if item.metadata().map_err(no)?.len() > MOST_IN_FILE {
                missed.push((relative, "It is larger than 200 KB.".into()));
                continue;
            }
            match fs::read(&path).map_err(no).map(String::from_utf8)? {
                Err(_) => missed.push((relative, "It is not UTF-8 text.".into())),
                Ok(text) => {
                    bytes += text.len();
                    files.push(SourceFile {
                        path: relative,
                        text,
                    });
                }
            }
        }
    }
    if files.is_empty() && missed.is_empty() {
        return Err(format!(
            "There is no JavaScript or TypeScript in {}.",
            root.display()
        ));
    }
    if files.len() > MOST_FILES || bytes > MOST_BYTES {
        return Err(format!(
            "{} holds {} files of code, {} KB together. One scan reads at most {MOST_FILES} files and 1 MB. Name a smaller folder.",
            root.display(),
            files.len(),
            bytes / 1024
        ));
    }
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok((files, missed))
}

/// Days since 1 January 1970 of a day such as 2027-01-30. None for anything that is not one.
fn day_number(day: &str) -> Option<i64> {
    let parts: Vec<i64> = day
        .split('-')
        .map(str::parse)
        .collect::<Result<_, _>>()
        .ok()?;
    let [year, month, date] = parts[..] else {
        return None;
    };
    if !(1..=12).contains(&month) || !(1..=31).contains(&date) {
        return None;
    }
    // March is the first month here, so that a leap day is the last day of a year.
    let (year, month) = if month > 2 {
        (year, month - 3)
    } else {
        (year - 1, month + 9)
    };
    Some(365 * year + year / 4 - year / 100 + year / 400 + (153 * month + 2) / 5 + date - 719_469)
}

fn today() -> Result<i64, String> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|now| (now.as_secs() / 86_400) as i64)
        .map_err(|_| "Check this computer's clock.".into())
}

/// The day to plan for. Where that day has passed, the last one that Atlassian gave.
fn last_day(entry: &Entry) -> Option<&str> {
    entry
        .plan_for
        .as_deref()
        .or_else(|| entry.dates.iter().map(|d| d.date.as_str()).max())
}

fn level(entry: &Entry, today: i64) -> &'static str {
    match last_day(entry).and_then(day_number) {
        _ if entry.status == EntryStatus::Gone => "error",
        Some(day) if day - today < SOON => "error",
        Some(_) => "warning",
        None => "note",
    }
}

/// The page of Atlassian's that gives the day. The notice, when there is one, because a person can read it.
fn link(entry: &Entry, row: &Value) -> Option<String> {
    let day = last_day(entry);
    let of_day = entry.dates.iter().filter(|d| Some(d.date.as_str()) == day);
    let notice = |url: &&str| url.contains("/changelog/");
    of_day
        .clone()
        .map(|d| d.url.as_str())
        .find(notice)
        .map(String::from)
        .or_else(|| {
            let id = row["notices"].as_array()?.first()?.as_str()?;
            Some(format!("https://developer.atlassian.com/changelog/#{id}"))
        })
        .or_else(|| of_day.map(|d| d.url.clone()).next())
        .or_else(|| Some(row["undated"][0]["url"].as_str()?.into()))
}

fn sentence(entry: &Entry, today: i64) -> String {
    let day = last_day(entry);
    let when = match day.and_then(day_number) {
        _ if entry.status == EntryStatus::Gone => "Atlassian has switched this call off.".into(),
        Some(n) if n <= today => {
            format!("The last day of this call was {}.", day.unwrap_or_default())
        }
        Some(_) => format!("This call stops on {}.", day.unwrap_or_default()),
        None => "Atlassian retires this call and has given no day.".into(),
    };
    let next = entry
        .replacement
        .as_ref()
        .map_or(String::new(), |r| format!(" Use {} {}.", r.method, r.path));
    let lost: Vec<_> = entry
        .lost
        .iter()
        .filter_map(|l| json!(l).as_str().map(String::from))
        .collect();
    let lost = if lost.is_empty() || next.is_empty() {
        String::new()
    } else {
        format!(" Its answer leaves out: {}.", lost.join(", "))
    };
    format!("{when}{next}{lost}")
}

/// A file name as part of a web address.
fn uri(path: &str) -> String {
    let mut out = String::new();
    for byte in path.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' | b'/' => {
                out.push(byte as char);
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

/// The folder as it was typed, so that a name in the file starts where the person stands. Nothing for a folder elsewhere.
fn prefix(root: &str) -> String {
    let path = root.replace('\\', "/");
    let inside = !Path::new(root).is_absolute() && !path.split('/').any(|part| part == "..");
    let parts: Vec<_> = path
        .split('/')
        .filter(|part| !part.is_empty() && *part != ".")
        .collect();
    if inside && !parts.is_empty() {
        parts.join("/") + "/"
    } else {
        String::new()
    }
}

fn details(path: &str, catalogue: &Catalogue) -> String {
    let mut detail = path.to_owned();
    for entry in catalogue
        .entries
        .iter()
        .filter(|e| e.path == path && e.status != EntryStatus::Withdrawn)
    {
        let date = last_day(entry).unwrap_or("date unknown");
        detail.push_str(&format!("  {} {date}", entry.method));
        if let Some(next) = entry.replacements.as_ref().filter(|r| !r.is_empty()) {
            for r in next {
                detail.push_str(&format!("  -> {} {}", r.method, r.path));
            }
        } else if let Some(r) = &entry.replacement {
            detail.push_str(&format!("  -> {} {}", r.method, r.path));
        }
    }
    detail
}

struct Log {
    sarif: Value,
    /// One line for each call, for the person who looks at the run.
    lines: Vec<String>,
    errors: usize,
    retiring: usize,
    untraced: u64,
}

fn write(
    report: &ScanReport,
    missed: &Missed,
    (catalogue, rows): (&Catalogue, &Value),
    prefix: &str,
    today: i64,
) -> Result<Log, String> {
    let place = |file: &str, line: Option<u64>| {
        let mut place = json!({ "artifactLocation": { "uri": uri(&format!("{prefix}{file}")) } });
        if let Some(line) = line {
            place["region"] = json!({ "startLine": line });
        }
        json!([{ "physicalLocation": place }])
    };
    let mut paging = vec![];
    let mut found: Vec<_> = report
        .calls
        .iter()
        .filter(|c| {
            if c.already_moved == Some(true) {
                return false;
            }
            if catalogue
                .entries
                .iter()
                .any(|e| e.id == c.call.entry_id && bib_scan::at_replacement(e, &c.call.path))
            {
                paging.push(*c);
                return false;
            }
            true
        })
        .map(|c| (&c.file, c.line, &c.call.entry_id))
        .chain(
            report
                .report_only
                .iter()
                .map(|c| (&c.file, c.line, &c.entry_id)),
        )
        .collect();
    found.sort();
    let (mut rules, mut results, mut lines) = (vec![], vec![], vec![]);
    let mut ids: Vec<&String> = vec![];
    let mut errors = 0;
    for (file, line, id) in found {
        // Code that uses the new call already is not a call that stops.
        let Some(at) = catalogue.entries.iter().position(|e| e.id == *id) else {
            continue;
        };
        let entry = &catalogue.entries[at];
        let (level, text) = (level(entry, today), sentence(entry, today));
        let index = ids.iter().position(|one| *one == id).unwrap_or_else(|| {
            let mut rule = json!({
                "id": id,
                "shortDescription": { "text": format!("{id} is being retired") },
                "fullDescription": { "text": text },
                "defaultConfiguration": { "level": level },
                "properties": { "lastDay": last_day(entry) },
            });
            if let Some(link) = link(entry, &rows["entries"][at]) {
                rule["help"] = json!({ "text": format!("{text} Atlassian's page: {link}") });
                rule["helpUri"] = json!(link);
            }
            rules.push(rule);
            ids.push(id);
            ids.len() - 1
        });
        errors += usize::from(level == "error");
        lines.push(format!("{prefix}{file}:{line}  {level}  {id}. {text}"));
        results.push(json!({
            "ruleId": id, "ruleIndex": index, "level": level,
            "message": { "text": format!("{id}. {text}") },
            "locations": place(file, Some(line)),
        }));
    }
    let mut notes = vec![];
    let skipped = report.skipped.iter().map(|s| (&s.path, &s.why));
    for (file, why) in missed.iter().map(|(file, why)| (file, why)).chain(skipped) {
        let text = format!("Not checked: {prefix}{file}. {why}");
        notes.push(json!({ "level": "error", "message": { "text": text }, "locations": place(file, None) }));
        lines.push(text);
    }
    let whole = notes.is_empty();
    for one in &report.unreadable {
        notes.push(json!({ "level": "note", "message": { "text": one.why }, "locations": place(&one.file, Some(one.line)) }));
        lines.push(format!("{prefix}{}:{}  {}", one.file, one.line, one.why));
    }
    let retiring = results.len();
    if !paging.is_empty() {
        let index = rules.len();
        let text = "Already moved. Use nextPageToken instead of startAt for paging.";
        rules.push(json!({
            "id": "paging", "shortDescription": { "text": text },
            "defaultConfiguration": { "level": "warning" },
        }));
        for c in paging {
            let message = format!("{}. {text}", c.call.path);
            lines.push(format!("{prefix}{}:{}  warning  {message}", c.file, c.line));
            results.push(json!({
                "ruleId": "paging", "ruleIndex": index, "level": "warning",
                "message": { "text": message }, "locations": place(&c.file, Some(c.line)),
            }));
        }
    }
    let more: u64 = report
        .untraced_more
        .iter()
        .flat_map(|counts| counts.values())
        .sum();
    let addresses = report.untraced.as_deref().unwrap_or_default();
    let untraced = addresses.len() as u64 + more;
    if untraced > 0 {
        let single = "We could not trace this address to a request, so check it by hand.";
        let plural = "We could not trace these addresses to requests, so check them by hand.";
        lines.push(if untraced == 1 { single } else { plural }.into());
        let index = rules.len();
        rules.push(json!({
            "id": "untraced", "shortDescription": { "text": "Address to check by hand" },
            "helpUri": "https://github.com/StephenSook/before-it-breaks/blob/main/docs/use-in-ci.md#untraced-addresses",
            "defaultConfiguration": { "level": "note" },
        }));
        for row in addresses {
            let detail = details(&row.path, catalogue);
            lines.push(format!("{prefix}{}:{}  {detail}", row.file, row.line));
            results.push(json!({
                "ruleId": "untraced", "ruleIndex": index, "level": "note",
                "message": { "text": format!("{detail}. {single}") },
                "locations": place(&row.file, Some(row.line)),
            }));
        }
        if more > 0 {
            lines.push(format!("and {more} more"));
        }
    }
    let sarif = json!({
        "$schema": "https://docs.oasis-open.org/sarif/sarif/v2.1.0/os/schemas/sarif-schema-2.1.0.json",
        "version": "2.1.0",
        "runs": [{
            "tool": { "driver": {
                "name": "Before It Breaks",
                "semanticVersion": bib_core::VERSION,
                "informationUri": "https://github.com/StephenSook/before-it-breaks",
                "rules": rules,
            } },
            "invocations": [{ "executionSuccessful": whole, "toolExecutionNotifications": notes }],
            "results": results,
        }],
    });
    Ok(Log {
        sarif,
        lines,
        errors,
        retiring,
        untraced,
    })
}

/// Strict scans also fail on untraced text. Incomplete scans always take precedence.
pub fn run(args: &[String], strict: bool) -> Result<u8, String> {
    let (root, out) = match args {
        [root, flag, out] | [flag, out, root] if flag == "--sarif" && !root.starts_with("--") => {
            (root, out)
        }
        _ => return Err(USAGE.into()),
    };
    let text = include_str!("../../../packages/catalogue/data/core.json");
    let no = |e: serde_json::Error| format!("Could not read the list of calls: {e}");
    let catalogue: Catalogue = serde_json::from_str(text).map_err(no)?;
    let rows: Value = serde_json::from_str(text).map_err(no)?;
    let (files, missed) = collect(Path::new(root))?;
    let report = bib_scan::scan(&files, &catalogue);
    let log = write(
        &report,
        &missed,
        (&catalogue, &rows),
        &prefix(root),
        today()?,
    )?;
    let text = serde_json::to_string_pretty(&log.sarif).map_err(no)?;
    fs::write(out, text + "\n").map_err(|e| format!("Could not write {out}: {e}"))?;
    for line in &log.lines {
        println!("{line}");
    }
    let unread = missed.len() + report.skipped.len();
    let read = files.len() - report.skipped.len();
    let noun = if read == 1 { "file" } else { "files" };
    println!(
        "Read {read} {noun}. Calls that Atlassian retires: {}. Stopped or stopping within {SOON} days: {}. Untraced addresses: {}.",
        log.retiring, log.errors, log.untraced
    );
    if unread > 0 {
        let noun = if unread == 1 { "file" } else { "files" };
        return Err(format!(
            "{unread} {noun} could not be checked, so this run does not count."
        ));
    }
    Ok(u8::from(log.errors > 0 || (strict && log.untraced > 0)))
}

#[cfg(test)]
mod tests {
    use super::*;

    const DAY: i64 = 20_801; // 14 December 2026

    fn list() -> (Catalogue, Value) {
        let text = include_str!("../../../packages/catalogue/data/core.json");
        (
            serde_json::from_str(text).expect("the list"),
            serde_json::from_str(text).expect("the list"),
        )
    }

    fn entry(plan: Option<&str>) -> Entry {
        let mut entry = list().0.entries.swap_remove(0);
        entry.plan_for = plan.map(String::from);
        entry.dates.clear();
        entry.status = EntryStatus::Unknown;
        entry
    }

    #[test]
    fn counts_days_like_a_calendar() {
        for (day, number) in [
            ("1970-01-01", 0),
            ("1970-03-01", 59),
            ("2000-02-29", 11_016),
            ("2026-12-14", DAY),
            ("2027-01-30", DAY + 47),
            ("2027-03-01", DAY + 77),
        ] {
            assert_eq!(day_number(day), Some(number), "{day}");
        }
        for no in ["", "soon", "2027-13-01", "2027-01", "2027-01-32"] {
            assert_eq!(day_number(no), None, "{no}");
        }
    }

    #[test]
    fn a_call_is_an_error_when_its_day_is_past_or_under_60_days_away() {
        for (plan, wanted) in [
            (Some("2025-05-01"), "error"),
            (Some("2026-12-14"), "error"),
            (Some("2027-02-11"), "error"),   // 59 days
            (Some("2027-02-12"), "warning"), // 60 days
            (Some("2028-01-01"), "warning"),
            (None, "note"),
        ] {
            assert_eq!(level(&entry(plan), DAY), wanted, "{plan:?}");
        }
        // Atlassian switched it off and the list holds no day to plan for.
        let mut gone = entry(None);
        gone.status = EntryStatus::Gone;
        assert_eq!(level(&gone, DAY), "error");
    }

    #[test]
    fn every_call_in_the_list_has_a_link_to_atlassian() {
        let (catalogue, rows) = list();
        assert!(catalogue.entries.len() >= 200);
        let mut notices = 0;
        for (entry, row) in catalogue
            .entries
            .iter()
            .zip(rows["entries"].as_array().expect("rows"))
        {
            let link = link(entry, row).expect(&entry.id);
            assert!(
                link.starts_with("https://developer.atlassian.com/"),
                "{link}"
            );
            notices += usize::from(link.contains("/changelog/#CHANGE-"));
        }
        assert!(notices > 150, "{notices}");
    }

    #[test]
    fn writes_names_as_they_are_seen_from_where_the_person_stands() {
        for (root, wanted) in [
            (".", ""),
            ("./", ""),
            ("app", "app/"),
            ("./app/src/", "app/src/"),
            ("../other", ""),
            (r"app\src", "app/src/"),
        ] {
            assert_eq!(prefix(root), wanted, "{root}");
        }
        assert_eq!(uri("src/new #1 \u{e9}.ts"), "src/new%20%231%20%C3%A9.ts");
    }
}
