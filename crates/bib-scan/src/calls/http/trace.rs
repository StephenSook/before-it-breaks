//! Follow an address backwards from its HTTP argument to its possible sources.
//! Only emit additional ReportedCalls. Never teach the repair reader a new route.
use super::*;
use oxc::semantic::NodeId;
use std::collections::{BTreeSet, HashMap, HashSet};

struct Hit {
    call: ReportedCall,
    lines: BTreeSet<usize>,
    transport: usize,
    start: u32,
    source: u32,
}

struct Trace<'p, 'a> {
    p: &'p Parsed<'a>,
    bindings: &'p Bindings,
    cat: &'p Catalogue,
    known: HashSet<&'p str>,
    hits: HashMap<(u32, String), Hit>,
    remaining: usize,
}

pub(in crate::calls) fn reports(
    p: &Parsed<'_>,
    bindings: &Bindings,
    cat: &Catalogue,
    existing: &ScanReport,
) -> Vec<ReportedCall> {
    let mut trace = Trace {
        p,
        bindings,
        cat,
        known: existing
            .calls
            .iter()
            .map(|c| c.id.as_str())
            .chain(existing.report_only.iter().map(|c| c.id.as_str()))
            .collect(),
        hits: HashMap::new(),
        remaining: 8192,
    };
    // Cap both recursion and the total work across callers of recursive helpers.
    for node in p.sem.nodes().iter() {
        if trace.remaining == 0 {
            break;
        }
        let AstKind::CallExpression(c) = node.kind() else {
            continue;
        };
        let (direct, receiver, _) = request(p, c);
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
        let (target, verb) = if direct == "requestJira" || injected || imported {
            (arg(&c.arguments, 0), method(p, c.arguments.get(1)))
        } else if let Some(req) = request_parts(p, c, direct, receiver, bindings) {
            (Some(req.target), req.verb)
        } else {
            continue;
        };
        if let Some(e) = target {
            trace.walk(c, e, &verb, c.span.start, injected || imported, 16);
        }
    }
    let mut hits: Vec<_> = trace.hits.into_values().collect();
    hits.sort_by(|a, b| {
        (a.start, a.source, &a.call.entry_id).cmp(&(b.start, b.source, &b.call.entry_id))
    });
    hits.into_iter()
        .map(|mut h| {
            let mut message = String::new();
            for line in h.lines {
                let label = if message.is_empty() {
                    "Address"
                } else {
                    " Also"
                };
                message.push_str(&format!("{label} on line {line}."));
            }
            if h.transport as u64 != h.call.line {
                message.push_str(&format!(
                    " The helper sends the request on line {}.",
                    h.transport
                ));
            }
            message.push_str(" Check this call by hand.");
            if let Some(reason) = &mut h.call.reason {
                reason.message = message;
            }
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
        if depth == 0 || self.remaining == 0 {
            return;
        }
        self.remaining -= 1;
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
                if let Some(AstKind::FormalParameter(param)) = p.decl(i) {
                    if !matches!(param.pattern, BindingPattern::BindingIdentifier(_))
                        || p.symbol(i)
                            .is_none_or(|s| p.sem.scoping().symbol_is_mutated(s))
                    {
                        return;
                    }
                    for (call, value) in callers(p, param) {
                        if self.remaining == 0 {
                            break;
                        }
                        let verb = client_method(p, call, verb);
                        self.walk(call, value, &verb, transport, true, depth - 1);
                    }
                    return;
                }
                if let Some(AstKind::VariableDeclarator(d)) = p.decl(i) {
                    for value in choices(p, i, d) {
                        visit(value, true);
                    }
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
        let mut url = address(p, e, self.bindings, 8);
        if let Expression::TemplateLiteral(t) = e
            && let Some(last) = t.expressions.last()
            && t.quasis.last().is_some_and(|q| q.value.raw.is_empty())
            && let Some(addr) = &mut url
            && addr.ends_with(&format!("{{{}}}", p.src(last.span())))
            && query_suffix(p, last)
        {
            addr.truncate(addr.len() - p.src(last.span()).len() - 2);
        }
        if indirect
            && let Some(url) = &url
            && let Some(mut found) = report(p, site, self.cat, verb, url, PARTIAL)
        {
            if self.known.contains(found.id.as_str()) || in_test(p, site) {
                return;
            }
            // Distinguish catalogue alternatives at the same call span. No
            // address choice can select the ordinary call id for an edit.
            found.id = format!(
                "{}:{}:{}:{}",
                p.file.path,
                site.span.start,
                site.span.end,
                hash(&format!("{}\0{}", p.src(site.span), found.entry_id))
            );
            self.hits
                .entry((site.span.start, found.entry_id.clone()))
                .or_insert_with(|| Hit {
                    call: found,
                    lines: BTreeSet::new(),
                    transport: p.line(transport),
                    start: site.span.start,
                    source: e.span().start,
                })
                .lines
                .insert(p.line(e.span().start));
            return;
        }
        let next = match e {
            Expression::BinaryExpression(b) if b.operator.as_str() == "+" => {
                let left = address(p, &b.left, self.bindings, 4).unwrap_or_default();
                let right = address(p, &b.right, self.bindings, 4).unwrap_or_default();
                if right.starts_with(['?', '&']) {
                    Some(&b.left)
                } else if !left.contains(['?', '#']) {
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
}

// A helper can be called with any number of other arguments. Bind the
// parameter by symbol even when a retry callback captures it.
fn callers<'a>(
    p: &Parsed<'a>,
    param: &'a FormalParameter<'a>,
) -> Vec<(&'a CallExpression<'a>, &'a Expression<'a>)> {
    let nodes = p.sem.nodes();
    let Some((id, binding, params)) =
        nodes
            .ancestor_ids(param.node_id.get())
            .find_map(|id| match nodes.kind(id) {
                AstKind::Function(f) => Some((id, f.id.as_ref(), &f.params)),
                AstKind::ArrowFunctionExpression(a) => Some((id, None, &a.params)),
                _ => None,
            })
    else {
        return vec![];
    };
    let Some(index) = params
        .items
        .iter()
        .position(|x| x.node_id.get() == param.node_id.get())
    else {
        return vec![];
    };
    let binding = match nodes.parent_kind(id) {
        AstKind::VariableDeclarator(d) if let BindingPattern::BindingIdentifier(b) = &d.id => {
            Some(&**b)
        }
        _ => binding,
    };
    let Some(symbol) = binding.and_then(|b| b.symbol_id.get()) else {
        return vec![];
    };
    if p.sem.scoping().symbol_is_mutated(symbol) {
        return vec![];
    }
    p.sem
        .scoping()
        .get_resolved_references(symbol)
        .filter_map(|r| {
            let AstKind::CallExpression(call) = nodes.parent_kind(r.node_id()) else {
                return None;
            };
            if call.callee.span() != nodes.kind(r.node_id()).span()
                || call
                    .arguments
                    .iter()
                    .take(index)
                    .any(|a| matches!(a, Argument::SpreadElement(_)))
            {
                return None;
            }
            Some((call, arg(&call.arguments, index)?))
        })
        .collect()
}

fn choices<'a>(
    p: &Parsed<'a>,
    read: &IdentifierReference<'a>,
    d: &'a VariableDeclarator<'a>,
) -> Vec<&'a Expression<'a>> {
    let Some(symbol) = p.symbol(read) else {
        return vec![];
    };
    let nodes = p.sem.nodes();
    let scope = |id: NodeId| {
        nodes.ancestor_ids(id).find(|id| {
            matches!(
                nodes.kind(*id),
                AstKind::Function(_) | AstKind::ArrowFunctionExpression(_)
            )
        })
    };
    if !matches!(d.id, BindingPattern::BindingIdentifier(_)) {
        return vec![];
    }
    let mut values = vec![];
    let mut include_initial = true;
    let mut branched = false;
    for r in p.sem.scoping().get_resolved_references(symbol) {
        let AstKind::AssignmentExpression(a) = nodes.parent_kind(r.node_id()) else {
            continue;
        };
        if a.left.span() != nodes.kind(r.node_id()).span() || a.span.end > read.span.start {
            continue;
        }
        if a.operator.as_str() == "+="
            && matches!(p.resolve(&a.right), Expression::TemplateLiteral(t) if t.quasis[0].value.raw.starts_with('?'))
        {
            branched = true;
            continue;
        }
        if a.operator.as_str() != "=" || scope(r.node_id()) != scope(read.node_id.get()) {
            return vec![];
        }
        let mut branch = false;
        let mut exits = false;
        for k in nodes.ancestor_kinds(a.node_id.get()) {
            match k {
                AstKind::Function(_) | AstKind::ArrowFunctionExpression(_) => break,
                AstKind::IfStatement(s) if s.span.end <= read.span.start => {
                    branch = true;
                    include_initial &= s.alternate.is_none();
                }
                AstKind::SwitchStatement(s) if s.span.end <= read.span.start => {
                    branch = true;
                    include_initial &= s.cases.iter().all(|case| case.test.is_some());
                }
                AstKind::BlockStatement(b) if b.span.end <= read.span.start => {
                    exits |= terminal(&b.body)
                }
                AstKind::SwitchCase(s) => exits |= terminal(&s.consequent),
                _ => {}
            }
        }
        if !branch {
            values.clear();
            include_initial = false;
        }
        branched = branch;
        if !exits {
            values.push(&a.right);
        }
    }
    if include_initial {
        values.extend(d.init.iter());
    }
    if branched { values } else { vec![] }
}

fn terminal(body: &[Statement<'_>]) -> bool {
    matches!(
        body.last(),
        Some(Statement::ReturnStatement(_) | Statement::ThrowStatement(_))
    )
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
            match &a.body {
                ArrowFunctionBody::FunctionBody(b) => {
                    let Some(Statement::ReturnStatement(r)) = b.statements.last() else {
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
    let Expression::ConditionalExpression(c) = p.resolve(e) else {
        return false;
    };
    [&c.consequent, &c.alternate]
        .iter()
        .all(|part| match p.resolve(part) {
            Expression::StringLiteral(s) => s
                .value
                .as_str()
                .is_some_and(|v| v.is_empty() || v.starts_with('?')),
            Expression::TemplateLiteral(t) => t.quasis[0].value.raw.starts_with('?'),
            _ => false,
        })
}

fn path_hole<'a>(p: &Parsed<'a>, t: &'a TemplateLiteral<'a>) -> Option<&'a Expression<'a>> {
    for (i, q) in t.quasis.iter().enumerate() {
        let raw = q.value.raw.as_str();
        if raw.contains(['?', '#', '&']) || i == t.expressions.len() {
            if i == 0 || !(raw.is_empty() || raw.starts_with(['?', '&'])) {
                return None;
            }
            return Some(&t.expressions[i - 1]);
        }
        if let Expression::ConditionalExpression(c) = p.resolve(&t.expressions[i])
            && matches!(p.resolve(&c.consequent), Expression::StringLiteral(s) if s.value == "&")
            && matches!(p.resolve(&c.alternate), Expression::StringLiteral(s) if s.value == "?")
        {
            return i.checked_sub(1).map(|n| &t.expressions[n]);
        }
    }
    None
}
