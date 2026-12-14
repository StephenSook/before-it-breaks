use crate::{CallFacts, calls::name, parse::Parsed};
use crate::{Escape, Family, Issues, LoopKind, Total};
use bib_core::types::CallFactsLoopStops as Stop;
use oxc::{
    ast::{AstKind, ast::*},
    semantic::{NodeId, SymbolId},
    span::GetSpan,
};
use std::collections::{HashMap, HashSet};

#[derive(Clone, Debug, Eq, Hash, PartialEq)]
enum Value {
    Response,
    Body,
    Issues,
    Item(String),
    Total,
    Length,
}

struct Flow<'s, 'a> {
    p: &'s Parsed<'a>,
    f: &'s mut CallFacts,
    work: Vec<(NodeId, Value, bool)>,
    seen: HashSet<SymbolId>,
    returns: HashMap<NodeId, NodeId>,
    hazard: Hazard,
}

// A returned body or an interface can imply reads for repair purposes.
// Only an actual access on the tracked JSON binding is evidence here.
#[derive(Default)]
struct Hazard {
    total: Vec<NodeId>,
    named_length: Vec<NodeId>,
    token: bool,
    overwritten: bool,
}

// "issueCount" also names how many items the code processed on this page.
pub(crate) fn all_items(name: &str) -> bool {
    matches!(
        name,
        "total" | "count" | "totalIssues" | "found" | "totalCount" | "totalResults" | "totalFound"
    )
}

pub(crate) fn trace(p: &Parsed<'_>, root: NodeId, f: &mut CallFacts) -> Vec<NodeId> {
    walk(p, root, f, Value::Response, false)
}

pub(super) fn consumer(p: &Parsed<'_>, root: NodeId, f: &mut CallFacts) -> Vec<NodeId> {
    walk(p, root, f, Value::Body, true)
}

fn walk(
    p: &Parsed<'_>,
    root: NodeId,
    f: &mut CallFacts,
    value: Value,
    helper: bool,
) -> Vec<NodeId> {
    let mut walker = Flow {
        hazard: Hazard::default(),
        p,
        f,
        work: vec![(root, value, helper)],
        seen: HashSet::new(),
        returns: HashMap::new(),
    };
    let mut steps = 0;
    while let Some((id, value, helper)) = walker.work.pop() {
        steps += 1;
        if steps > 4096 {
            walker.unknown(id);
            break;
        }
        walker.step(id, value, helper);
    }
    let mut h = walker.hazard;
    if h.overwritten {
        return vec![];
    }
    if !h.token {
        h.total.extend(h.named_length);
    }
    h.total
}

impl<'a> Flow<'_, 'a> {
    fn unknown(&mut self, id: NodeId) {
        let line = self.p.line(self.p.sem.nodes().kind(id).span().start);
        self.f.unread.push(format!("{}:{line}", self.p.file.path));
    }
    fn item(&mut self) {
        self.f.reads.issues = Issues::Items;
    }
    fn fallback(&mut self, member: NodeId, key: &str) {
        let nodes = self.p.sem.nodes();
        if key == "ok"
            && let AstKind::IfStatement(test) = nodes.parent_kind(member)
            && test.alternate.is_none()
            && matches!(test.consequent, Statement::ReturnStatement(_))
            && let AstKind::FunctionBody(body) = nodes.parent_kind(test.node_id.get())
            && let Some([_, Statement::ReturnStatement(ret)]) = body
                .statements
                .windows(2)
                .find(|pair| pair[0].span() == test.span)
            && matches!(ret.argument.as_ref(),Some(Expression::ArrayExpression(a)) if a.elements.is_empty())
        {
            self.f.fallback_value = Some(self.p.src(ret.span).into());
            return;
        }
        let failed = match (key, nodes.parent_kind(member)) {
            ("ok", AstKind::UnaryExpression(e)) => e.operator.as_str() == "!",
            ("status", AstKind::BinaryExpression(e)) => {
                matches!(e.operator.as_str(), "==" | "===")
                    && matches!(&e.right, Expression::NumericLiteral(n) if (400.0..600.0).contains(&n.value))
            }
            _ => false,
        };
        if !failed {
            return;
        }
        let Some(AstKind::IfStatement(branch)) = nodes.ancestor_kinds(member).find(|k| {
            !matches!(
                k,
                AstKind::ParenthesizedExpression(_)
                    | AstKind::UnaryExpression(_)
                    | AstKind::LogicalExpression(_)
                    | AstKind::BinaryExpression(_)
            )
        }) else {
            return;
        };
        if !branch
            .test
            .span()
            .contains_inclusive(nodes.kind(member).span())
        {
            return;
        }
        let stmt = match &branch.consequent {
            Statement::BlockStatement(block) if block.body.len() == 1 => &block.body[0],
            other => other,
        };
        if let Statement::ReturnStatement(ret) = stmt
            && ret.argument.is_some()
        {
            // Keep the actual condition and return value, without guessing their meaning.
            self.f.fallback_value = Some(format!(
                "if ({}) {}",
                self.p.src(branch.test.span()),
                self.p.src(ret.span)
            ));
        }
    }

    fn property(&mut self, key: &str, v: Value, id: NodeId) -> Option<Value> {
        match v {
            Value::Response if key == "json" => Some(Value::Body),
            Value::Response if matches!(key, "ok" | "status" | "headers" | "statusText") => None,
            Value::Body => match key {
                "issues" => Some(Value::Issues),
                "values" if self.f.call.family == Family::WorkflowSearch => Some(Value::Issues),
                "total" => {
                    if self.f.already_moved.is_some() {
                        let nodes = self.p.sem.nodes();
                        let member = nodes.parent_id(id);
                        if matches!(nodes.parent_kind(member), AstKind::AssignmentExpression(a) if a.left.span() == nodes.kind(member).span())
                        {
                            self.hazard.overwritten = true;
                            return None;
                        }
                        self.hazard.total.push(member);
                    }
                    Some(Value::Total)
                }
                "nextPageToken" if self.f.already_moved.is_some() => {
                    self.hazard.token = true;
                    None
                }
                "startAt" => {
                    self.f.reads.start_at = true;
                    None
                }
                "maxResults" => {
                    self.f.reads.max_results = true;
                    None
                }
                "isLast" => {
                    self.f.reads.is_last = true;
                    None
                }
                "expand" => None,
                "names"
                | "schema"
                | "warningMessages"
                | "changelog"
                | "transitions"
                | "operations"
                | "editmeta"
                | "versionedRepresentations" => {
                    self.f.unread.push(format!("response.{key}"));
                    None
                }
                _ => {
                    self.unknown(id);
                    None
                }
            },
            Value::Issues if key == "length" => {
                if self.f.reads.issues == Issues::No {
                    self.f.reads.issues = Issues::Length;
                }
                Some(Value::Length)
            }
            Value::Issues if key.parse::<usize>().is_ok() => {
                self.item();
                Some(Value::Item(String::new()))
            }
            Value::Item(path) => Some(Value::Item(if path.is_empty() {
                key.to_string()
            } else {
                format!("{path}.{key}")
            })),
            _ => {
                self.unknown(id);
                None
            }
        }
    }
    fn bind(&mut self, b: &BindingPattern<'a>, v: Value, helper: bool) {
        match b {
            BindingPattern::BindingIdentifier(i) => {
                if let Some(s) = i.symbol_id.get()
                    && self.seen.insert(s)
                {
                    if self.p.sem.scoping().symbol_is_mutated(s) {
                        self.unknown(i.node_id.get());
                        if self.f.already_moved.is_some() {
                            return;
                        }
                    }
                    let mut used = false;
                    for reference in self
                        .p
                        .sem
                        .scoping()
                        .get_resolved_references(s)
                        .filter(|r| r.is_read())
                    {
                        used = true;
                        self.work.push((reference.node_id(), v.clone(), helper));
                    }
                    if !used && v == Value::Total {
                        self.total(Total::Number);
                    }
                }
            }
            BindingPattern::AssignmentPattern(a) => self.bind(&a.left, v, helper),
            BindingPattern::ObjectPattern(o) => {
                for k in &o.properties {
                    if let Some(key) = k.key.static_name() {
                        if let Some(value) = self.property(
                            key.as_str().unwrap_or_default(),
                            v.clone(),
                            k.node_id.get(),
                        ) {
                            self.bind(&k.value, value, helper);
                        }
                    } else {
                        self.unknown(k.node_id.get());
                    }
                }
                if o.rest.is_some() {
                    self.unknown(o.node_id.get());
                }
            }
            BindingPattern::ArrayPattern(a) if v == Value::Issues => {
                self.item();
                for e in a
                    .elements
                    .iter()
                    .filter_map(ArrayPatternElement::as_binding_pattern)
                {
                    self.bind(e, Value::Item(String::new()), helper);
                }
            }
            _ => self.f.unread.push("binding".into()),
        }
    }
    fn helper(&mut self, e: &'a Expression<'a>, index: usize, v: Value, used: bool, id: NodeId) {
        if matches!(v, Value::Body | Value::Response)
            && let Expression::Identifier(i) = e.get_inner_expression()
            && matches!(
                self.p.decl(i),
                Some(AstKind::ImportSpecifier(_) | AstKind::ImportDefaultSpecifier(_))
            )
        {
            self.f.unread.push("unresolved import".into());
        }
        let params = match self.p.resolve(e) {
            Expression::ArrowFunctionExpression(a) => Some(a.params.as_ref()),
            Expression::FunctionExpression(f) => Some(f.params.as_ref()),
            Expression::Identifier(i) if !used => match self.p.decl(i) {
                Some(AstKind::Function(f)) => Some(f.params.as_ref()),
                _ => None,
            },
            _ => None,
        };
        let named = matches!(e.get_inner_expression(), Expression::Identifier(_));
        if !(used && named)
            && let Some(param) = params.and_then(|p| p.items.get(index))
        {
            let nodes = self.p.sem.nodes();
            if let AstKind::CallExpression(c) = nodes.parent_kind(id)
                && c.callee.span() == e.span()
                && let Some(function) = nodes.ancestor_ids(param.node_id.get()).find(|n| {
                    matches!(
                        nodes.kind(*n),
                        AstKind::Function(_) | AstKind::ArrowFunctionExpression(_)
                    )
                })
            {
                self.returns.insert(function, c.node_id.get());
            }
            self.bind(&param.pattern, v, used || named);
        } else {
            self.unknown(id);
        }
    }
    fn total(&mut self, how: Total) {
        let current = self.f.reads.total;
        if current == Total::No || current == how {
            self.f.reads.total = how;
        } else if current != Total::GuardedFallback {
            self.f.reads.total = Total::Number;
        }
    }
    fn returned(&mut self, id: NodeId) {
        self.f.reads.body_escapes = Escape::Returned;
        let ty = self.p.sem.nodes().ancestor_kinds(id).find_map(|k| match k {
            AstKind::Function(f) => f.return_type.as_ref(),
            AstKind::ArrowFunctionExpression(f) => f.return_type.as_ref(),
            _ => None,
        });
        let Some(ty) = ty else {
            if self.f.r#as == crate::Identity::Unknown {
                self.unknown(id);
            } else {
                self.whole_page();
            }
            return;
        };
        let ty = self.p.src(ty.type_annotation.span());
        let ty = ty
            .strip_prefix("Promise<")
            .and_then(|s| s.strip_suffix('>'))
            .unwrap_or(ty);
        let Some(decl) = self.p.sem.nodes().iter().find_map(|n| match n.kind() {
            AstKind::TSInterfaceDeclaration(i) if i.id.name == ty && i.extends.is_empty() => {
                Some(i)
            }
            _ => None,
        }) else {
            self.unknown(id);
            return;
        };
        for member in &decl.body.body {
            if let TSSignature::TSPropertySignature(prop) = member
                && let Some(key) = prop.key.static_name()
            {
                match key.as_str().unwrap_or_default() {
                    "total" => self.total(Total::Number),
                    "startAt" => self.f.reads.start_at = true,
                    "maxResults" => self.f.reads.max_results = true,
                    "issues" => self.item(),
                    "expand" if prop.optional => {}
                    _ => {
                        self.f.unread.push("unknown return field".into());
                        self.unknown(id);
                    }
                }
            } else {
                self.unknown(id);
            }
        }
    }

    fn whole_page(&mut self) {
        self.f.reads.body_escapes = Escape::Returned;
        self.f.reads.start_at = true;
        self.f.reads.max_results = true;
        self.total(Total::Number);
        self.item();
    }

    fn step(&mut self, id: NodeId, v: Value, helper: bool) {
        let nodes = self.p.sem.nodes();
        let parent = nodes.parent_id(id);
        let kind = nodes.kind(parent);
        let span = nodes.kind(id).span();
        if matches!(
            kind,
            AstKind::ReturnStatement(_) | AstKind::ArrowFunctionExpression(_)
        ) && let Some(function) = nodes.ancestor_ids(id).find(|n| {
            matches!(
                nodes.kind(*n),
                AstKind::Function(_) | AstKind::ArrowFunctionExpression(_)
            )
        }) && let Some(&site) = self.returns.get(&function)
        {
            self.work.push((site, v, helper));
            return;
        }
        let mut pass = |value| self.work.push((parent, value, helper));
        match kind {
            AstKind::ParenthesizedExpression(_)
            | AstKind::ChainExpression(_)
            | AstKind::AwaitExpression(_)
            | AstKind::TSAsExpression(_)
            | AstKind::TSSatisfiesExpression(_)
            | AstKind::TSTypeAssertion(_)
            | AstKind::TSNonNullExpression(_) => pass(v),
            AstKind::VariableDeclarator(d) => self.bind(&d.id, v, helper),
            AstKind::AssignmentExpression(a)
                if v == Value::Body && self.f.r#loop.kind != LoopKind::None =>
            {
                if let AssignmentTarget::AssignmentTargetIdentifier(i) = &a.left
                    && a.operator.as_str() == "="
                    && let Some(s) = self.p.symbol(i)
                    && self.seen.insert(s)
                {
                    for reference in self.p.sem.scoping().get_resolved_references(s) {
                        if reference.node_id() != i.node_id.get() {
                            self.work.push((reference.node_id(), Value::Body, helper));
                        }
                    }
                } else {
                    self.unknown(id);
                }
            }
            _ if v == Value::Total => {
                let how = match kind {
                    AstKind::LogicalExpression(_) | AstKind::UnaryExpression(_) => {
                        Total::GuardedFallback
                    }
                    AstKind::ConditionalExpression(c)
                        if !c.test.span().contains_inclusive(span) =>
                    {
                        Total::GuardedFallback
                    }
                    AstKind::BinaryExpression(b)
                        if self.f.r#loop.kind == LoopKind::None
                            && matches!(
                                b.operator.as_str(),
                                "==" | "===" | "!=" | "!==" | "<" | ">" | "<=" | ">="
                            )
                            && (self.p.src(b.right.span()) == "0"
                                || self.p.src(b.left.span()) == "0") =>
                    {
                        Total::ZeroCheckOnly
                    }
                    AstKind::AssignmentExpression(a)
                        if let AssignmentTarget::AssignmentTargetIdentifier(i) = &a.left
                            && let Some(s) = self.p.symbol(i)
                            && let Some(enclosing) = nodes.ancestor_kinds(parent).find(|k| {
                                matches!(
                                    k,
                                    AstKind::WhileStatement(_)
                                        | AstKind::DoWhileStatement(_)
                                        | AstKind::ForStatement(_)
                                )
                            })
                            && self.p.sem.scoping().get_resolved_references(s).any(|r| {
                                nodes.kind(r.node_id()).span().start >= enclosing.span().end
                            }) =>
                    {
                        Total::Number
                    }
                    AstKind::BinaryExpression(_) | AstKind::AssignmentExpression(_)
                        if self.f.r#loop.kind != LoopKind::None =>
                    {
                        Total::LoopEndOnly
                    }
                    _ => Total::Number,
                };
                self.total(how);
            }
            _ if v == Value::Length => {
                if matches!(
                    kind,
                    AstKind::ReturnStatement(_) | AstKind::ArrowFunctionExpression(_)
                ) && let AstKind::IdentifierReference(i) = nodes.kind(id)
                    && all_items(i.name.as_str())
                {
                    self.hazard.named_length.push(id);
                }
                if let AstKind::ObjectProperty(k) = kind
                    && k.value.span() == span
                    && k.key
                        .static_name()
                        .is_some_and(|s| all_items(s.as_str().unwrap_or_default()))
                {
                    self.hazard.named_length.push(id);
                }
                if self.f.r#loop.kind != LoopKind::None
                    && let AstKind::BinaryExpression(b) = kind
                {
                    let stop = if self.p.src(b.right.span()) == "0" {
                        Stop::EmptyPage
                    } else if b.operator.as_str() == "<" {
                        Stop::ShortPage
                    } else {
                        return;
                    };
                    if !self.f.r#loop.stops.contains(&stop) {
                        self.f.r#loop.stops.push(stop);
                    }
                }
            }
            AstKind::StaticMemberExpression(m) if m.object.span() == span => {
                let key = m.property.name.as_str();
                if v == Value::Response && matches!(key, "ok" | "status") {
                    self.fallback(parent, key);
                }
                let call_id = nodes.parent_id(parent);
                if let AstKind::CallExpression(c) = nodes.kind(call_id)
                    && c.callee.span() == m.span
                {
                    match (&v, key) {
                        (Value::Response, "json") => self.work.push((call_id, Value::Body, helper)),
                        (Value::Response, "text") => {
                            if !nodes
                                .ancestor_kinds(call_id)
                                .any(|n| matches!(n, AstKind::ThrowStatement(_)))
                            {
                                self.whole_page();
                            }
                        }
                        (Value::Response, "then") => {
                            if let Some(cb) = c.arguments.first().and_then(Argument::as_expression)
                            {
                                self.helper(cb, 0, Value::Response, helper, id);
                            } else {
                                self.unknown(id);
                            }
                        }
                        (Value::Issues, "concat") => self.item(),
                        (
                            Value::Issues,
                            "map" | "forEach" | "filter" | "find" | "some" | "every" | "flatMap",
                        ) => {
                            self.item();
                            if let Some(cb) = c.arguments.first().and_then(Argument::as_expression)
                            {
                                self.helper(cb, 0, Value::Item(String::new()), helper, id);
                            } else {
                                self.unknown(id);
                            }
                        }
                        (Value::Item(s), _) if !s.is_empty() => {
                            self.f.reads.field_paths.push(s.clone())
                        }
                        _ => self.unknown(id),
                    }
                } else if let Some(value) = self.property(key, v, id) {
                    self.work.push((parent, value, helper));
                }
            }
            AstKind::ComputedMemberExpression(m) if m.object.span() == span => {
                let key = match self.p.resolve(&m.expression) {
                    Expression::StringLiteral(s) => s.value.as_str().unwrap_or_default(),
                    Expression::NumericLiteral(n) => self.p.src(n.span),
                    _ if matches!(&v, Value::Item(path) if path=="fields") => {
                        // The field name is dynamic. Preserve the entire fields object.
                        self.f.reads.field_paths.push("fields".into());
                        return;
                    }
                    _ if v == Value::Issues => {
                        self.item();
                        self.work.push((parent, Value::Item(String::new()), helper));
                        return;
                    }
                    _ => {
                        self.f.unread.push("unknown item key".into());
                        self.unknown(id);
                        return;
                    }
                };
                if let Some(value) = self.property(key, v, id) {
                    self.work.push((parent, value, helper));
                }
            }
            AstKind::CallExpression(c) if v == Value::Issues && name(&c.callee) == "concat" => {
                self.item()
            }
            AstKind::ForOfStatement(s) if v == Value::Issues => {
                self.item();
                if let ForStatementLeft::VariableDeclaration(d) = &s.left
                    && let Some(var) = d.declarations.first()
                {
                    self.bind(&var.id, Value::Item(String::new()), helper);
                } else {
                    self.unknown(id);
                }
            }
            AstKind::LogicalExpression(_) if matches!(v, Value::Issues | Value::Body) => pass(v),
            AstKind::ConditionalExpression(c) if c.test.span() != span => pass(v),
            AstKind::CallExpression(c)
                if c.callee.span() != span && !matches!(&v,Value::Item(s) if !s.is_empty()) =>
            {
                if name(&c.callee) == "stringify" {
                    self.f.reads.body_escapes = Escape::Stringified;
                    self.unknown(id);
                } else if let Some(i) = c.arguments.iter().position(|a| a.span() == span) {
                    self.helper(&c.callee, i, v, helper, id);
                } else {
                    self.unknown(id);
                }
            }
            AstKind::ReturnStatement(_) | AstKind::ArrowFunctionExpression(_)
                if v == Value::Body =>
            {
                self.returned(id)
            }
            AstKind::SpreadElement(_) if v == Value::Body => {
                self.f.reads.body_escapes = Escape::Spread;
                self.unknown(id);
            }
            _ => match v {
                Value::Item(s) if !s.is_empty() => self.f.reads.field_paths.push(s),
                Value::Issues | Value::Item(_) => self.item(),
                Value::Response if matches!(kind, AstKind::ExpressionStatement(_)) => {}
                _ => self.unknown(id),
            },
        }
    }
}
