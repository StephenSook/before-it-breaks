//! Edit a single literal POST body. Shared and computed bodies go through
//! the response adapter so the original expression runs exactly once.
use super::*;

pub(super) fn rewrite<'a>(
    p: &Parsed<'a>,
    call: &'a CallExpression<'a>,
    f: &CallFacts,
    level: Level,
    address: Edit,
) -> Option<String> {
    if f.call.family != Family::Search
        || f.r#loop.kind != LoopKind::None
        || f.reads.total != Total::No
        || f.reads.body_escapes != Escape::No
        || f.reads.issues == Issues::No
        || f.reads.start_at
        || f.reads.max_results
        || f.reads.is_last
        || !matches!(f.params.start_at.kind, StartKind::None | StartKind::Zero)
        || f.params.max_results.kind == MaxKind::FromCaller
    {
        return None;
    }
    let Expression::ObjectExpression(options) = call.arguments.get(1)?.as_expression()? else {
        return None;
    };
    let mut arg = None;
    for prop in &options.properties {
        let ObjectPropertyKind::ObjectProperty(k) = prop else {
            return None;
        };
        if k.key.static_name()? == "body" && arg.replace(&k.value).is_some() {
            return None;
        }
    }
    let Expression::CallExpression(json) = arg? else {
        return None;
    };
    if p.src(json.callee.span()) != "JSON.stringify" || json.arguments.len() != 1 {
        return None;
    }
    let Expression::ObjectExpression(payload) = json.arguments.first()?.as_expression()? else {
        return None;
    };
    let mut edits = vec![];
    let mut keys = std::collections::HashSet::new();
    let mut jql = None;
    for (index, prop) in payload.properties.iter().enumerate() {
        let ObjectPropertyKind::ObjectProperty(k) = prop else {
            return None;
        };
        let key = k.key.static_name()?;
        if !keys.insert(key.as_str()?.to_string()) {
            return None;
        }
        match key.as_str()? {
            "jql" => jql = Some(k.span.end),
            "nextPageToken" => return None,
            "startAt" | "validateQuery" => {
                let end = payload
                    .properties
                    .get(index + 1)
                    .map_or(k.span.end, |next| next.span().start);
                let tail = p.src(Span::new(k.span.end, end));
                if !matches!(tail.trim(), "," | "") {
                    return None;
                }
                edits.push(Edit {
                    span: Span::new(k.span.start, end),
                    text: String::new(),
                });
            }
            "expand" => {
                if let Expression::ArrayExpression(a) = &k.value {
                    let parts = a
                        .elements
                        .iter()
                        .map(|v| {
                            let Expression::StringLiteral(s) = v.as_expression()? else {
                                return None;
                            };
                            let value = s.value.as_str()?;
                            value
                                .chars()
                                .all(|c| c.is_ascii_alphanumeric())
                                .then_some(value)
                        })
                        .collect::<Option<Vec<_>>>()?;
                    edits.push(Edit {
                        span: a.span,
                        text: format!("'{}'", parts.join(",")),
                    });
                }
            }
            _ => {}
        }
    }
    let at = jql?;
    if !keys.contains("fields") {
        edits.push(Edit {
            span: Span::new(at, at),
            text: ", fields: ['*all']".into(),
        });
    }
    if level == Level::Fallback {
        let mut ctx = Context::new(p, call, f, &address)?;
        if p.sem.nodes().iter().any(|n| match n.kind() {
            AstKind::IdentifierReference(i) => matches!(i.name.as_str(), "more" | "last"),
            AstKind::BindingIdentifier(i) => matches!(i.name.as_str(), "more" | "last"),
            AstKind::CallExpression(c) if options.span.contains_inclusive(c.span) => {
                c.span != json.span
            }
            _ => false,
        }) {
            return None;
        }
        let local = |span: Span| {
            Span::new(
                span.start - options.span.start,
                span.end - options.span.start,
            )
        };
        let mut reuse: Vec<_> = edits
            .iter()
            .map(|e| Edit {
                span: local(e.span),
                text: e.text.clone(),
            })
            .collect();
        reuse.push(Edit {
            span: local(Span::new(at, at)),
            text: ", nextPageToken: last.nextPageToken".into(),
        });
        let raw = edit::apply(p.src(options.span), reuse)?;
        let opts = raw
            .lines()
            .enumerate()
            .map(|(i, s)| {
                if i == 0 {
                    s.to_string()
                } else {
                    format!("  {}", s.strip_prefix(ctx.indent).unwrap_or(s))
                }
            })
            .collect::<Vec<_>>()
            .join("\n");
        let request = format!("{}(route`{}`, {opts})", ctx.callee, address.text);
        a10::continuation(&mut ctx, &request);
        edits.extend(ctx.edits);
    }
    edits.push(address);
    edit::apply(&p.file.text, edits)
}
