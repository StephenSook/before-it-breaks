//! Follow an address backwards from its HTTP argument to its possible sources.
//! Only emit additional ReportedCalls. Never teach the repair reader a new route.
mod address;
mod choices;
mod transport;
use super::*;
use bib_core::types::ReportedCallTrace;
use oxc::semantic::{NodeId, SymbolId};
use std::collections::{BTreeSet, HashMap, HashSet};
use std::rc::Rc;

struct Hit {
    call: ReportedCall,
    lines: BTreeSet<usize>,
    request: u32,
    start: u32,
    source: u32,
}

// Charge the entire reference list before opening it, including non-call
// uses. A denied charge must not look like a successful, empty search.
#[derive(Default)]
struct Work {
    remaining: usize,
    cut: bool,
    bytes: usize,
    // Each request gets a fresh table. A shorter path may have more depth left.
    parameters: HashMap<(SymbolId, String), u8>,
    active: HashSet<SymbolId>,
}

impl Work {
    fn spend(&mut self, cost: usize) -> bool {
        if let Some(left) = self.remaining.checked_sub(cost) {
            self.remaining = left;
            true
        } else {
            self.remaining = 0;
            self.cut = true;
            false
        }
    }
}

// Index writes once per symbol, but never reuse a result across reads
// that may be on opposite sides of an assignment or in different scopes.
struct Assignments<'a> {
    writes: Vec<&'a AssignmentExpression<'a>>,
}

impl<'a> Assignments<'a> {
    fn index(p: &Parsed<'a>, symbol: SymbolId) -> Self {
        let nodes = p.sem.nodes();
        let writes = p
            .sem
            .scoping()
            .get_resolved_references(symbol)
            .filter_map(|r| {
                let AstKind::AssignmentExpression(a) = nodes.parent_kind(r.node_id()) else {
                    return None;
                };
                (a.left.span() == nodes.kind(r.node_id()).span()).then_some(a)
            })
            .collect();
        Self { writes }
    }
}

struct Trace<'p, 'a> {
    p: &'p Parsed<'a>,
    bindings: &'p Bindings,
    cat: &'p Catalogue,
    known: &'p HashSet<u32>,
    hits: HashMap<(u32, &'p str), Hit>,
    ids: HashMap<u32, String>,
    assignments: HashMap<SymbolId, Assignments<'a>>,
    by_read: HashMap<u32, Rc<[&'a Expression<'a>]>>,
    work: Work,
    product: &'a str,
}

pub(in crate::calls) fn reports(
    p: &Parsed<'_>,
    bindings: &Bindings,
    cat: &Catalogue,
    known: &HashSet<u32>,
) -> Vec<ReportedCall> {
    let mut requests = Vec::new();
    for node in p.sem.nodes().iter() {
        let AstKind::CallExpression(c) = node.kind() else {
            continue;
        };
        let (direct, receiver, _) = request(p, c);
        if known.contains(&c.span.start) {
            continue;
        }
        let options = arg(&c.arguments, 1);
        // A dynamic method can switch a retiring read to a non-retiring write.
        if options
            .and_then(|v| property(p, v, &["method"]))
            .is_some_and(|v| matches!(p.resolve(v), Expression::ConditionalExpression(_)))
        {
            continue;
        }
        let injected = typed_request(p, c);
        let imported = direct == "apiRequest"
            && matches!(&c.callee, Expression::Identifier(i) if matches!(p.decl(i), Some(AstKind::ImportSpecifier(_))))
            && options.is_some_and(|v| {
                property(p, v, &["headers"]).is_some() && property(p, v, &["method"]).is_some()
            });
        let (target, verb) =
            if matches!(direct, "requestJira" | "requestConfluence") || injected || imported {
                (arg(&c.arguments, 0), method(p, c.arguments.get(1)))
            } else if let Some((target, verb)) = transport::target(p, c, direct, receiver, bindings)
            {
                (Some(target), verb)
            } else {
                continue;
            };
        if let Some(e) = target {
            requests.push((c, e, verb, direct, injected || imported));
        }
    }
    if requests.is_empty() {
        return vec![];
    }
    // A fixed cap per request alone would allow thousands of requests to
    // each consume the full cap. Split a linear allowance equally up front.
    const MAX_WORK: usize = 16_384;
    let allowance = MAX_WORK.min((MAX_WORK + 2 * p.file.text.len()) / requests.len());
    let mut trace = Trace {
        p,
        bindings,
        cat,
        known,
        hits: HashMap::new(),
        ids: HashMap::new(),
        assignments: HashMap::new(),
        by_read: HashMap::new(),
        work: Work::default(),
        product: "",
    };
    let mut hits = Vec::new();
    for (c, e, verb, product, indirect) in requests {
        trace.work = Work {
            remaining: allowance,
            // Also bound bytes copied from repeated substitutions. A small
            // literal per leaf must still fit a balanced 4,096-leaf choice.
            bytes: allowance * 8,
            ..Work::default()
        };
        // Coverage checks charge for the statements examined. Keep their
        // results local to this request so cache hits cannot favor later sites.
        trace.by_read.clear();
        trace.product = product;
        trace.walk(c, e, &verb, c.span.start, indirect, 16);
        // A helper invocation and its transport can be at different spans.
        // Commit or discard every alternative of this request together.
        let pending = std::mem::take(&mut trace.hits);
        if !trace.work.cut && !pending.is_empty() {
            trace.ids.entry(c.span.start).or_insert_with(|| id(p, c));
            hits.extend(pending.into_values());
        }
    }
    hits.sort_by(|a, b| {
        (a.start, a.source, a.request, &a.call.entry_id).cmp(&(
            b.start,
            b.source,
            b.request,
            &b.call.entry_id,
        ))
    });
    hits.into_iter()
        .map(|mut h| {
            h.call.trace = Some(Box::new(ReportedCallTrace {
                site: trace.ids[&h.request].clone(),
                lines: h.lines.iter().take(5).map(|&n| n as u64).collect(),
                more: h.lines.len().saturating_sub(5) as u64,
                request_line: p.line(h.request) as u64,
            }));
            h.call
        })
        .collect()
}

impl<'a> Trace<'_, 'a> {
    // Only follow the path. A header, body, query or arbitrary sibling argument
    // can contain the same literal without ever being a request to it.
    fn walk(
        &mut self,
        site: &'a CallExpression<'a>,
        expr: &'a Expression<'a>,
        verb: &str,
        transport: u32,
        indirect: bool,
        depth: u8,
    ) {
        if self.work.cut || depth == 0 || !self.work.spend(1) {
            self.work.cut = true;
            return;
        }
        let p = self.p;
        let e = p.resolve(expr);
        let mut visit =
            |part, choice| self.walk(site, part, verb, transport, indirect || choice, depth - 1);
        match e {
            Expression::ConditionalExpression(t) => {
                visit(&t.consequent, true);
                visit(&t.alternate, true);
                return;
            }
            Expression::LogicalExpression(l) if matches!(l.operator.as_str(), "||" | "??") => {
                visit(&l.left, true);
                if !matches!(p.resolve(&l.left), Expression::StringLiteral(s) if !s.value.is_empty())
                {
                    visit(&l.right, true);
                }
                return;
            }
            Expression::Identifier(i) => {
                let Some(symbol) = p.symbol(i) else { return };
                if let Some(AstKind::FormalParameter(param)) = p.decl(i) {
                    if !matches!(param.pattern, BindingPattern::BindingIdentifier(_))
                        || p.is_mutated(symbol)
                    {
                        return;
                    }
                    self.callers(symbol, param, verb, transport, depth);
                    return;
                }
                if let Some(AstKind::VariableDeclarator(d)) = p.decl(i) {
                    if !self.work.active.insert(symbol) {
                        return;
                    }
                    // Charge cached reads equally so file order cannot affect the result.
                    if self
                        .work
                        .spend(p.sem.scoping().get_resolved_reference_ids(symbol).len())
                    {
                        let assignments = self
                            .assignments
                            .entry(symbol)
                            .or_insert_with(|| Assignments::index(p, symbol));
                        let values = self
                            .by_read
                            .entry(i.span.start)
                            .or_insert_with(|| {
                                choices::values(p, &assignments.writes, i, d, &mut self.work).into()
                            })
                            .clone();
                        for &value in values.iter() {
                            self.walk(site, value, verb, transport, true, depth - 1);
                            if self.work.cut {
                                break;
                            }
                        }
                    }
                    self.work.active.remove(&symbol);
                    return;
                }
            }
            Expression::NewExpression(n) if matches!(name(&n.callee), "URL" | "Request") => {
                if let Some(part) = arg(&n.arguments, 0) {
                    visit(part, false);
                }
                return;
            }
            Expression::CallExpression(c)
                if matches!(
                    name(&c.callee),
                    "route" | "assumeTrustedRoute" | "routeFromAbsolute"
                ) =>
            {
                if let Some(part) = arg(&c.arguments, 0) {
                    visit(part, false);
                }
                return;
            }
            Expression::CallExpression(c)
                if name(&c.callee) == "toString"
                    && c.arguments.is_empty()
                    && let Some(m) = c.callee.get_member_expr() =>
            {
                visit(m.object(), false);
                return;
            }
            Expression::StaticMemberExpression(m) if m.property.name == "href" => {
                visit(&m.object, false);
                return;
            }
            _ => {}
        }
        let template = match e {
            Expression::TemplateLiteral(t) => Some(t.as_ref()),
            Expression::TaggedTemplateExpression(t) if name(&t.tag) == "route" => Some(&t.quasi),
            _ => None,
        };
        // Only omit a suffix whose expression proves the query boundary.
        // A call or object inside a hole can contain braces of its own.
        let (url, indirect) = if let Some(t) = template
            && t.quasis.last().is_some_and(|q| q.value.raw.is_empty())
            && let Some(last) = t.expressions.last()
            && query_suffix(p, last)
        {
            (self.template(t, t.expressions.len() - 1), true)
        } else {
            (self.address(e, 8), indirect)
        };
        if self.work.cut {
            return;
        }
        if indirect
            && let Some(url) = &url
            && let Some((entry, path)) = endpoint(self.cat, self.product, verb, url)
        {
            if self.known.contains(&site.span.start) || in_test(p, site) {
                return;
            }
            let start = site.span.start;
            let site_id = self.ids.entry(start).or_insert_with(|| id(p, site));
            self.hits
                .entry((start, &entry.id))
                .or_insert_with(|| Hit {
                    call: ReportedCall {
                        // Hash the source once per site. Each alternative still
                        // needs a stable id that cannot select a repair.
                        id: format!(
                            "{}:{start}:{}:{}",
                            p.file.path,
                            site.span.end,
                            hash(&format!("{site_id}\0{transport}\0{}", entry.id))
                        ),
                        file: p.file.path.clone(),
                        line: p.line(start) as u64,
                        method: verb.to_owned(),
                        path,
                        entry_id: entry.id.clone(),
                        reason: Some(ReportedCallReason {
                            message: "Check this call by hand.".into(),
                            plan_for: entry.plan_for.clone(),
                        }),
                        trace: None,
                    },
                    lines: BTreeSet::new(),
                    request: transport,
                    start,
                    source: e.span().start,
                })
                .lines
                .insert(p.line(e.span().start));
            return;
        }
        let next = match e {
            Expression::BinaryExpression(b) if b.operator.as_str() == "+" => {
                let left = self.address(&b.left, 4).unwrap_or_default();
                let right = self.address(&b.right, 4).unwrap_or_default();
                if right.starts_with('?') || query_suffix(p, &b.right) {
                    Some(&b.left)
                } else if !left.contains(['?', '#']) && !left.contains("/rest/") {
                    Some(&b.right)
                } else {
                    None
                }
            }
            Expression::TemplateLiteral(t) => path_hole(p, t),
            Expression::TaggedTemplateExpression(t) if name(&t.tag) == "route" => {
                path_hole(p, &t.quasi)
            }
            _ => None,
        };
        if let Some(part) = next {
            self.walk(site, part, verb, transport, indirect, depth - 1);
        }
    }

    fn callers(
        &mut self,
        symbol: SymbolId,
        param: &'a FormalParameter<'a>,
        verb: &str,
        transport: u32,
        depth: u8,
    ) {
        let p = self.p;
        let seen = self
            .work
            .parameters
            .entry((symbol, verb.into()))
            .or_default();
        if *seen >= depth {
            return;
        }
        *seen = depth;
        if depth == 1 {
            self.work.cut = true;
            return;
        }
        let Some((helper, index)) = helper(p, param) else {
            return;
        };
        let scope = p.sem.scoping();
        if !self
            .work
            .spend(scope.get_resolved_reference_ids(helper).len())
        {
            return;
        }
        let nodes = p.sem.nodes();
        for r in scope.get_resolved_references(helper) {
            if self.work.cut {
                break;
            }
            let AstKind::CallExpression(call) = nodes.parent_kind(r.node_id()) else {
                continue;
            };
            if call.callee.span() != nodes.kind(r.node_id()).span() {
                continue;
            }
            if !self.work.spend(1 + call.arguments.len()) {
                break;
            }
            let Some(value) = arg(&call.arguments, index) else {
                continue;
            };
            if call
                .arguments
                .iter()
                .take(index)
                .any(|a| matches!(a, Argument::SpreadElement(_)))
            {
                continue;
            }
            let verb = client_method(p, call, verb);
            self.walk(call, value, &verb, transport, true, depth - 1);
        }
    }
}

// Keep the wiki prefix. Dropping it would let a Confluence request
// match a Jira entry just because both contain /rest/.
fn endpoint<'a>(
    cat: &'a Catalogue,
    product: &str,
    verb: &str,
    url: &str,
) -> Option<(&'a Entry, String)> {
    let path = url.split(['?', '#']).next()?.trim_end_matches('/');
    if let Some(start) = path.find("/wiki/") {
        return matches!(product, "requestConfluence" | "fetch")
            .then(|| lookup_path(cat, verb, product_path("requestConfluence", &path[start..])))?;
    }
    if product == "requestConfluence" {
        return None;
    }
    lookup(cat, verb, url)
}

// A helper can be called with any number of other arguments. Bind the
// parameter by symbol even when a retry callback captures it.
fn helper<'a>(p: &Parsed<'a>, param: &'a FormalParameter<'a>) -> Option<(SymbolId, usize)> {
    let nodes = p.sem.nodes();
    let (id, binding, params) =
        nodes
            .ancestor_ids(param.node_id.get())
            .find_map(|id| match nodes.kind(id) {
                AstKind::Function(f) => Some((id, f.id.as_ref(), &f.params)),
                AstKind::ArrowFunctionExpression(a) => Some((id, None, &a.params)),
                _ => None,
            })?;
    let index = params
        .items
        .iter()
        .position(|x| x.node_id.get() == param.node_id.get())?;
    let binding = match nodes.parent_kind(id) {
        AstKind::VariableDeclarator(d) if let BindingPattern::BindingIdentifier(b) = &d.id => {
            Some(&**b)
        }
        _ => binding,
    };
    let symbol = binding?.symbol_id.get()?;
    if p.is_mutated(symbol) {
        return None;
    }
    Some((symbol, index))
}

// An injected client needs an explicit request type, including when it
// comes from a destructured options parameter. A name alone proves nothing.
fn typed_request<'a>(p: &Parsed<'a>, c: &'a CallExpression<'a>) -> bool {
    let Expression::Identifier(i) = c.callee.get_inner_expression() else {
        return false;
    };
    let Some(AstKind::FormalParameter(param)) = p.decl(i) else {
        return false;
    };
    let Some(ty) = &param.type_annotation else {
        return false;
    };
    match (&param.pattern, &ty.type_annotation) {
        (BindingPattern::BindingIdentifier(_), ty) => p.src(ty.span()) == "JiraRequest",
        (BindingPattern::ObjectPattern(obj), TSType::TSTypeLiteral(ty)) =>
            obj.properties.iter().any(|prop| {
                prop.value.get_identifier_name().is_some_and(|n| n == i.name)
                && ty.members.iter().any(|m| matches!(m, TSSignature::TSPropertySignature(s)
                    if s.key.static_name().is_some_and(|key| Some(key) == prop.key.static_name())
                    && s.type_annotation.as_ref().is_some_and(|t| p.src(t.type_annotation.span()) == "JiraRequest")))
            }),
        _ => false,
    }
}

fn in_test(p: &Parsed<'_>, c: &CallExpression<'_>) -> bool {
    p.sem.nodes().ancestor_kinds(c.node_id.get()).any(|n| matches!(n,
        AstKind::CallExpression(parent) if matches!(name(&parent.callee), "it" | "test" | "describe" | "expect")))
}

// Some query builders take an object, so the expression itself contains
// braces. Recover the boundary from the template, never by splitting its
// source text on a brace. Require a query or an empty string on both arms.
fn query_suffix<'a>(p: &Parsed<'a>, e: &'a Expression<'a>) -> bool {
    let e = match p.resolve(e) {
        Expression::CallExpression(c) => {
            let Expression::ArrowFunctionExpression(a) = p.resolve(&c.callee) else {
                return false;
            };
            if a.r#async {
                return false;
            }
            match &a.body {
                ArrowFunctionBody::FunctionBody(b) => {
                    let [Statement::ReturnStatement(r)] = b.statements.as_slice() else {
                        return false;
                    };
                    let Some(value) = &r.argument else {
                        return false;
                    };
                    value
                }
                e => {
                    let Some(value) = e.as_expression() else {
                        return false;
                    };
                    value
                }
            }
        }
        e => e,
    };
    let safe = |part| match p.resolve(part) {
        Expression::StringLiteral(s) => s
            .value
            .as_str()
            .is_some_and(|v| v.is_empty() || v.starts_with('?')),
        Expression::TemplateLiteral(t) => {
            t.quasis[0].value.raw.starts_with('?')
                || (t.expressions.is_empty() && t.quasis[0].value.raw.is_empty())
        }
        _ => false,
    };
    match p.resolve(e) {
        Expression::ConditionalExpression(c) => safe(&c.consequent) && safe(&c.alternate),
        other => safe(other),
    }
}

fn path_hole<'a>(p: &Parsed<'a>, t: &'a TemplateLiteral<'a>) -> Option<&'a Expression<'a>> {
    for (i, q) in t.quasis.iter().enumerate() {
        let raw = q.value.raw.as_str();
        if raw.contains("/rest/") {
            return None;
        }
        if raw.contains(['?', '#', '&']) || i == t.expressions.len() {
            if i == 0 || !(raw.is_empty() || raw.starts_with('?')) {
                return None;
            }
            return Some(&t.expressions[i - 1]);
        }
        if query_suffix(p, &t.expressions[i])
            && i + 1 == t.expressions.len()
            && raw.is_empty()
            && t.quasis[i + 1].value.raw.is_empty()
        {
            return i.checked_sub(1).map(|n| &t.expressions[n]);
        }
    }
    None
}
