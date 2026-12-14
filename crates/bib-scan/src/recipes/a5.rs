//! Count-only reads. A zero test needs just one row. All other totals
//! come from the matching count route or from a walk of the same list.
use super::*;

pub(super) fn approximate(
    path: &str,
    which: Endpoint,
    jql: Option<&str>,
) -> Option<(String, Option<String>)> {
    if matches!(which, Endpoint::V1 | Endpoint::V2) {
        let query = jql.map(|s| format!("?jql=${{{s}}}")).unwrap_or_default();
        return Some((format!("{path}/approximate-count{query}"), None));
    }
    let filter = if which == Endpoint::Search {
        jql?.to_owned()
    } else {
        // Combining filters would require parsing JQL (including ORDER BY).
        if jql.is_some() {
            return None;
        }
        let key = match which {
            Endpoint::V3 | Endpoint::V6 => "parent",
            Endpoint::V5 | Endpoint::V8 => "sprint",
            _ => return None,
        };
        let id = path.split('/').nth_back(1)?;
        if matches!(which, Endpoint::V3 | Endpoint::V5) {
            let board = path.rsplitn(4, '/').nth(3)?;
            return Some((
                format!("{board}/issue/approximate-count?jql={key}%20%3D%20{id}"),
                None,
            ));
        }
        format!("`{key} = {id}`")
    };
    Some(("/rest/api/3/search/approximate-count".into(), Some(filter)))
}

pub(super) fn rewrite<'a>(
    p: &Parsed<'a>,
    call: &'a CallExpression<'a>,
    f: &CallFacts,
    level: Level,
    entry: &Entry,
    address: Edit,
) -> Option<(String, RecipeId)> {
    let zero = f.reads.total == Total::ZeroCheckOnly;
    if f.r#loop.kind != LoopKind::None
        || f.route != Route::RouteTag
        || f.reads.issues != Issues::No
        || f.reads.body_escapes != Escape::No
        || f.reads.start_at
        || f.reads.max_results
        || f.reads.is_last
        || !matches!(f.params.start_at.kind, StartKind::None | StartKind::Zero)
        || !matches!(
            f.reads.total,
            Total::Number | Total::GuardedFallback | Total::ZeroCheckOnly
        )
        || (zero && level == Level::Fallback)
    {
        return None;
    }
    let Expression::TaggedTemplateExpression(tag) = call.arguments.first()?.as_expression()? else {
        return None;
    };
    if calls::name(&tag.tag) != "route"
        || tag
            .quasi
            .expressions
            .iter()
            .any(|e| !matches!(e, Expression::Identifier(_) | Expression::NumericLiteral(_)))
    {
        return None;
    }
    let nodes = p.sem.nodes();
    let AstKind::AwaitExpression(a) = nodes.parent_kind(call.node_id.get()) else {
        return None;
    };
    let AstKind::VariableDeclarator(var) = nodes.parent_kind(a.node_id.get()) else {
        return None;
    };
    let BindingPattern::BindingIdentifier(res) = &var.id else {
        return None;
    };
    let AstKind::VariableDeclaration(first) = nodes.parent_kind(var.node_id.get()) else {
        return None;
    };
    let AstKind::FunctionBody(body) = nodes.parent_kind(first.node_id.get()) else {
        return None;
    };
    let i = body
        .statements
        .iter()
        .position(|s| s.span() == first.span)?;
    let [
        _,
        Statement::VariableDeclaration(second),
        Statement::ReturnStatement(ret),
    ] = &body.statements[i..]
    else {
        return None;
    };
    let [answer] = second.declarations.as_slice() else {
        return None;
    };
    if first.declarations.len() != 1
        || p.src(answer.init.as_ref()?.span()) != format!("await {}.json()", res.name)
        || p.sem
            .scoping()
            .get_resolved_references(res.symbol_id.get()?)
            .count()
            != 1
    {
        return None;
    }
    let value = ret.argument.as_ref()?;
    let span = value.span();
    let mut edits = vec![];
    let read = match &answer.id {
        BindingPattern::BindingIdentifier(b) => {
            let mut n = 0;
            for r in p.sem.scoping().get_resolved_references(b.symbol_id.get()?) {
                let AstKind::StaticMemberExpression(m) = nodes.parent_kind(r.node_id()) else {
                    return None;
                };
                if m.property.name != "total" || !span.contains_inclusive(m.span) {
                    return None;
                }
                edits.push(Edit {
                    span: m.span,
                    text: if zero {
                        format!("{}.issues.length", b.name)
                    } else {
                        format!("{}.count", b.name)
                    },
                });
                n += 1;
            }
            if n == 0 {
                return None;
            }
            format!("{}.total", b.name)
        }
        BindingPattern::ObjectPattern(o) if matches!(p.src(o.span), "{ total }" | "{total}") => {
            let BindingPattern::BindingIdentifier(b) = &o.properties.first()?.value else {
                return None;
            };
            for r in p.sem.scoping().get_resolved_references(b.symbol_id.get()?) {
                let use_span = nodes.kind(r.node_id()).span();
                if !span.contains_inclusive(use_span)
                    || matches!(nodes.parent_kind(r.node_id()), AstKind::ObjectProperty(_))
                {
                    return None;
                }
                edits.push(Edit {
                    span: use_span,
                    text: if zero { "issues.length" } else { "count" }.into(),
                });
            }
            edits.push(Edit {
                span: o.span,
                text: if zero { "{ issues }" } else { "{ count }" }.into(),
            });
            "total".into()
        }
        _ => return None,
    };
    let path = &address.text;
    let callee = p.src(call.callee.span());
    let raw = p.src(tag.quasi.span).strip_suffix('`')?;
    let post = f.call.method == Method::Post;
    let mut params = vec![];
    let mut query = None;
    let mut opts = "";
    if post {
        let options = call.arguments.get(1)?.as_expression()?;
        let Expression::ObjectExpression(obj) = options else {
            return None;
        };
        let body = obj.properties.iter().find_map(|prop| match prop {
            ObjectPropertyKind::ObjectProperty(k)
                if k.key.static_name().is_some_and(|n| n == "body") =>
            {
                Some(k)
            }
            _ => None,
        })?;
        let Expression::CallExpression(json) = &body.value else {
            return None;
        };
        let Expression::ObjectExpression(input) = json.arguments.first()?.as_expression()? else {
            return None;
        };
        let jql = input.properties.iter().find_map(|prop| match prop {
            ObjectPropertyKind::ObjectProperty(k)
                if k.key.static_name().is_some_and(|n| n == "jql") =>
            {
                Some(&k.value)
            }
            _ => None,
        })?;
        if p.src(json.callee.span()) != "JSON.stringify"
            || !matches!(
                jql,
                Expression::Identifier(_) | Expression::StringLiteral(_)
            )
        {
            return None;
        }
        query = Some(p.src(jql.span()));
        opts = p.src(options.span());
        if zero {
            edits.push(address);
            edits.push(Edit {
                span: input.span,
                text: format!("{{ jql: {}, maxResults: 1, fields: ['id'] }}", query?),
            });
            return Some((edit::apply(&p.file.text, edits)?, RecipeId::A6));
        }
    } else {
        if call.arguments.len() != 1 {
            return None;
        }
        for pair in raw.split_once('?')?.1.split('&') {
            let (key, val) = pair.split_once('=')?;
            match key {
                "maxResults" | "startAt" | "fields" => {}
                "jql" => {
                    query = Some(val.strip_prefix("${")?.strip_suffix('}')?);
                    params.push(pair);
                }
                _ => return None,
            }
        }
        if zero {
            edits.push(address);
            edits.push(Edit {
                span: Span::new(address_end(tag, raw)?, tag.quasi.span.end - 1),
                text: raw
                    .split_once('?')?
                    .1
                    .replace("maxResults=0", "maxResults=1"),
            });
            if !raw.contains("maxResults=0") {
                return None;
            }
            return Some((edit::apply(&p.file.text, edits)?, RecipeId::A6));
        }
    }
    let indent = p.file.text[..first.span.start as usize]
        .rsplit('\n')
        .next()?
        .chars()
        .take_while(|c| c.is_whitespace())
        .collect::<String>();
    let format_lines =
        |s: String| s.replace('\n', &format!("{}{indent}", edit::newline(&p.file.text)));
    let field = |q: &str| {
        if q == "jql" {
            "jql".to_string()
        } else {
            format!("jql: {q}")
        }
    };
    if level == Level::Cheap {
        entry.count_call.as_ref()?;
        let (url, filter) = approximate(path, f.call.which, query)?;
        let options = match filter {
            Some(q) if post => format!(
                ", {{ ...{opts}, body: JSON.stringify({{ {} }}) }}",
                field(&q)
            ),
            Some(q) => format!(
                ", {{\n  method: 'POST',\n  headers: {{ 'Content-Type': 'application/json' }},\n  body: JSON.stringify({{ {} }}),\n}}",
                field(&q)
            ),
            None => String::new(),
        };
        edits.push(Edit {
            span: call.span,
            text: format_lines(format!("{callee}(route`{url}`{options})")),
        });
    } else {
        let expr = p.src(span);
        let result = if expr == read || expr == format!("typeof {read} === 'number' ? {read} : 0") {
            "total".to_owned()
        } else {
            let mut output = expr.to_owned();
            edits.sort_by_key(|e| e.span.start);
            for edit in edits
                .iter()
                .rev()
                .filter(|e| span.contains_inclusive(e.span))
            {
                output.replace_range(
                    (edit.span.start - span.start) as usize..(edit.span.end - span.start) as usize,
                    "total",
                );
            }
            output
        };
        let semi = if p.src(ret.span).ends_with(';') {
            ";"
        } else {
            ""
        };
        let ty = if parse::source_type(p.file)?.is_typescript() {
            ": string | undefined"
        } else {
            ""
        };
        let request = if post {
            format!(
                "route`{path}`, {{ ...{opts}, body: JSON.stringify({{ {}, fields: ['id'], maxResults: 5000, nextPageToken: countToken }}) }}",
                field(query?)
            )
        } else {
            params.extend(["fields=id", "maxResults=5000"]);
            let url = format!("{path}?{}", params.join("&"));
            format!(
                "countToken\n    ? route`{url}&nextPageToken=${{countToken}}`\n    : route`{url}`"
            )
        };
        if nodes.iter().any(|n| {
            let AstKind::IdentifierReference(i) = n.kind() else {
                return false;
            };
            body.span.contains_inclusive(i.span)
                && (matches!(i.name.as_str(), "total" | "countToken")
                    || call.span.contains_inclusive(i.span)
                        && matches!(i.name.as_str(), "count" | "page"))
                && !edits.iter().any(|e| e.span.contains_inclusive(i.span))
        }) {
            return None;
        }
        let code=format!("// The new call has no total, so count every page.
let total = 0{semi}
let countToken{ty}{semi}
do {{
  const count = await {callee}({request}){semi}
  if (!count.ok) throw new Error(`Issue count failed: ${{count.status}}`){semi}
  const page = await count.json(){semi}
  total += page.issues.length{semi}
  countToken = page.isLast ? undefined : page.nextPageToken{semi}
  if (page.isLast === false && !countToken) throw new Error('Jira stopped before the last page'){semi}
}} while (countToken){semi}
return {result}{semi}");
        edits = vec![Edit {
            span: Span::new(first.span.start, ret.span.end),
            text: format_lines(code),
        }];
    }
    Some((edit::apply(&p.file.text, edits)?, RecipeId::A5))
}
fn address_end(tag: &TaggedTemplateExpression<'_>, raw: &str) -> Option<u32> {
    Some(tag.quasi.span.start + raw.find('?')? as u32 + 1)
}
