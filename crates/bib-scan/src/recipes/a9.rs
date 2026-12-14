//! A retry can be removed only when the first read asks the same question.
use super::*;

/// A search already moved to /jql can keep asking for the first page forever.
pub(super) fn partial<'a>(
    p: &Parsed<'a>,
    call: &'a CallExpression<'a>,
    f: &CallFacts,
) -> Option<String> {
    if f.call.method != Method::Get || f.reads.body_escapes != Escape::No || !f.reads.is_last {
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
    let index = body
        .statements
        .iter()
        .position(|s| s.span().contains_inclusive(call.span))?;
    let [.., init, flag] = &body.statements[..index] else {
        return None;
    };
    let Statement::WhileStatement(w) = &body.statements[index] else {
        return None;
    };
    let Statement::BlockStatement(block) = &w.body else {
        return None;
    };
    let [request, json, collect, stop] = block.body.as_slice() else {
        return None;
    };
    let page = a4::binding(json)?;
    let more = a4::binding(flag)?;
    let res = a4::binding(request)?;
    let indent = p.file.text[..request.span().start as usize]
        .rsplit('\n')
        .next()?;
    if !indent.trim().is_empty() {
        return None;
    }
    let (off, query) = a4::route(p, call, &f.call.path, indent, "  ")?;
    let size = f.params.max_results.value.as_ref()?;
    let code = |span| paging::compact(p.src(span));
    let Statement::ForOfStatement(items) = collect else {
        return None;
    };
    if code(init.span()) != format!("let{off}=0")
        || code(flag.span()) != format!("let{more}=true")
        || p.src(w.test.span()) != more
        || code(request.span()) != format!("const{res}=await{}", code(call.span))
        || !code(json.span()).starts_with(&format!("const{page}=(await{res}.json())as"))
        || p.src(items.right.span()) != format!("{page}.issues")
        || code(stop.span())
            != format!(
                "if({page}.isLast!==false||{page}.issues.length===0){more}=false;else{off}+={size}"
            )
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
            || (name == off
                && ![init.span(), query.span, stop.span()]
                    .iter()
                    .any(|s| s.contains_inclusive(span)))
        {
            return None;
        }
    }
    let nl = edit::newline(&p.file.text);
    let ty = if parse::source_type(p.file)?.is_typescript() {
        ": string | undefined"
    } else {
        ""
    };
    edit::apply(
        &p.file.text,
        vec![
            query,
            Edit {
                span: init.span(),
                text: format!("let nextPageToken{ty};"),
            },
            Edit {
                span: stop.span(),
                text: format!(
                    "if ({page}.isLast === false && !{page}.nextPageToken) throw new Error('Jira stopped before the last page');{nl}{indent}if ({page}.isLast !== false || !{page}.nextPageToken) {more} = false;{nl}{indent}else nextPageToken = {page}.nextPageToken;"
                ),
            },
        ],
    )
}

pub(super) fn retry(p: &Parsed<'_>, call: &CallExpression<'_>, address: &Edit) -> Option<Edit> {
    let nodes = p.sem.nodes();
    let mut expected = p.src(call.span).to_owned();
    expected.replace_range(
        (address.span.start - call.span.start) as usize
            ..(address.span.end - call.span.start) as usize,
        &address.text,
    );
    let ancestors = || nodes.ancestor_kinds(call.node_id.get());
    if let Some(handler) = ancestors().find_map(|a| match a {
        AstKind::CatchClause(c) => Some(c),
        _ => None,
    }) {
        let AstKind::TryStatement(attempt) = nodes.parent_kind(handler.node_id.get()) else {
            return None;
        };
        let [Statement::ReturnStatement(first)] = attempt.block.body.as_slice() else {
            return None;
        };
        let Statement::ReturnStatement(old) = handler.body.body.last()? else {
            return None;
        };
        let before = &handler.body.body[..handler.body.body.len() - 1];
        if !old.span.contains_inclusive(call.span)
            || before.iter().any(|s| !matches!(s,Statement::ExpressionStatement(e)
                if matches!(&e.expression,Expression::CallExpression(log) if p.src(log.callee.span())=="console.error")))
        {
            return None;
        }
        let error = handler.param.as_ref()?.pattern.get_identifier_name()?;
        if nodes.iter().any(|n| {
            old.span.contains_inclusive(n.kind().span())
                && matches!(n.kind(),AstKind::IdentifierReference(i) if i.name==error)
        }) {
            return None;
        }
        let mut migrated = p.src(old.span).to_string();
        migrated.replace_range(
            (call.span.start - old.span.start) as usize..(call.span.end - old.span.start) as usize,
            &expected,
        );
        if migrated != p.src(first.span) {
            return None;
        }
        return Some(Edit {
            span: old.span,
            text: format!(
                "throw {error}{}",
                if migrated.ends_with(';') { ";" } else { "" }
            ),
        });
    }
    let body = ancestors().find_map(|a| match a {
        AstKind::FunctionBody(b) => Some(b),
        _ => None,
    })?;
    let i = body
        .statements
        .iter()
        .position(|s| s.span().contains_inclusive(call.span))?;
    let [a, b, old, guard, empty] = body.statements.get(i.checked_sub(2)?..)? else {
        return None;
    };
    let (first, first_call) = read(p, a, b)?;
    let (second, second_call) = read(p, old, guard)?;
    if first_call != expected
        || second_call != p.src(call.span)
        || !matches!(p.src(empty.span()), "return [];" | "return []")
    {
        return None;
    }
    // Compare the whole success branch, changing only references to the response.
    if p.src(b.span())
        .replace(&format!("{first}."), &format!("{second}."))
        != p.src(guard.span())
    {
        return None;
    }
    let span = Span::new(old.span().start, empty.span().start);
    if p.src(span).contains("//") || p.src(span).contains("/*") {
        return None;
    }
    Some(Edit {
        span,
        text: String::new(),
    })
}

fn read<'a>(
    p: &Parsed<'a>,
    decl: &Statement<'a>,
    guard: &Statement<'a>,
) -> Option<(&'a str, &'a str)> {
    let Statement::VariableDeclaration(d) = decl else {
        return None;
    };
    let [var] = d.declarations.as_slice() else {
        return None;
    };
    let BindingPattern::BindingIdentifier(binding) = &var.id else {
        return None;
    };
    let name = p.src(var.id.span());
    if p.sem
        .scoping()
        .get_resolved_references(binding.symbol_id.get()?)
        .any(|r| {
            !guard
                .span()
                .contains_inclusive(p.sem.nodes().kind(r.node_id()).span())
        })
    {
        return None;
    }
    let Expression::AwaitExpression(init) = var.init.as_ref()? else {
        return None;
    };
    let Statement::IfStatement(test) = guard else {
        return None;
    };
    if test.alternate.is_some()
        || !matches!(test.consequent, Statement::ReturnStatement(_))
        || p.src(test.test.span()) != format!("{name}.ok")
    {
        return None;
    }
    Some((name, p.src(init.argument.span())))
}
