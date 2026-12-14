//! Keep the existing page. Ask for its count only after reading that page.
use super::*;
use oxc::semantic::NodeId;

fn stable(p: &Parsed<'_>, value: &Expression<'_>) -> bool {
    match value {
        Expression::Identifier(i) => p
            .symbol(i)
            .is_some_and(|s| !p.sem.scoping().symbol_is_mutated(s)),
        Expression::NumericLiteral(_) | Expression::StringLiteral(_) => true,
        _ => false,
    }
}

fn property<'a>(value: &'a Expression<'a>, key: &str) -> Option<&'a Expression<'a>> {
    let Expression::ObjectExpression(o) = value else {
        return None;
    };
    let mut found = None;
    for prop in &o.properties {
        let ObjectPropertyKind::ObjectProperty(k) = prop else {
            return None;
        };
        if k.key.static_name()? == key && found.replace(&k.value).is_some() {
            return None;
        }
    }
    found
}

fn request(p: &Parsed<'_>, call: &CallExpression<'_>, f: &CallFacts) -> Option<String> {
    let arg = call.arguments.first()?.as_expression()?;
    let (tag, raw) = match arg {
        Expression::TaggedTemplateExpression(t) if p.src(t.tag.span()) == "route" => {
            ("route", &t.quasi)
        }
        Expression::TemplateLiteral(t) => ("", t.as_ref()),
        Expression::StringLiteral(s) => return count(p, call, f, "", p.src(s.span), false),
        _ => return None,
    };
    if raw.expressions.iter().any(|x| !stable(p, x)) {
        return None;
    }
    count(p, call, f, tag, p.src(raw.span), true)
}

fn count(
    p: &Parsed<'_>,
    call: &CallExpression<'_>,
    f: &CallFacts,
    tag: &str,
    raw: &str,
    template: bool,
) -> Option<String> {
    let literal = raw.get(1..raw.len() - 1)?;
    if literal.contains(['\\', '`', '#'])
        || (!template && literal.contains("${"))
        || !literal.starts_with("/rest/")
    {
        return None;
    }
    let (path, query) = literal.split_once('?').unwrap_or((literal, ""));
    let mut filter = None;
    if f.call.method == Method::Post {
        if !query.is_empty() {
            return None;
        }
        let body = property(call.arguments.get(1)?.as_expression()?, "body")?;
        let Expression::CallExpression(json) = body else {
            return None;
        };
        if p.src(json.callee.span()) != "JSON.stringify" || json.arguments.len() != 1 {
            return None;
        }
        let input = json.arguments.first()?.as_expression()?;
        let jql = property(input, "jql")?;
        if !stable(p, jql)
            || property(input, "nextPageToken").is_some()
            || property(input, "startAt").is_some()
            || property(input, "reconcileIssues").is_some()
        {
            return None;
        }
        filter = Some(p.src(jql.span()).to_owned());
    } else {
        for pair in query.split('&').filter(|s| !s.is_empty()) {
            let (key, value) = pair.split_once('=')?;
            match key {
                "fields" | "fieldsByKeys" | "maxResults" | "expand" | "properties" => {}
                "jql" if filter.is_none() => {
                    filter = Some(
                        if let Some(id) = value.strip_prefix("${").and_then(|s| s.strip_suffix('}'))
                        {
                            if id.contains(['{', '}']) {
                                return None;
                            }
                            if tag.is_empty() {
                                return None;
                            }
                            id.to_owned()
                        } else if value.contains("${")
                            || tag.is_empty() && f.call.family != Family::Search
                        {
                            return None;
                        } else {
                            format!(
                                "decodeURIComponent({})",
                                serde_json::to_string(&value.replace('+', " ")).ok()?
                            )
                        },
                    );
                }
                _ => return None,
            }
        }
    }
    let (address, body) = a5::approximate(path, f.call.which, filter.as_deref())?;
    let options = body.map(|value|format!(", {{ method: 'POST', headers: {{ 'Content-Type': 'application/json' }}, body: JSON.stringify({{ jql: {value} }}) }}")).unwrap_or_default();
    Some(format!(
        "{}({tag}`{address}`{options})",
        p.src(call.callee.span())
    ))
}

// Only insert between statements, in the block where the result was read.
fn after_json<'a>(p: &Parsed<'a>, root: NodeId) -> Option<&'a VariableDeclaration<'a>> {
    let nodes = p.sem.nodes();
    let declaration = |id| {
        nodes.ancestor_kinds(id).find(|a| {
            !matches!(
                a,
                AstKind::AwaitExpression(_)
                    | AstKind::TSAsExpression(_)
                    | AstKind::ParenthesizedExpression(_)
            )
        })
    };
    let AstKind::VariableDeclarator(res) = declaration(root)? else {
        return None;
    };
    let BindingPattern::BindingIdentifier(id) = &res.id else {
        return None;
    };
    for r in p.sem.scoping().get_resolved_references(id.symbol_id.get()?) {
        let AstKind::StaticMemberExpression(m) = nodes.parent_kind(r.node_id()) else {
            continue;
        };
        if m.property.name != "json" {
            continue;
        }
        let AstKind::CallExpression(c) = nodes.parent_kind(m.node_id.get()) else {
            return None;
        };
        let AstKind::VariableDeclarator(d) = declaration(c.node_id.get())? else {
            return None;
        };
        let AstKind::VariableDeclaration(stmt) = nodes.parent_kind(d.node_id.get()) else {
            return None;
        };
        let block = nodes.parent_id(stmt.node_id.get());
        if stmt.declarations.len() != 1
            || !matches!(
                nodes.kind(block),
                AstKind::FunctionBody(_) | AstKind::BlockStatement(_)
            )
            || nodes.parent_id(nodes.parent_id(res.node_id.get())) != block
        {
            return None;
        }
        return Some(stmt);
    }
    None
}

pub(super) fn rewrite(p: &Parsed<'_>, f: &CallFacts) -> Option<String> {
    use bib_core::types::CallFactsCaller as Caller;
    if matches!(f.caller, Caller::Fetch | Caller::Wrapper)
        || f.r#loop.kind != LoopKind::None
        || f.reads.body_escapes != Escape::No
    {
        return None;
    }
    let call = edit::target(p, &f.id)?;
    let root = call.node_id.get();
    let nodes = p.sem.nodes();
    let stmt = after_json(p, root)?;
    let at = stmt.span.end;
    let block = nodes.parent_id(stmt.node_id.get());
    let request = request(p, call, f)?;
    let reserved = |s: &str| matches!(s, "countResponse" | "listTotal");
    if nodes.iter().any(|n| match n.kind() {
        AstKind::IdentifierReference(i) => reserved(i.name.as_str()),
        AstKind::BindingIdentifier(i) => reserved(i.name.as_str()),
        _ => false,
    }) {
        return None;
    }
    let mut edits = Vec::new();
    for id in needs::trace(p, root, &mut f.clone()) {
        let mut span = nodes.kind(id).span();
        if span.start < at
            || !nodes.ancestor_ids(id).any(|n| n == block)
            || !matches!(
                nodes.kind(id),
                AstKind::StaticMemberExpression(_)
                    | AstKind::ComputedMemberExpression(_)
                    | AstKind::IdentifierReference(_)
                    | AstKind::ChainExpression(_)
                    | AstKind::ParenthesizedExpression(_)
            )
        {
            return None;
        }
        let mut text = "listTotal".to_owned();
        if let AstKind::LogicalExpression(l) = nodes.parent_kind(id)
            && l.left.span() == span
            && matches!(l.operator.as_str(), "??" | "||")
        {
            span = l.span;
        } else if let AstKind::ObjectProperty(k) = nodes.parent_kind(id)
            && k.shorthand
        {
            text = format!("{}: listTotal", p.src(span));
        }
        edits.push(Edit { span, text });
    }
    if edits.is_empty() {
        return None;
    }
    let nl = edit::newline(&p.file.text);
    let indent = p.file.text[..stmt.span.start as usize]
        .rsplit('\n')
        .next()?;
    let indent = if indent.trim().is_empty() { indent } else { "" };
    let line = format!("{nl}{indent}");
    edits.push(Edit {
        span: Span::new(at, at),
        text: format!(
            "{line}const countResponse = await {request};\
             {line}if (!countResponse.ok) throw new Error('Approximate count failed');\
             {line}const listTotal = (await countResponse.json()).count;\
             {line}if (!Number.isSafeInteger(listTotal) || listTotal < 0) throw new Error('Missing count');"
        ),
    });
    edit::apply(&p.file.text, edits)
}
