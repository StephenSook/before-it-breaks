//! Search REST address text independently of the call finder. A parsed call
//! can explain an address even when its method does not retire.
use crate::{Catalogue, Entry, ScanReport, calls, parse::Parsed};
use bib_core::types::{EntryStatus, ScanReportUntraced};
use oxc::{
    ast::{
        AstKind,
        ast::{Argument, Expression},
    },
    span::{GetSpan, Span},
};
use std::{
    cmp::Reverse,
    collections::{BTreeMap, HashMap, HashSet},
    rc::Rc,
};

const PER_FILE: usize = 50;
const PER_SCAN: usize = 500;

// Mask each expression byte for byte to preserve source positions.
const HOLE: u8 = 1;

// A dynamic suffix might supply a query. Only a known leading slash
// proves that the next operand continues the path.
fn starts_with_slash(mut expr: &Expression<'_>) -> bool {
    loop {
        match expr.get_inner_expression() {
            Expression::StringLiteral(s) => return s.value.starts_with('/'),
            Expression::TemplateLiteral(t) => {
                return t
                    .quasis
                    .first()
                    .is_some_and(|q| q.value.raw.starts_with('/'));
            }
            Expression::BinaryExpression(b) if b.operator.as_str() == "+" => expr = &b.left,
            _ => return false,
        }
    }
}

// A known prefix that does not end with a slash cannot start a path.
fn may_end_with_slash(mut expr: &Expression<'_>) -> bool {
    loop {
        match expr.get_inner_expression() {
            Expression::StringLiteral(s) => return s.value.ends_with('/'),
            Expression::TemplateLiteral(t) => {
                return t.quasis.last().is_some_and(|q| q.value.raw.ends_with('/'));
            }
            Expression::BinaryExpression(b) if b.operator.as_str() == "+" => expr = &b.right,
            _ => return true,
        }
    }
}

// A client may add the slash itself: get('rest/api/3/search'), or join a
// base URL that ends with one: `${base}rest/api/3/search`. Only a whole
// literal, or a template whose first part is such an expression, starts this way.
fn bare_start(text: &str, at: Option<usize>) -> Option<usize> {
    let at = at?;
    ["rest/", "wiki/rest/", "wiki/api/"]
        .iter()
        .any(|p| text[at..].starts_with(p))
        .then_some(at)
}

fn segment(text: &str) -> &str {
    let mut braces = 0;
    for (at, ch) in text.char_indices() {
        match ch {
            '{' => braces += 1,
            '}' if braces > 0 => braces -= 1,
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
        if prefix.starts_with("/pages/") {
            list.push(Self {
                entry,
                prefix: format!("/wiki/api/v2{prefix}"),
                tails: tails.clone(),
            });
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
            let part = segment(rest);
            if part.is_empty() {
                return None;
            }
            rest = rest[part.len()..].strip_prefix(tail)?;
        }
        // Latin letters can continue a path word. Text in other scripts,
        // such as Chinese or Japanese, often follows a path with no space.
        if rest.starts_with("${")
            || rest.chars().next().is_some_and(|c| {
                c.is_ascii_alphanumeric()
                    || (c.is_alphabetic() && (c as u32) < 0x0370)
                    || matches!(c, '_' | '/' | '-' | '.' | '%' | '+')
            })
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
    addresses: HashMap<String, Vec<Address<'a>>>,
    files: BTreeMap<String, Matches<'a>>,
    sources: Sources,
}

// Helpers carry one index into this graph, even across file boundaries.
// Each phase resolves an expression at most once in its own binding context.
#[derive(Default)]
pub(crate) struct Sources {
    file: Rc<str>,
    ids: HashMap<Span, usize>,
    nodes: Vec<Option<Source>>,
}

struct Source {
    file: Rc<str>,
    span: Span,
    inputs: Vec<usize>,
}

impl<'a> Check<'a> {
    pub(crate) fn new(catalogue: &'a Catalogue) -> Self {
        let mut addresses = Vec::new();
        let mut seen = HashSet::new();
        let mut replacements = HashSet::new();
        for entry in &catalogue.entries {
            if !matches!(
                entry.product.as_deref(),
                Some("jira" | "jira-software" | "jsm" | "jsm-assets" | "confluence")
            ) {
                continue;
            }
            // One stable key per path. The displays look up every active method.
            if entry.status != EntryStatus::Withdrawn && seen.insert(&entry.path) {
                Address::add(&mut addresses, &entry.path, Some(entry));
            }
            for path in entry
                .replacement
                .iter()
                .map(|r| &r.path)
                .chain(entry.replacements.iter().flatten().map(|r| &r.path))
            {
                if replacements.insert(path) {
                    Address::add(&mut addresses, path, None);
                }
            }
        }
        // Skip unrelated segments without trying every catalogue pattern.
        let mut by_segment = HashMap::<String, Vec<_>>::new();
        for address in addresses {
            if let Some(first) = address.prefix.split('/').nth(1) {
                by_segment.entry(first.into()).or_default().push(address);
            }
        }
        Self {
            addresses: by_segment,
            files: BTreeMap::new(),
            sources: Sources::default(),
        }
    }

    pub(crate) fn read(&mut self, p: &Parsed<'_>) {
        // Only literal nodes have text. Parser comments and neighbouring
        // arguments cannot be part of a match, even on a single line.
        let mut found = Matches::default();
        for node in p.sem.nodes().iter() {
            let (span, template) = match node.kind() {
                AstKind::StringLiteral(s) => (s.span, None),
                AstKind::TemplateLiteral(t) => (t.span, Some(t)),
                _ => continue,
            };
            let start = span.start + 1;
            let raw = p.src(Span::new(start, span.end - 1));
            if !raw.contains('/') {
                continue;
            }
            let mut bytes = std::borrow::Cow::Borrowed(raw.as_bytes());
            if let Some(t) = template {
                for (pair, expr) in t.quasis.windows(2).zip(&t.expressions) {
                    let lo = (pair[0].span.end - start) as usize;
                    let hi = (pair[1].span.start - start) as usize;
                    bytes.to_mut()[lo..hi].fill(HOLE);
                    if starts_with_slash(expr) {
                        bytes.to_mut()[lo] = b'/';
                    }
                }
            }
            let text = std::str::from_utf8(&bytes).expect("template boundaries");
            // In host + path + suffix, path is the right operand of the
            // inner addition. Walk out to the first following operand.
            let mut continued = false;
            for parent in p.sem.nodes().ancestor_kinds(node.id()) {
                match parent {
                    AstKind::ParenthesizedExpression(_)
                    | AstKind::TaggedTemplateExpression(_)
                    | AstKind::TSAsExpression(_)
                    | AstKind::TSSatisfiesExpression(_)
                    | AstKind::TSNonNullExpression(_) => continue,
                    AstKind::BinaryExpression(b) if b.operator.as_str() == "+" => {
                        if b.left.span().contains_inclusive(span) {
                            continued = starts_with_slash(&b.right);
                            break;
                        }
                    }
                    _ => break,
                }
            }
            // Where an address without its slash may begin. Parsed spans, never
            // masked bytes, mark the end of a leading expression.
            let lead = match template {
                None => Some(0),
                Some(t) => match (t.quasis.first(), t.quasis.get(1), t.expressions.first()) {
                    (Some(q), _, _) if !q.value.raw.is_empty() => Some(0),
                    (Some(_), Some(next), Some(expr)) if may_end_with_slash(expr) => {
                        Some((next.span.start - start) as usize)
                    }
                    _ => None,
                },
            };
            let starts = text.match_indices('/').map(|(at, _)| (at, false));
            for (at, bare) in starts.chain(bare_start(text, lead).map(|at| (at, true))) {
                let slashed;
                let rest = if bare {
                    slashed = format!("/{}", &text[at..]);
                    slashed.as_str()
                } else {
                    &text[at..]
                };
                let first = segment(&rest[1..]);
                let Some(candidates) = self.addresses.get(first) else {
                    continue;
                };
                let best = candidates
                    .iter()
                    .filter_map(|a| Some((a.length(rest)?, a)))
                    .max_by_key(|(len, a)| (*len, a.entry.is_none(), Reverse(a.tails.len())));
                if let Some((length, address)) = best
                    && let Some(entry) = address.entry
                    && !(continued && length == rest.len())
                {
                    // The added slash is not in the source.
                    let length = length - usize::from(bare);
                    let offset = start + at as u32;
                    found.hits.push(Hit {
                        entry,
                        span: Span::new(offset, offset + length as u32),
                        line: p.line(offset),
                    });
                }
            }
        }
        if !found.hits.is_empty() {
            // A nested string can occur before a later quasi of its parent.
            found.hits.sort_by_key(|hit| hit.span.start);
            self.files.insert(p.file.path.clone(), found);
        }
    }

    pub(crate) fn begin(&mut self, p: &Parsed<'_>) -> &mut Sources {
        self.sources.file = Rc::from(p.file.path.as_str());
        self.sources.ids.clear();
        &mut self.sources
    }

    pub(crate) fn cover<'b>(
        &mut self,
        p: &Parsed<'b>,
        target: &'b Expression<'b>,
        bindings: &calls::Bindings,
    ) {
        if let Some(id) = self.source(p, target, bindings) {
            self.cover_source(id);
        }
    }

    pub(crate) fn source<'b>(
        &mut self,
        p: &Parsed<'b>,
        target: &'b Expression<'b>,
        bindings: &calls::Bindings,
    ) -> Option<usize> {
        (!self.files.is_empty()).then(|| self.sources.add(p, target, bindings))
    }

    pub(crate) fn cover_source(&mut self, id: usize) {
        let mut pending = vec![id];
        while let Some(id) = pending.pop() {
            // Taking the node also marks it visited across all requests.
            let Some(source) = self.sources.nodes[id].take() else {
                continue;
            };
            if let Some(found) = self.files.get_mut(source.file.as_ref()) {
                found.covered.push(source.span);
            }
            pending.extend(source.inputs);
        }
    }

    pub(crate) fn finish(self, report: &mut ScanReport) {
        let mut rows = Vec::new();
        let mut more = BTreeMap::new();
        for (file, Matches { hits, mut covered }) in self.files {
            // Hits are in byte order. Sweep the spans once, then deduplicate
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

impl Sources {
    fn intern<'b>(
        &mut self,
        expr: &'b Expression<'b>,
        pending: &mut Vec<(usize, &'b Expression<'b>)>,
    ) -> usize {
        let span = expr.span();
        *self.ids.entry(span).or_insert_with(|| {
            let id = self.nodes.len();
            self.nodes.push(None);
            pending.push((id, expr));
            id
        })
    }

    pub(crate) fn add<'b>(
        &mut self,
        p: &Parsed<'b>,
        target: &'b Expression<'b>,
        bindings: &calls::Bindings,
    ) -> usize {
        let mut pending = Vec::new();
        let root = self.intern(p.resolve(target), &mut pending);
        while let Some((id, expr)) = pending.pop() {
            let mut inputs = Vec::new();
            let mut link = |e| inputs.push(self.intern(p.resolve(e), &mut pending));
            let first = |args: &'b [Argument<'b>]| args.first().and_then(Argument::as_expression);
            match expr {
                Expression::BinaryExpression(b) if b.operator.as_str() == "+" => {
                    link(&b.left);
                    link(&b.right);
                }
                Expression::ConditionalExpression(c) => {
                    link(&c.consequent);
                    link(&c.alternate);
                }
                Expression::TemplateLiteral(t) => t.expressions.iter().for_each(link),
                Expression::TaggedTemplateExpression(t) => {
                    t.quasi.expressions.iter().for_each(link)
                }
                Expression::NewExpression(n) => {
                    if let Some(e) = first(&n.arguments) {
                        link(e);
                    }
                }
                Expression::StaticMemberExpression(m) if m.property.name == "href" => {
                    link(&m.object)
                }
                Expression::CallExpression(c) if calls::name(&c.callee) == "toString" => {
                    if let Some(member) = c.callee.get_member_expr() {
                        link(member.object());
                    }
                }
                Expression::CallExpression(c)
                    if matches!(calls::name(&c.callee), "route" | "assumeTrustedRoute") =>
                {
                    if let Some(e) = first(&c.arguments) {
                        link(e);
                    }
                }
                _ => {
                    let binding = match expr {
                        Expression::CallExpression(c) => &c.callee,
                        _ => expr,
                    };
                    inputs.extend(bindings.source(p, binding));
                }
            }
            self.nodes[id] = Some(Source {
                file: self.file.clone(),
                span: expr.span(),
                inputs,
            });
        }
        root
    }
}
