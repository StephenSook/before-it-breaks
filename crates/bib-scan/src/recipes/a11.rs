//! Rebuild one offset page around the maker's own request function.
//! The caller supplies the client, route tag and options. Only the paging
//! state belongs to the helper. Never turn a response error into a page.
use super::*;

pub(crate) fn can_wrap(f: &CallFacts) -> bool {
    if f.call.family == Family::WorkflowSearch
        || (f.r#loop.kind != LoopKind::None
            && (f.call.family != Family::Search
                || f.call.which != Endpoint::Search
                || f.call.path != "/rest/api/3/search"
                || !matches!(
                    f.r#loop.kind,
                    LoopKind::While | LoopKind::Do | LoopKind::For
                )
                || f.reads.issues != Issues::Items
                || f.r#as == Identity::Unknown))
        || (f.params.max_results.value == Some(0.into())
            && (f.reads.issues != Issues::No
                || f.reads.body_escapes != Escape::No
                || f.reads.start_at
                || f.reads.max_results
                || !matches!(f.reads.total, Total::Number | Total::GuardedFallback)))
        || f.reads.is_last
        || matches!(
            f.fallback_value.as_deref(),
            Some("return [];" | "return []")
        )
        || f.params
            .expand
            .iter()
            .any(|x| matches!(x.as_str(), "schema" | "names"))
        || f.reads.total == Total::ZeroCheckOnly
    {
        return false;
    }
    // A dynamic item key or an extra interface member is a separate
    // uncertainty: rebuilding the page cannot prove the item contract.
    if f.unread.iter().any(|s| {
        matches!(
            s.as_str(),
            "unknown item key" | "unknown return field" | "unresolved import"
        )
    }) {
        return false;
    }
    !f.unread.is_empty()
        || f.params.max_results.value == Some(0.into())
        || f.reads.body_escapes != Escape::No
        || f.params.start_at.kind != StartKind::None
        || f.params.max_results.kind == MaxKind::FromCaller
        || f.call.method == Method::Post
        || f.reads.start_at
        || f.reads.max_results
        || (f.call.family == Family::Search
            && (f.params.fields.kind != FieldsKind::None
                || f.reads.field_paths.is_empty()
                || matches!(f.reads.total, Total::Number | Total::GuardedFallback)))
}

// The adapter rebuilds one page at a time. Leave all loop controls,
// error handling and caps in place. Never use an approximate loop bound.
fn offset<'a>(
    p: &Parsed<'a>,
    call: &'a CallExpression<'a>,
    arg: &'a Expression<'a>,
    post: bool,
) -> Option<&'a Expression<'a>> {
    let property = |obj: &'a Expression<'a>, key: &str| {
        let Expression::ObjectExpression(o) = p.resolve(obj) else {
            return None;
        };
        o.properties.iter().find_map(|prop| match prop {
            ObjectPropertyKind::ObjectProperty(k)
                if k.key.static_name().is_some_and(|s| s == key) =>
            {
                Some(&k.value)
            }
            _ => None,
        })
    };
    if post {
        let Expression::CallExpression(json) =
            property(call.arguments.get(1)?.as_expression()?, "body")?
        else {
            return None;
        };
        if p.src(json.callee.span()) != "JSON.stringify" {
            return None;
        }
        return property(json.arguments.first()?.as_expression()?, "startAt");
    }
    let t = match arg {
        Expression::TemplateLiteral(t) => t.as_ref(),
        Expression::TaggedTemplateExpression(t) => &t.quasi,
        _ => return None,
    };
    for (q, expr) in t.quasis.iter().zip(&t.expressions) {
        if q.value.raw.ends_with("?startAt=") || q.value.raw.ends_with("&startAt=") {
            return Some(expr);
        }
        if q.value.raw.ends_with('?')
            && let Expression::NewExpression(params) = p.resolve(expr)
            && calls::name(&params.callee) == "URLSearchParams"
        {
            return property(params.arguments.first()?.as_expression()?, "startAt");
        }
    }
    None
}

fn page_loop<'a>(
    p: &Parsed<'a>,
    call: &'a CallExpression<'a>,
    arg: &'a Expression<'a>,
    post: bool,
) -> Option<()> {
    let nodes = p.sem.nodes();
    let span = nodes
        .ancestor_kinds(call.node_id.get())
        .find_map(|k| match k {
            AstKind::WhileStatement(w) => Some(w.span),
            AstKind::DoWhileStatement(w) => Some(w.span),
            AstKind::ForStatement(w) => Some(w.span),
            _ => None,
        })?;
    let Expression::Identifier(i) = offset(p, call, arg, post)?.get_inner_expression() else {
        return None;
    };
    let AstKind::VariableDeclarator(d) = p.decl(i)? else {
        return None;
    };
    if d.span.end > span.start
        || !span.contains_inclusive(i.span)
        || !matches!(d.init, Some(Expression::NumericLiteral(ref n)) if n.value == 0.0)
    {
        return None;
    }
    let symbol = p.symbol(i)?;
    let mut advanced = false;
    for node in nodes.iter() {
        if !span.contains_inclusive(node.kind().span()) {
            continue;
        }
        match node.kind() {
            AstKind::AssignmentExpression(a)
                if let AssignmentTarget::AssignmentTargetIdentifier(id) = &a.left
                    && p.symbol(id) == Some(symbol) =>
            {
                let step = match (&a.right, a.operator.as_str()) {
                    (step, "+=") => step,
                    (Expression::BinaryExpression(b), "=")
                        if b.operator.as_str() == "+"
                            && matches!(&b.left, Expression::Identifier(prev) if p.symbol(prev) == Some(symbol)) =>
                    {
                        &b.right
                    }
                    _ => return None,
                };
                if advanced
                    || a.span.start <= call.span.end
                    || matches!(p.resolve(step), Expression::NumericLiteral(n) if n.value <= 0.0)
                {
                    return None;
                }
                advanced = true;
            }
            AstKind::CallExpression(other)
                if other.span != call.span
                    && matches!(
                        calls::name(&other.callee),
                        "requestJira"
                            | "requestConfluence"
                            | "requestBitbucket"
                            | "fetch"
                            | "post"
                            | "put"
                            | "patch"
                            | "delete"
                            | "set"
                    ) =>
            {
                return None;
            }
            _ => {}
        }
    }
    advanced.then_some(())
}

pub(super) fn rewrite(
    p: &Parsed<'_>,
    f: &CallFacts,
    level: Level,
    entry: &Entry,
) -> Option<String> {
    let call = edit::target(p, &f.id)?;
    let callee = p.src(call.callee.span());
    let arg = call
        .arguments
        .first()?
        .as_expression()?
        .get_inner_expression();
    let alias = matches!(arg, Expression::Identifier(_));
    if alias && (f.call.family != Family::Search || f.call.method != Method::Get) {
        return None;
    }
    let resolved = p.resolve(arg);
    let address = edit::literal_address(p, resolved, entry)?;
    let path = &address.text;
    if f.r#loop.kind != LoopKind::None {
        page_loop(p, call, resolved, f.call.method == Method::Post)?;
    }
    let (literal, tag) = match resolved {
        Expression::TaggedTemplateExpression(t)
            if p.src(t.tag.span()) == "route" || p.is_forge_route(&t.tag) =>
        {
            (p.src(t.quasi.span), p.src(t.tag.span()))
        }
        Expression::TemplateLiteral(_) | Expression::StringLiteral(_) => {
            (p.src(resolved.span()), "")
        }
        _ => return None,
    };
    if call.arguments.len() > 2
        || call.optional
        || p.sem
            .nodes()
            .ancestor_kinds(call.node_id.get())
            .any(|n| matches!(n, AstKind::CatchClause(_)))
    {
        return None;
    }
    let query = literal[1..literal.len() - 1]
        .split_once('?')
        .map_or("", |(_, s)| s);
    let post = f.call.method == Method::Post;
    let search = f.call.family == Family::Search;
    let cheap = level == Level::Cheap;
    let only_count = f.params.max_results.value == Some(0.into());
    // Only the path moves into a template. Quoted query text must stay quoted.
    let delimiter = literal.chars().next()?;
    if query.contains('#')
        || (post && !query.is_empty())
        || (delimiter != '`' && (path.contains("${") || path.contains(['`', '\\'])))
    {
        return None;
    }
    let src = &p.file.text;
    // The parser decodes escaped identifiers. Include references too,
    // so the new top-level function cannot capture a global.
    let used: std::collections::HashSet<_> = p
        .sem
        .nodes()
        .iter()
        .filter_map(|node| match node.kind() {
            AstKind::BindingIdentifier(i) => Some(i.name.as_str()),
            AstKind::IdentifierReference(i) => Some(i.name.as_str()),
            _ => None,
        })
        .collect();
    let name = (1..=used.len() + 1)
        .map(|i| {
            if i == 1 {
                "withOldShape".into()
            } else {
                format!("withOldShape{i}")
            }
        })
        .find(|s: &String| !used.contains(s.as_str()))?;
    let options = call
        .arguments
        .get(1)
        .map(|a| p.src(a.span()))
        .unwrap_or("{}");
    let typed = parse::source_type(p.file)?.is_typescript();
    let url = |target: &str| format!("{tag}`{target}`");
    let raw = if post || query.is_empty() {
        "''".to_owned()
    } else if alias {
        // Read the already evaluated query. Do not repeat any interpolation
        // or overwrite a route which another caller may still use.
        let value = if tag.is_empty() { "" } else { ".value" };
        format!("{}{value}.slice({})", p.src(arg.span()), entry.path.len())
    } else if tag.is_empty() {
        format!("{delimiter}?{query}{delimiter}")
    } else {
        format!("{tag}`?{query}`.value")
    };
    let page = if post {
        url(path)
    } else {
        url(&format!("{path}?${{pageQuery}}"))
    };
    let send = if post {
        format!("pageOptions => {callee}({page}, pageOptions)")
    } else {
        format!("(pageQuery, pageOptions) => {callee}({page}, pageOptions)")
    };
    let inputs = if post {
        options.to_owned()
    } else {
        let separator = call
            .arguments
            .get(1)
            .map(|o| p.src(Span::new(arg.span().end, o.span().start)))
            .unwrap_or(", ");
        format!("new URLSearchParams({raw}){separator}{options}")
    };
    let mut args = if only_count && cheap {
        String::new()
    } else {
        format!(",\n  {send}")
    };
    let mut signature=match (post,typed) {
        (true,true)=>"options: any, read: (options: any) => Promise<any>",
        (false,true)=>"query: URLSearchParams, options: any, read: (query: URLSearchParams, options: any) => Promise<any>",
        (true,false)=>"options, read",
        _=>"query, options, read",
    }.to_owned();
    if only_count && cheap {
        signature.truncate(signature.find(", read")?);
    }
    let mut count = String::new();
    if cheap {
        entry.count_call.as_ref()?;
        let jql = if search || f.params.jql.kind != JqlKind::None {
            Some("filter")
        } else {
            None
        };
        let (target, filter) = a5::approximate(path, f.call.which, jql)?;
        let route = url(&target);
        let request = if let Some(expr) = filter {
            format!(
                "{callee}({route}, {{ ...countOptions, method: 'POST', headers: {{ ...countOptions.headers, 'Content-Type': 'application/json' }}, body: JSON.stringify({{ jql: {expr} }}) }})"
            )
        } else {
            format!("{callee}({route}, countOptions)")
        };
        args.push_str(&format!(",\n  (filter, countOptions) => {request}"));
        signature.push_str(if typed {
            ", approximate: (jql: string, options: any) => Promise<any>"
        } else {
            ", approximate"
        });
        let filter = if post {
            "query.jql"
        } else {
            "query.get('jql') ?? ''"
        };
        count = if only_count {
            format!(
                "const first = await approximate({filter}, options);
  if (!first.ok) return first;
  const body = {{ total: (await first.json()).count }};"
            )
        } else {
            format!(
                "\n  const count = await approximate({filter}, options);\n  if (!count.ok) return count;\n  total = (await count.json()).count;"
            )
        };
    }
    let setup = if post {
        "const { startAt = 0, maxResults: requested = 50, validateQuery, ...query } = JSON.parse(options.body);
  if (Array.isArray(query.expand)) query.expand = query.expand.join(',');
  query.fields ??= ['*all'];"
    } else {
        "const startAt = Number(query.get('startAt') ?? 0);
  for (const key of ['startAt', 'validateQuery']) query.delete(key);"
    };
    let fields = if search && !post {
        "\n  if (!query.has('fields')) query.set('fields', '*all');"
    } else {
        ""
    };
    let size = if post {
        "Math.min(requested, 5000)"
    } else if search {
        "Math.min(Number(query.get('maxResults') ?? 50), 5000)"
    } else {
        "Math.max(1, Math.min(Number(query.get('maxResults') ?? 50), 5000))"
    };
    let ids = if post {
        "delete query.nextPageToken; query.fields = ['id']; query.maxResults = 5000;"
    } else {
        "query.delete('nextPageToken'); query.set('fields', 'id'); query.set('maxResults', '5000');"
    };
    let limit = if only_count {
        ids
    } else if post {
        "query.maxResults = Math.max(1, maxResults);"
    } else {
        "query.set('maxResults', String(Math.max(1, maxResults)));"
    };
    let read = if post {
        "read({ ...options, body: JSON.stringify(query) })"
    } else {
        "read(query, options)"
    };
    let token = if post {
        "query.nextPageToken = page.nextPageToken;"
    } else {
        "query.set('nextPageToken', page.nextPageToken);"
    };
    let stop = if cheap {
        " || issues.length >= maxResults"
    } else {
        ""
    };
    // A token from the maker's query may not work with different fields or a larger page.
    let (counting, restart) = if cheap || only_count {
        ("", String::new())
    } else {
        (
            ", counting = false",
            format!(
                "
    if (!counting && issues.length >= maxResults) {{
      {ids}
      counting = true; total = 0; seen.clear(); continue;
    }}"
            ),
        )
    };
    let doc = if search { "CHANGE-2046" } else { "CHANGE-3193" };
    let expand = if search {
        "page.expand ?? 'names,schema'"
    } else {
        "page.expand"
    };
    let types = if typed { ": any[]" } else { "" };
    let walk = if only_count && cheap {
        let setup = if post {
            "const query = JSON.parse(options.body);\n  "
        } else {
            ""
        };
        format!("{setup}{count}")
    } else {
        format!("{setup}{fields}
  const maxResults = {size};
  {limit}
  const issues{types} = [], seen = new Set();
  let first, expand, total = 0{counting};
  for (;;) {{
    const response = await {read};
    if (!response.ok) return response;
    const page = await response.json(), skip = Math.max(0, startAt - total);
    first ??= response; expand ??= {expand};
    issues.push(...page.issues.slice(skip, skip + maxResults - issues.length));
    total += page.issues.length;
    if (page.isLast{stop}) break;
    if (!page.nextPageToken || seen.has(page.nextPageToken)) throw new Error('Jira stopped before the last page');{restart}
    seen.add(page.nextPageToken); {token}
  }}{count}
  const body = {{ ...(issues.length && expand ? {{ expand }} : {{}}), startAt, maxResults, total, issues }};")
    };
    let helper=format!("
// Each skipped page costs another request. https://developer.atlassian.com/changelog/#{doc}
async function {name}({signature}) {{
  {walk}
  const {{ ok, status, statusText, headers }} = first;
  return {{ ok, status, statusText, headers, json: async () => body, text: async () => JSON.stringify(body) }};
}}
");
    let nl = edit::newline(src);
    let indent = src[..call.span.start as usize]
        .rsplit('\n')
        .next()?
        .chars()
        .take_while(|c| c.is_whitespace())
        .collect::<String>();
    // The original options can span many lines. Keep their bytes and indentation.
    let args = args.replace('\n', &format!("{nl}{indent}"));
    let tail = &src[call.arguments.last()?.span().end as usize..call.span.end as usize];
    let close = if tail.contains('\n') {
        format!("{nl}{indent})")
    } else {
        ")".to_owned()
    };
    let text = format!("{name}({inputs}{args}{close}");
    let end = src.len() as u32;
    edit::apply(
        src,
        vec![
            Edit {
                span: call.span,
                text,
            },
            Edit {
                span: Span::new(end, end),
                text: if src.ends_with('\n') {
                    helper.trim_start()
                } else {
                    &helper
                }
                .replace('\n', nl),
            },
        ],
    )
}
