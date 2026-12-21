//! The study's text search, independent of whether a request was recognized.
//! Collect while parsing, then remove only lines used by reported calls.
use crate::{Catalogue, Entry, calls, parse::Parsed};
use bib_core::types::ScanReportUntraced;
use oxc::{
    ast::ast::{Argument, CallExpression, Expression},
    span::{GetSpan, Span},
};
use regex_lite::{Regex, escape};
use std::{
    borrow::Cow,
    cell::OnceCell,
    collections::{BTreeMap, HashSet},
    ops::RangeInclusive,
};

// regex-lite's \w is ASCII like JavaScript's. Add the non-ASCII members
// of JavaScript's \s to keep a placeholder inside one path segment.
const PART: &str = r"[^/\s\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+";

fn pattern(mut path: &str) -> Regex {
    let mut re = String::from("^(");
    while let Some((prefix, tail)) = path.split_once('{')
        && let Some((_, rest)) = tail.split_once('}')
    {
        re.push_str(&escape(prefix));
        re.push_str(PART);
        path = rest;
    }
    re.push_str(&escape(path));
    // Consume the delimiter outside the capture in place of (?![\w/-]).
    re.push_str(r")($|[^\w/-])");
    Regex::new(&re).expect("escaped catalogue path")
}

struct Address<'a> {
    entry: &'a Entry,
    prefix: &'a str,
    tail: &'a str,
    regex: OnceCell<Regex>,
}

struct Hit<'a> {
    entry: &'a Entry,
    start: usize,
    end: usize,
    covered: bool,
}

pub(crate) struct Check<'a> {
    addresses: Vec<Address<'a>>,
    files: BTreeMap<String, BTreeMap<usize, Vec<Hit<'a>>>>,
}

// The defining file may be gone from the parser by the time an import is used.
#[derive(Clone)]
pub(crate) struct Source {
    file: String,
    lines: RangeInclusive<usize>,
}

impl Source {
    fn new(p: &Parsed<'_>, span: Span) -> Self {
        Self {
            file: p.file.path.clone(),
            lines: p.line(span.start)..=p.line(span.end),
        }
    }
}

impl<'a> Check<'a> {
    pub(crate) fn new(catalogue: &'a Catalogue) -> Self {
        // Text gives no method. Keep the first id for each distinct path.
        let mut seen = HashSet::new();
        let addresses = catalogue
            .entries
            .iter()
            .filter(|entry| seen.insert(&entry.path))
            .map(|entry| {
                let path = entry.path.strip_prefix('/').unwrap_or(&entry.path);
                let (prefix, tail) = path.split_at(path.find('{').unwrap_or(path.len()));
                Address {
                    entry,
                    prefix,
                    tail,
                    regex: OnceCell::new(),
                }
            })
            .collect();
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
        let mut lines = BTreeMap::<usize, Vec<Hit>>::new();
        for address in &self.addresses {
            // Look for the literal prefix first. A large file with a single
            // Bitbucket URL need not run every repository regex over the file.
            for (start, _) in text.match_indices(address.prefix) {
                let after = start + address.prefix.len();
                let regex = address.regex.get_or_init(|| pattern(address.tail));
                let Some(captures) = regex.captures(&text[after..]) else {
                    continue;
                };
                lines.entry(p.line(start as u32)).or_default().push(Hit {
                    entry: address.entry,
                    start,
                    end: after + captures[1].len(),
                    covered: false,
                });
            }
        }
        if !lines.is_empty() {
            self.files.insert(p.file.path.clone(), lines);
        }
    }

    fn mark(&mut self, source: &Source, path: &str) {
        if let Some(lines) = self.files.get_mut(&source.file) {
            for (_, hits) in lines.range_mut(source.lines.clone()) {
                for hit in hits {
                    hit.covered |= hit.entry.path == path;
                }
            }
        }
    }

    pub(crate) fn cover<'b>(
        &mut self,
        p: &Parsed<'b>,
        call: &CallExpression<'b>,
        target: Option<&'b Expression<'b>>,
        bindings: &calls::Bindings,
        path: &str,
    ) {
        if self.files.is_empty() {
            return;
        }
        self.mark(&Source::new(p, call.span), path);
        if let Some(target) = target {
            for source in sources(p, target, bindings) {
                self.mark(&source, path);
            }
        }
    }

    pub(crate) fn finish(self) -> Option<Vec<ScanReportUntraced>> {
        let mut rows = vec![];
        for (file, lines) in self.files {
            for (line, mut hits) in lines {
                // One occurrence can match both a literal and a template
                // (e.g. epic/none/issue). Prefer the reported or more specific one.
                hits.sort_by_key(|h| (h.start, !h.covered, h.entry.path.matches('{').count()));
                let mut seen = HashSet::new();
                hits.dedup_by_key(|hit| hit.start);
                let mut ends = HashSet::new();
                for hit in hits {
                    // A suffix such as "repositories" can match on its own, too.
                    if !ends.insert(hit.end) {
                        continue;
                    }
                    if !hit.covered && seen.insert(&hit.entry.path) {
                        rows.push(ScanReportUntraced {
                            file: file.clone(),
                            line: line as u64,
                            entry_id: hit.entry.id.clone(),
                            path: hit.entry.path.clone(),
                        });
                    }
                }
            }
        }
        (!rows.is_empty()).then_some(rows)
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
