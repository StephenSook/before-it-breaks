//! Tracing follows arbitrary arguments across callbacks. Require stronger
//! evidence here than in the original direct reader and its helper summaries.
use super::*;

fn source<'a>(p: &Parsed<'a>, expr: &'a Expression<'a>) -> Option<&'a str> {
    let Expression::Identifier(i) = p.resolve(expr) else {
        return package(p, expr);
    };
    let node = match p.decl(i) {
        Some(AstKind::ImportSpecifier(s)) => s.node_id.get(),
        Some(AstKind::ImportNamespaceSpecifier(s)) => s.node_id.get(),
        Some(AstKind::ImportDefaultSpecifier(s)) => s.node_id.get(),
        // Only use a global's name if there is no local binding.
        None => return Some(i.name.as_str()),
        _ => return None,
    };
    p.sem.nodes().ancestor_kinds(node).find_map(|k| match k {
        AstKind::ImportDeclaration(d) => d.source.value.as_str(),
        _ => None,
    })
}

fn trusted<'a>(p: &Parsed<'a>, receiver: &'a Expression<'a>, direct: &str) -> bool {
    if direct == "fetch" {
        return matches!(
            source(p, receiver),
            Some("globalThis" | "window" | "self" | "@forge/api")
        );
    }
    if let Expression::CallExpression(c) = p.resolve(receiver)
        && matches!(name(&c.callee), "create" | "extend" | "defaults")
        && let Some(m) = c.callee.get_member_expr()
    {
        // A relative path has a different meaning behind a configured prefix.
        // Only follow factories with no settings or a known empty object.
        return matches!(source(p, m.object()), Some("axios" | "got" | "request"))
            && (c.arguments.is_empty()
                || matches!(arg(&c.arguments, 0).map(|a| p.resolve(a)),
                Some(Expression::ObjectExpression(obj)) if obj.properties.is_empty()));
    }
    matches!(
        source(p, receiver),
        Some("axios" | "got" | "request" | "http" | "https" | "node:http" | "node:https" | "jira")
    )
}

pub(super) fn target<'a>(
    p: &Parsed<'a>,
    c: &'a CallExpression<'a>,
    direct: &str,
    receiver: Option<&'a Expression<'a>>,
    bindings: &Bindings,
) -> Option<(&'a Expression<'a>, String)> {
    if let Some(r) = receiver {
        if !trusted(p, r, direct) {
            return None;
        }
        // A named or namespace import can have any local name. The direct
        // reader's name heuristic need not recognize it for a trace.
        if matches!(direct, "get" | "post" | "put" | "patch" | "delete" | "del") {
            let first = arg(&c.arguments, 0)?;
            if base(p, first).is_some() || arg(&c.arguments, 1).and_then(|o| base(p, o)).is_some() {
                return None;
            }
            let target = property(p, first, &["url", "uri", "path"]).unwrap_or(first);
            let verb = if direct == "del" {
                "DELETE".into()
            } else {
                direct.to_ascii_uppercase()
            };
            return Some((target, verb));
        }
    } else if let Expression::CallExpression(factory) = p.resolve(&c.callee)
        && matches!(name(&factory.callee), "create" | "extend" | "defaults")
        && !trusted(p, &c.callee, direct)
    {
        return None;
    }
    let req = request_parts(p, c, direct, receiver, bindings)?;
    req.base.is_none().then_some((req.target, req.verb))
}
