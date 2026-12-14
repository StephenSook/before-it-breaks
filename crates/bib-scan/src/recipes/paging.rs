//! A complete walk has one zero offset, one collection and one matching step.
//! Replace only those controls, preserving how the caller collects each row.
use super::*;

pub(super) fn compact(s: &str) -> String {
    s.trim_end_matches(';').split_whitespace().collect()
}

pub(super) fn rewrite<'a>(
    p: &Parsed<'a>,
    call: &'a CallExpression<'a>,
    f: &CallFacts,
    path: &str,
) -> Option<String> {
    if f.reads.body_escapes != Escape::No
        || f.reads.issues != Issues::Items
        || f.r#as == Identity::Unknown
        || f.fallback_value.is_some()
    {
        return None;
    }
    let body = p
        .sem
        .nodes()
        .ancestor_kinds(call.node_id.get())
        .find_map(|k| match k {
            AstKind::FunctionBody(b) => Some(b),
            _ => None,
        })?;
    let pos = body
        .statements
        .iter()
        .position(|s| s.span().contains_inclusive(call.span))?;
    let stmt = &body.statements[pos];
    let before = &body.statements[..pos];
    let code = |span| compact(p.src(span));
    let (block, test, first) = match stmt {
        Statement::WhileStatement(w) => (&w.body, code(w.test.span()), false),
        Statement::DoWhileStatement(w) => (&w.body, code(w.test.span()), true),
        Statement::ForStatement(w)
            if w.init.is_none() && w.update.is_none() && w.test.is_none() =>
        {
            (&w.body, "true".into(), false)
        }
        _ => return None,
    };
    let Statement::BlockStatement(block) = block else {
        return None;
    };
    let [request, json, rest @ ..] = block.body.as_slice() else {
        return None;
    };
    let res = a4::binding(request)?;
    if code(request.span()) != format!("const{res}=await{}", code(call.span)) {
        return None;
    }
    let page = if let Some(page) = a4::binding(json) {
        if code(json.span()) != format!("const{page}=await{res}.json()") {
            return None;
        }
        page
    } else {
        let Statement::ExpressionStatement(s) = json else {
            return None;
        };
        let Expression::AssignmentExpression(a) = &s.expression else {
            return None;
        };
        let page = p.src(a.left.span());
        if code(json.span()) != format!("{page}=await{res}.json()")
            || !before
                .iter()
                .any(|s| code(s.span()) == format!("let{page}"))
        {
            return None;
        }
        page
    };
    let nl = edit::newline(&p.file.text);
    let prefix = p.file.text[..request.span().start as usize]
        .rsplit('\n')
        .next()?;
    let indent = &prefix[..prefix.len() - prefix.trim_start().len()];
    let (off, mut route) = a4::route(p, call, path, indent, "  ")?;
    if f.call.family == Family::Search && f.params.fields.kind == FieldsKind::None {
        route.text = route
            .text
            .replace(&format!("{path}?"), &format!("{path}?fields=*all&"))
            .replace(&format!("{path}`"), &format!("{path}?fields=*all`"));
    }
    let init = before
        .iter()
        .find(|s| code(s.span()) == format!("let{off}=0"))?;
    let ty = if parse::source_type(p.file)?.is_typescript() {
        ": string | undefined"
    } else {
        ""
    };
    let mut edits = vec![
        route,
        Edit {
            span: init.span(),
            text: format!("let nextPageToken{ty};"),
        },
        Edit {
            span: Span::new(stmt.span().start, block.span.start),
            text: "do ".into(),
        },
        Edit {
            span: Span::new(block.span.end, stmt.span().end),
            text: " while (nextPageToken);".into(),
        },
    ];
    let limit = f
        .params
        .max_results
        .value
        .as_ref()
        .and_then(|n| n.as_u64())
        .unwrap_or(50);
    let len = format!("{page}.issues.length");
    let mut advance = false;
    let mut stop = None;
    let mut bound = None;
    let mut collected = false;
    for step in rest {
        let s = code(step.span());
        if !advance
            && [len.clone(), format!("{page}.maxResults"), limit.to_string()]
                .iter()
                .any(|n| s == format!("{off}+={n}") || s == format!("{off}={off}+{n}"))
        {
            let next = format!("{page}.nextPageToken");
            edits.push(Edit{span:step.span(),text:format!("if (!{page}.isLast && !{next}) throw new Error('Jira stopped before the last page');{nl}{indent}nextPageToken = {page}.isLast ? undefined : {next};")});
            advance = true;
        } else if let Statement::IfStatement(cond) = step {
            let then = code(cond.consequent.span());
            if stop.is_some()
                || cond.alternate.is_some()
                || !matches!(then.as_str(), "break" | "{break;}" | "{break}")
            {
                return None;
            }
            let check = code(cond.test.span());
            if !collected && check != format!("!{len}") && check != format!("{len}===0") {
                return None;
            }
            if !check.split("||").all(|t| {
                t == format!("{page}.isLast")
                    || t == format!("!{len}")
                    || t == format!("{len}===0")
                    || t == format!("{len}<{limit}")
                    || t == format!("{len}<{page}.maxResults")
                    || (collected
                        && (t == format!("{off}+{len}>={page}.total")
                            || (advance && t == format!("{off}>={page}.total"))))
            }) {
                return None;
            }
            stop = Some(step.span());
            edits.push(Edit {
                span: step.span(),
                text: String::new(),
            });
        } else if let Some(total) = s.strip_suffix(&format!("={page}.total")) {
            let initial = before.iter().find(|st| a4::binding(st) == Some(total))?;
            if bound.is_some()
                || !["0", "1", "Infinity"]
                    .iter()
                    .any(|v| code(initial.span()) == format!("let{total}={v}"))
                || (!first && code(initial.span()) == format!("let{total}=0"))
            {
                return None;
            }
            edits.push(Edit {
                span: initial.span(),
                text: format!("let {total} = 0;"),
            });
            edits.push(Edit {
                span: step.span(),
                text: format!("{total} += {len};"),
            });
            bound = Some(total.to_string());
        } else {
            if collected {
                return None;
            }
            let issues = format!("{page}.issues");
            let matches = before.iter().filter_map(a4::binding).any(|out| {
                if let Statement::ForOfStatement(it) = step {
                    let collect = match &it.body {
                        Statement::BlockStatement(b) if b.body.len() == 1 => &b.body[0],
                        other => other,
                    };
                    return code(it.right.span()) == issues
                        && code(collect.span()).starts_with(&format!("{out}.push("));
                }
                s == format!("{out}.push(...{issues})")
                    || s == format!("{out}={out}.concat({issues})")
                    || s == format!("{out}=[...{out},...{issues}]")
            });
            if !matches {
                return None;
            }
            collected = true;
        }
    }
    let end = bound.clone().unwrap_or_else(|| format!("{page}.total"));
    if !advance
        || !collected
        || !(if stop.is_some() {
            test == "true"
        } else {
            (first || bound.is_some()) && test == format!("{off}<{end}")
                || first
                    && (test == format!("!{page}.isLast")
                        || test == format!("{len}==={limit}")
                        || test == format!("{len}>0"))
        })
    {
        return None;
    }
    for n in p.sem.nodes().iter() {
        let span = n.kind().span();
        if !body.span.contains_inclusive(span) {
            continue;
        }
        let name = match n.kind() {
            AstKind::IdentifierReference(i) => i.name.as_str(),
            AstKind::BindingIdentifier(i) => i.name.as_str(),
            _ => continue,
        };
        if name == "nextPageToken"
            || ((name == off
                || (name == page && span.start >= stmt.span().end)
                || (bound.as_deref() == Some(name) && span.start < stmt.span().end))
                && !edits.iter().any(|e| e.span.contains_inclusive(span)))
        {
            return None;
        }
    }
    edit::apply(&p.file.text, edits)
}
