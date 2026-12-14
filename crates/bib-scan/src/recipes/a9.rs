//! A retry can be removed only when the first read asks the same question.
use super::*;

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
