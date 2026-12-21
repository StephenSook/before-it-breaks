//! Search REST address text independently of the call finder. A parsed call
//! can explain an address even when its method does not retire.
use crate::{Catalogue, Entry, ScanReport, calls, parse::Parsed};
use bib_core::types::{EntryStatus, ScanReportUntraced};
use oxc::{
    ast::ast::{Argument, CallExpression, Expression},
    span::{GetSpan, Span},
};
use std::{
    borrow::Cow,
    cmp::Reverse,
    collections::{BTreeMap, HashSet},
};

const PER_FILE: usize = 50;
const PER_SCAN: usize = 500;

// Consume a whole placeholder without backtracking. In a template, the closing
// brace belongs to the hole, so a following slash still extends the address.
fn final_segment(text: &str) -> &str {
    let mut braces = 0;
    for (at, ch) in text.char_indices() {
        match ch {
            '{' => braces += 1,
            '}' if braces > 0 => braces -= 1,
            _ if braces > 0 && ch != '/' && !ch.is_whitespace() => continue,
            '/' | '\'' | '"' | '`' | '?' | '#' | ')' | ']' | '}' | ',' | '\u{feff}' => {
                return &text[..at];
            }
            _ if ch.is_whitespace() => return &text[..at],
            _ => {}
        }
    }
    text
}

struct Address<'a> {
    // A replacement competes at the same start, but never produces a row.
    entry: Option<&'a Entry>,
    prefix: String,
    // Each item is the literal text after a placeholder.
    tails: Vec<&'a str>,
}

impl<'a> Address<'a> {
    fn add(list: &mut Vec<Self>, path: &'a str, entry: Option<&'a Entry>) {
        if !path.starts_with("/rest/") && !path.starts_with("/wiki/") {
            return;
        }
        let mut pieces = path.split('{');
        let prefix = pieces.next().unwrap_or_default();
        let tails: Vec<_> = pieces
            .filter_map(|s| s.split_once('}').map(|(_, tail)| tail))
            .collect();
        if let Some(rest) = prefix.strip_prefix("/rest/api/3/") {
            for version in ["2", "latest"] {
                list.push(Self {
                    entry,
                    prefix: format!("/rest/api/{version}/{rest}"),
                    tails: tails.clone(),
                });
            }
        }
        list.push(Self {
            entry,
            prefix: prefix.to_owned(),
            tails,
        });
    }

    fn length(&self, text: &str) -> Option<usize> {
        let mut rest = text.strip_prefix(&self.prefix)?;
        for tail in &self.tails {
            let part = if tail.is_empty() {
                final_segment(rest)
            } else {
                // Interior parts follow the study's [^/\s]+ rule exactly.
                let (part, _) = rest.split_once('/')?;
                if part.contains(|ch: char| ch.is_whitespace() || ch == '\u{feff}') {
                    return None;
                }
                part
            };
            if part.is_empty() {
                return None;
            }
            rest = rest[part.len()..].strip_prefix(tail)?;
        }
        // The study's (?![\w/-]) for literals. A final placeholder has
        // already consumed everything up to an address delimiter or slash.
        if rest
            .as_bytes()
            .first()
            .is_some_and(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'/' | b'-'))
        {
            return None;
        }
        Some(text.len() - rest.len())
    }
}

struct Hit<'a> {
    entry: &'a Entry,
    span: Span,
    line: usize,
}

#[derive(Default)]
struct Matches<'a> {
    hits: Vec<Hit<'a>>,
    covered: Vec<Span>,
}

pub(crate) struct Check<'a> {
    addresses: Vec<Address<'a>>,
    files: BTreeMap<String, Matches<'a>>,
}

// The defining file may be gone from the parser by the time an import is used.
#[derive(Clone)]
pub(crate) struct Source {
    file: String,
    span: Span,
}

impl Source {
    fn new(p: &Parsed<'_>, span: Span) -> Self {
        Self {
            file: p.file.path.clone(),
            span,
        }
    }
}

impl<'a> Check<'a> {
    pub(crate) fn new(catalogue: &'a Catalogue) -> Self {
        let mut addresses = Vec::new();
        let mut seen = HashSet::new();
        let mut replacements = HashSet::new();
        for entry in &catalogue.entries {
            // Text gives no method. Keep the first active id for each path.
            if entry.status != EntryStatus::Withdrawn && seen.insert(&entry.path) {
                Address::add(&mut addresses, &entry.path, Some(entry));
            }
            if let Some(next) = &entry.replacement
                && replacements.insert(&next.path)
            {
                Address::add(&mut addresses, &next.path, None);
            }
        }
        Self {
            addresses,
            files: BTreeMap::new(),
        }
    }

    pub(crate) fn read(&mut self, p: &Parsed<'_>) {
        // Blank only parser comments, preserving byte offsets for p.line.
        let mut text = Cow::Borrowed(p.file.text.as_bytes());
        for comment in p.sem.comments() {
            text.to_mut()[comment.span.start as usize..comment.span.end as usize].fill(b' ');
        }
        let text = std::str::from_utf8(&text).expect("comments end on character boundaries");
        let mut found = Matches::default();
        for (at, _) in text.match_indices('/') {
            let rest = &text[at..];
            if !rest.starts_with("/rest/") && !rest.starts_with("/wiki/") {
                continue;
            }
            let best = self
                .addresses
                .iter()
                .filter_map(|a| Some((a.length(rest)?, a)))
                .max_by_key(|(len, a)| (*len, a.entry.is_none(), Reverse(a.tails.len())));
            if let Some((length, address)) = best
                && let Some(entry) = address.entry
            {
                found.hits.push(Hit {
                    entry,
                    span: Span::new(at as u32, (at + length) as u32),
                    line: p.line(at as u32),
                });
            }
        }
        if !found.hits.is_empty() {
            self.files.insert(p.file.path.clone(), found);
        }
    }

    pub(crate) fn cover<'b>(
        &mut self,
        p: &Parsed<'b>,
        call: &CallExpression<'b>,
        target: Option<&'b Expression<'b>>,
        bindings: &calls::Bindings,
    ) {
        if self.files.is_empty() {
            return;
        }
        if let Some(found) = self.files.get_mut(&p.file.path) {
            found.covered.push(call.span);
        }
        if let Some(target) = target {
            for source in sources(p, target, bindings) {
                if let Some(found) = self.files.get_mut(&source.file) {
                    found.covered.push(source.span);
                }
            }
        }
    }

    pub(crate) fn finish(self, report: &mut ScanReport) {
        let mut rows = Vec::new();
        let mut more = BTreeMap::new();
        for (file, Matches { hits, mut covered }) in self.files {
            // Hits arrive in byte order. Sweep the spans once, then deduplicate
            // by line so a second mention outside a request stays visible.
            covered.sort_unstable_by_key(|span| span.start);
            let mut spans = covered.into_iter().peekable();
            let mut end = 0;
            let mut seen = HashSet::new();
            for hit in hits {
                while let Some(span) = spans.next_if(|s| s.start <= hit.span.start) {
                    end = end.max(span.end);
                }
                if hit.span.end <= end || !seen.insert((hit.line, &hit.entry.path)) {
                    continue;
                }
                if seen.len() > PER_FILE || rows.len() >= PER_SCAN {
                    *more.entry(hit.entry.id.clone()).or_default() += 1;
                    continue;
                }
                rows.push(ScanReportUntraced {
                    file: file.clone(),
                    line: hit.line as u64,
                    entry_id: hit.entry.id.clone(),
                    path: hit.entry.path.clone(),
                });
            }
        }
        report.untraced = (!rows.is_empty()).then_some(rows);
        report.untraced_more = (!more.is_empty()).then_some(more);
    }
}

// Keep the address expression and its inputs, including those in a builder
// exported by another file. Do not follow unrelated arguments or request bodies.
pub(crate) fn sources<'b>(
    p: &Parsed<'b>,
    target: &'b Expression<'b>,
    bindings: &calls::Bindings,
) -> Vec<Source> {
    let mut locations = Vec::new();
    let mut pending = vec![target];
    let mut seen = HashSet::new();
    while let Some(expr) = pending.pop() {
        let expr = p.resolve(expr);
        if !seen.insert(expr.span()) {
            continue;
        }
        locations.push(Source::new(p, expr.span()));
        let first = |args: &'b [Argument<'b>]| args.first().and_then(Argument::as_expression);
        match expr {
            Expression::BinaryExpression(b) if b.operator.as_str() == "+" => {
                pending.extend([&b.left, &b.right]);
            }
            Expression::ConditionalExpression(c) => pending.extend([&c.consequent, &c.alternate]),
            Expression::TemplateLiteral(t) => pending.extend(&t.expressions),
            Expression::TaggedTemplateExpression(t) => pending.extend(&t.quasi.expressions),
            Expression::NewExpression(n) => pending.extend(first(&n.arguments)),
            Expression::StaticMemberExpression(m) if m.property.name == "href" => {
                pending.push(&m.object)
            }
            Expression::CallExpression(c) if calls::name(&c.callee) == "toString" => {
                if let Some(member) = c.callee.get_member_expr() {
                    pending.push(member.object());
                }
            }
            Expression::CallExpression(c)
                if matches!(calls::name(&c.callee), "route" | "assumeTrustedRoute") =>
            {
                pending.extend(first(&c.arguments));
            }
            _ => {
                let binding = match expr {
                    Expression::CallExpression(c) => &c.callee,
                    _ => expr,
                };
                locations.extend_from_slice(bindings.sources(p, binding));
            }
        }
    }
    locations
}
