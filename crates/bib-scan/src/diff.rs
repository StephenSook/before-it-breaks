use crate::SourceFile;
use std::fmt::Write;

// Follow the shortest edit path for at most 40 insertions and deletions.
// A diagonal is old-line minus new-line. Each frontier stores the furthest
// old-line reached on that diagonal after exactly d changes.
const LIMIT: i32 = 40;
fn changes(a: &[&str], b: &[&str], budget: i32) -> Option<Vec<(usize, usize, char)>> {
    let mut trace = Vec::new();
    let mut v = [0; 83];
    let slot = |k: i32| (k + LIMIT + 1) as usize;
    for d in 0..=budget {
        trace.push(v);
        for k in (-d..=d).step_by(2) {
            let i = slot(k);
            let mut x = if k == -d || (k != d && v[i - 1] < v[i + 1]) {
                v[i + 1]
            } else {
                v[i - 1] + 1
            };
            let mut y = x - k;
            while (x as usize) < a.len() && (y as usize) < b.len() && a[x as usize] == b[y as usize]
            {
                x += 1;
                y += 1;
            }
            v[i] = x;
            if x as usize == a.len() && y as usize == b.len() {
                let mut edits = vec![];
                for step in (1..=d).rev() {
                    let k = x - y;
                    let i = slot(k);
                    let prev = trace[step as usize];
                    let insert = k == -step || (k != step && prev[i - 1] < prev[i + 1]);
                    let old_k = if insert { k + 1 } else { k - 1 };
                    x = prev[slot(old_k)];
                    y = x - old_k;
                    edits.push((x as usize, y as usize, if insert { '+' } else { '-' }));
                }
                edits.reverse();
                return Some(edits);
            }
        }
    }
    None
}

fn line(out: &mut String, prefix: char, s: &str) {
    out.push(prefix);
    out.push_str(s);
    if !s.ends_with('\n') {
        out.push_str("\n\\ No newline at end of file\n");
    }
}

pub(super) fn unified(old: &[SourceFile], new: &[SourceFile]) -> Option<String> {
    let mut out = String::new();
    let mut budget = LIMIT;
    for (before, after) in old.iter().zip(new) {
        if before == after {
            continue;
        }
        let path = &before.path;
        if path.contains(['\r', '\n', '\t', '\\', '"', '\0', ':'])
            || path
                .split('/')
                .any(|s| matches!(s, "" | "." | "..") || s.eq_ignore_ascii_case(".git"))
        {
            return None;
        }
        let a: Vec<_> = before.text.split_inclusive('\n').collect();
        let b: Vec<_> = after.text.split_inclusive('\n').collect();
        let edits = changes(&a, &b, budget)?;
        budget -= edits.len() as i32;
        writeln!(
            out,
            "diff --git a/{path} b/{path}\n--- a/{path}\n+++ b/{path}"
        )
        .ok()?;
        let mut at = 0;
        while at < edits.len() {
            let (x, y, _) = edits[at];
            let context = x.min(y).min(3);
            let (start, base) = (x - context, y - context);
            let (mut left, mut right) = (start, base);
            let mut body = String::new();
            for &(i, j, op) in &edits[at..] {
                if i > left + 6 {
                    break;
                }
                for s in &a[left..i] {
                    line(&mut body, ' ', s);
                }
                if op == '+' {
                    line(&mut body, '+', b[j]);
                    left = i;
                    right = j + 1;
                } else {
                    line(&mut body, '-', a[i]);
                    left = i + 1;
                    right = j;
                }
                at += 1;
            }
            let tail = (a.len() - left).min(3);
            for s in &a[left..left + tail] {
                line(&mut body, ' ', s);
            }
            let (del, add) = (left + tail - start, right + tail - base);
            writeln!(
                out,
                "@@ -{},{del} +{},{add} @@",
                start + usize::from(del > 0),
                base + usize::from(add > 0)
            )
            .ok()?;
            out.push_str(&body);
        }
    }
    (!out.is_empty()).then_some(out)
}
