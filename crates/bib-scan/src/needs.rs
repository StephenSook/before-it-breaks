//! Track request parameters and uses of a response by binding, never by spelling.
mod flow;
use crate::{calls::name, parse::Parsed, *};
use bib_core::types::CallFactsLoopStops as Stop;
pub(crate) use flow::trace;
use oxc::{
    ast::{AstKind, ast::*},
    span::GetSpan,
};

pub(crate) fn scopes(file: &SourceFile) -> Vec<String> {
    let mut permissions = false;
    let mut indent = None;
    let mut scopes = vec![];
    for line in file.text.trim_start_matches('\u{feff}').lines() {
        let text = line.split('#').next().unwrap_or("").trim();
        if text.is_empty() {
            continue;
        }
        let level = line.len() - line.trim_start().len();
        if level == 0 {
            permissions = text == "permissions:";
            indent = None;
        }
        if !permissions {
            continue;
        }
        if let Some(values) = text.strip_prefix("scopes:") {
            indent = Some(level);
            scopes.extend(
                values
                    .trim()
                    .trim_matches(['[', ']'])
                    .split(',')
                    .map(|s| s.trim().trim_matches(['\'', '"']).to_string())
                    .filter(|s| !s.is_empty()),
            );
        } else if let Some(i) = indent {
            if level >= i
                && let Some(s) = text.strip_prefix("- ")
            {
                scopes.push(s.trim().trim_matches(['\'', '"']).to_string());
            } else if level <= i {
                indent = None;
            }
        }
    }
    scopes
}

fn object_value<'a>(obj: &'a Expression<'a>, key: &str) -> Option<&'a Expression<'a>> {
    let Expression::ObjectExpression(o) = obj else {
        return None;
    };
    o.properties.iter().find_map(|k| match k {
        ObjectPropertyKind::ObjectProperty(p) if p.key.static_name().is_some_and(|s| s == key) => {
            Some(&p.value)
        }
        _ => None,
    })
}

fn parameter(f: &mut CallFacts, key: &str, value: &str, source: JqlKind) {
    let values = || value.split(',').map(|s| s.trim().to_string()).collect();
    let dynamic = source != JqlKind::Fixed;
    match key {
        "startAt" => {
            let arg = &mut f.params.start_at;
            arg.kind = match value.parse::<u32>() {
                _ if dynamic && f.r#loop.kind != LoopKind::None => StartKind::MovesInLoop,
                Ok(0) => StartKind::Zero,
                Ok(n) => {
                    arg.value = Some(n.into());
                    StartKind::Fixed
                }
                Err(_) => StartKind::FromCaller,
            };
        }
        "maxResults" => {
            let arg = &mut f.params.max_results;
            if let Ok(n) = value.parse::<u32>() {
                arg.kind = MaxKind::Fixed;
                arg.value = Some(n.into());
            } else {
                arg.kind = MaxKind::FromCaller;
            }
        }
        "jql" => {
            f.params.jql.kind = source;
            let normalized = value
                .replace(['+'], " ")
                .replace("%20", " ")
                .to_ascii_lowercase();
            let bounded = if dynamic {
                Bounded::Unknown
            } else if normalized.trim().is_empty()
                || normalized.trim_start().starts_with("order by")
            {
                Bounded::No
            } else {
                Bounded::Yes
            };
            f.params.jql.bounded = bounded;
        }
        "fields" => {
            f.params.fields.kind = if dynamic {
                FieldsKind::Built
            } else {
                FieldsKind::Fixed
            };
            f.params.fields.names = (!dynamic).then(values);
        }
        "properties" => f.params.properties = Some(values()),
        "validateQuery" => f.params.validate_query = Some(value.into()),
        "expand" => f.params.expand = values(),
        _ => {}
    }
}

fn from_expr(p: &Parsed<'_>, f: &mut CallFacts, k: &str, e: &Expression<'_>) {
    let e = p.resolve(e);
    let (value, source) = match e {
        Expression::StringLiteral(s) => (
            s.value.as_str().unwrap_or_default().to_string(),
            JqlKind::Fixed,
        ),
        Expression::NumericLiteral(_) | Expression::BooleanLiteral(_) => {
            (p.src(e.span()).into(), JqlKind::Fixed)
        }
        Expression::ArrayExpression(a) => {
            let strings: Option<Vec<_>> = a
                .elements
                .iter()
                .map(|x| match x {
                    ArrayExpressionElement::StringLiteral(s) => s.value.as_str(),
                    _ => None,
                })
                .collect();
            if let Some(v) = strings {
                (v.join(","), JqlKind::Fixed)
            } else {
                (String::new(), JqlKind::Built)
            }
        }
        Expression::Identifier(_) => (p.src(e.span()).into(), JqlKind::FromCaller),
        _ => (p.src(e.span()).into(), JqlKind::Built),
    };
    parameter(f, k, &value, source);
}

fn params(p: &Parsed<'_>, c: &CallExpression<'_>, query: &str, f: &mut CallFacts) {
    let route = c
        .arguments
        .first()
        .and_then(Argument::as_expression)
        .map(|a| p.resolve(a));
    let t = match route {
        Some(Expression::TaggedTemplateExpression(t)) => Some(&t.quasi),
        Some(Expression::TemplateLiteral(t)) => Some(t.as_ref()),
        _ => None,
    };
    for pair in query.split('&').filter(|s| !s.is_empty()) {
        let Some((key, value)) = pair.split_once('=') else {
            if pair.contains('{') {
                f.params.jql.kind = JqlKind::Built;
                f.params.fields.kind = FieldsKind::Built;
                f.params.max_results.kind = MaxKind::FromCaller;
            } else {
                f.unread.push("query parameters".into());
            }
            continue;
        };
        if let Some(n) = value.strip_prefix('{').and_then(|x| x.strip_suffix('}'))
            && let Some(e) = t.and_then(|t| t.expressions.iter().find(|x| p.src(x.span()) == n))
        {
            from_expr(p, f, key, e);
        } else {
            parameter(
                f,
                key,
                value,
                if value.contains('{') {
                    JqlKind::Built
                } else {
                    JqlKind::Fixed
                },
            );
        }
    }
    if f.call.method == Method::Post {
        if let Some(Expression::CallExpression(json)) = c
            .arguments
            .get(1)
            .and_then(Argument::as_expression)
            .and_then(|x| object_value(p.resolve(x), "body"))
            && name(&json.callee) == "stringify"
            && let Some(arg) = json.arguments.first().and_then(Argument::as_expression)
            && let Expression::ObjectExpression(o) = p.resolve(arg)
        {
            for property in &o.properties {
                if let ObjectPropertyKind::ObjectProperty(k) = property
                    && let Some(key) = k.key.static_name()
                {
                    from_expr(p, f, key.as_str().unwrap_or_default(), &k.value);
                } else {
                    f.params.jql.kind = JqlKind::Built;
                }
            }
        } else {
            f.params.jql.kind = JqlKind::Built;
            f.params.max_results.kind = MaxKind::FromCaller;
        }
    }
}

fn loop_facts(p: &Parsed<'_>, c: &CallExpression<'_>, f: &mut CallFacts) {
    let nodes = p.sem.nodes();
    for a in nodes.ancestor_kinds(c.node_id.get()) {
        let kind = match a {
            AstKind::WhileStatement(_) => LoopKind::While,
            AstKind::DoWhileStatement(_) => LoopKind::Do,
            AstKind::ForStatement(_) | AstKind::ForOfStatement(_) => LoopKind::For,
            AstKind::CallExpression(call) if matches!(name(&call.callee), "all" | "allSettled") => {
                LoopKind::Parallel
            }
            AstKind::VariableDeclarator(v)
                if matches!(v.init, Some(Expression::ArrowFunctionExpression(_)))
                    && let BindingPattern::BindingIdentifier(b) = &v.id
                    && let Some(s) = b.symbol_id.get()
                    && p.sem
                        .scoping()
                        .get_resolved_references(s)
                        .any(|x| v.span.contains_inclusive(nodes.kind(x.node_id()).span())) =>
            {
                LoopKind::Recursion
            }
            _ => continue,
        };
        f.r#loop.kind = kind;
        if let Some(span) = match a {
            AstKind::WhileStatement(v) => Some(v.span),
            AstKind::DoWhileStatement(v) => Some(v.span),
            AstKind::ForStatement(v) => Some(v.span),
            _ => None,
        } {
            for n in nodes.iter() {
                if let AstKind::BinaryExpression(b) = n.kind()
                    && span.contains_inclusive(b.span)
                    && matches!(b.operator.as_str(), ">=" | ">")
                    && let Expression::NumericLiteral(limit) = p.resolve(&b.right)
                    && limit.value > 0.0
                    && matches!(b.left, Expression::Identifier(_))
                {
                    f.r#loop.cap = Some(limit.value as u64);
                }
            }
        }
        break;
    }
}

pub(crate) fn analyze(
    p: &Parsed<'_>,
    c: &CallExpression<'_>,
    query: &str,
    f: &mut CallFacts,
    json: bool,
) -> bool {
    loop_facts(p, c, f);
    params(p, c, query, f);
    let missing = if json {
        flow::consumer(p, c.node_id.get(), f)
    } else {
        flow::trace(p, c.node_id.get(), f)
    };
    if f.r#loop.kind != LoopKind::None {
        if f.reads.total == Total::LoopEndOnly {
            f.r#loop.stops.insert(0, Stop::Total);
        }
        if f.reads.is_last {
            f.r#loop.stops.push(Stop::IsLast);
        }
        if f.r#loop.cap.is_some() {
            f.r#loop.stops.push(Stop::Cap);
        }
    }
    normalize(f);
    !missing.is_empty()
}

fn normalize(f: &mut CallFacts) {
    f.reads.field_paths.sort();
    f.reads.field_paths.dedup();
    f.unread.sort();
    f.unread.dedup();
}

pub(crate) fn imported<'a, 'f>(
    p: &Parsed<'a>,
    files: &'f [SourceFile],
    i: &IdentifierReference<'_>,
) -> Option<(&'f str, &'a str)> {
    let AstKind::ImportSpecifier(spec) = p.decl(i)? else {
        return None;
    };
    let source = p
        .sem
        .nodes()
        .ancestor_kinds(spec.node_id.get())
        .find_map(|n| match n {
            AstKind::ImportDeclaration(d) => d.source.value.as_str(),
            _ => None,
        })?;
    let (_, path) = to_js::resolve(files, &p.file.path, source)?;
    Some((path, spec.imported.name().as_str()))
}

// One named import can reveal a read. It cannot prove the entire return contract,
// so keep the unresolved return in unread even if this consumer uses one field.
pub(crate) fn consumers(files: &[SourceFile], report: &mut ScanReport) {
    let mut producers = std::collections::HashMap::new();
    for (index, f) in report.calls.iter().enumerate() {
        if f.reads.body_escapes == Escape::Returned
            && !f.unread.is_empty()
            && let Some(entry) = report.entries.get(&f.id)
            && entry.exported
        {
            producers
                .entry((entry.file.as_str(), entry.r#fn.as_str()))
                .or_insert_with(Vec::new)
                .push(index);
        }
    }
    if producers.is_empty() {
        return;
    }
    let mut sources: Vec<_> = files
        .iter()
        .filter(|file| !report.skipped.iter().any(|s| s.path == file.path))
        .collect();
    sources.sort_by_key(|f| (&f.path, &f.text));
    for file in sources {
        parse::with_file(file, |p| {
            if p.is_test() {
                return;
            }
            for node in p.sem.nodes().iter() {
                if let AstKind::CallExpression(c) = node.kind()
                    && let Expression::Identifier(i) = c.callee.get_inner_expression()
                    && let Some(target) = imported(p, files, i)
                    && let Some(indices) = producers.get(&target)
                {
                    for &index in indices {
                        flow::consumer(p, node.id(), &mut report.calls[index]);
                    }
                }
            }
        });
    }
    for indices in producers.values() {
        for &index in indices {
            normalize(&mut report.calls[index]);
        }
    }
}
