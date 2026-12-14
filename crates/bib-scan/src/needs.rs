//! Track request parameters and uses of a response by binding, never by spelling.
mod flow;
use crate::{calls::name, parse::Parsed, *};
use oxc::{
    ast::{AstKind, ast::*},
    span::GetSpan,
};

pub(crate) fn scopes(file: &SourceFile) -> Vec<String> {
    let mut permissions = false;
    let mut indent = None;
    let mut scopes = vec![];
    for line in file.text.lines() {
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
            if level > i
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

fn parameter(f: &mut CallFacts, key: &str, value: &str, source: &str) {
    let values = || value.split(',').map(|s| s.trim().to_string()).collect();
    let dynamic = source != "fixed";
    match key {
        "startAt" if dynamic => {
            f.params.start_at.kind = if f.r#loop.kind == "none" {
                "from-caller"
            } else {
                "moves-in-loop"
            }
            .into()
        }
        "startAt" | "maxResults" => {
            let arg = if key == "startAt" {
                &mut f.params.start_at
            } else {
                &mut f.params.max_results
            };
            if let Ok(n) = value.parse::<u32>() {
                if n == 0 && key == "startAt" {
                    arg.kind = "zero".into();
                } else {
                    arg.kind = "fixed".into();
                    arg.value = Some(n);
                }
            } else {
                arg.kind = "from-caller".into();
            }
        }
        "jql" => {
            f.params.jql.kind = source.into();
            let normalized = value
                .replace(['+'], " ")
                .replace("%20", " ")
                .to_ascii_lowercase();
            let bounded = if dynamic {
                "unknown"
            } else if normalized.trim().is_empty()
                || normalized.trim_start().starts_with("order by")
            {
                "no"
            } else {
                "yes"
            };
            f.params.jql.bounded = Some(bounded.into());
        }
        "fields" => {
            f.params.fields.kind = if dynamic { "built" } else { "fixed" }.into();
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
        Expression::StringLiteral(s) => (s.value.as_str().unwrap_or_default().to_string(), "fixed"),
        Expression::NumericLiteral(_) | Expression::BooleanLiteral(_) => {
            (p.src(e.span()).into(), "fixed")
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
                (v.join(","), "fixed")
            } else {
                (String::new(), "built")
            }
        }
        Expression::Identifier(_) => (p.src(e.span()).into(), "from-caller"),
        _ => (p.src(e.span()).into(), "built"),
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
            f.unread.push("query parameters".into());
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
                    "built"
                } else {
                    "fixed"
                },
            );
        }
    }
    if f.call.method == "POST" {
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
                    f.unread.push("request property".into());
                }
            }
        } else {
            f.unread.push("request body".into());
        }
    }
}

fn loop_facts(p: &Parsed<'_>, c: &CallExpression<'_>, f: &mut CallFacts) {
    let nodes = p.sem.nodes();
    for a in nodes.ancestor_kinds(c.node_id.get()) {
        let kind = match a {
            AstKind::WhileStatement(_) => "while",
            AstKind::DoWhileStatement(_) => "do",
            AstKind::ForStatement(_) | AstKind::ForOfStatement(_) => "for",
            AstKind::CallExpression(call) if matches!(name(&call.callee), "all" | "allSettled") => {
                "parallel"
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
                "recursion"
            }
            _ => continue,
        };
        f.r#loop.kind = kind.into();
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
                    f.r#loop.cap = Some(limit.value as u32);
                }
            }
        }
        break;
    }
}

pub(crate) fn analyze(p: &Parsed<'_>, c: &CallExpression<'_>, query: &str, f: &mut CallFacts) {
    loop_facts(p, c, f);
    params(p, c, query, f);
    flow::trace(p, c.node_id.get(), f);
    if f.r#loop.kind != "none" {
        if f.reads.total == "loop-end-only" {
            f.r#loop.stops.insert(0, "total".into());
        }
        if f.reads.is_last {
            f.r#loop.stops.push("isLast".into());
        }
        if f.r#loop.cap.is_some() {
            f.r#loop.stops.push("cap".into());
        }
    }
    f.reads.field_paths.sort();
    f.reads.field_paths.dedup();
    f.unread.sort();
    f.unread.dedup();
}
