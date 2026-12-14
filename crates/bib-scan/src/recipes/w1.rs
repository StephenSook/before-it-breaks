//! Workflow search still uses offsets. Exclude project workflows and preserve
//! the nested id for a callback that reads the old workflow name.
use super::*;

pub(super) fn rewrite<'a>(
    p: &Parsed<'a>,
    call: &'a CallExpression<'a>,
    f: &CallFacts,
    mut address: Edit,
) -> Option<String> {
    if f.reads.body_escapes != Escape::No
        || !f.params.expand.is_empty()
        || f.reads
            .field_paths
            .iter()
            .any(|s| !matches!(s.as_str(), "id.name" | "id.entityId" | "description"))
    {
        return None;
    }
    let Expression::TaggedTemplateExpression(tag) = call.arguments.first()?.as_expression()? else {
        return None;
    };
    let raw = p.src(tag.quasi.span);
    if raw.contains('#') || p.src(tag.tag.span()) != "route" {
        return None;
    }
    if let Some((_, query)) = raw.trim_end_matches('`').split_once('?') {
        if query.split('&').any(|s| {
            !matches!(
                s.split_once('=').map(|(k, _)| k),
                Some("isActive" | "orderBy" | "startAt" | "maxResults")
            )
        }) {
            return None;
        }
        address.span.end += 1;
        address.text.push_str("?scope=GLOBAL&");
    } else {
        address.text.push_str("?scope=GLOBAL");
    }
    let mut edits = vec![address];
    if f.reads.issues != Issues::No {
        let nodes = p.sem.nodes();
        let mut decls = nodes.ancestor_kinds(call.node_id.get());
        let AstKind::VariableDeclarator(res) =
            decls.find(|k| matches!(k, AstKind::VariableDeclarator(_)))?
        else {
            return None;
        };
        let BindingPattern::BindingIdentifier(r) = &res.id else {
            return None;
        };
        let page = p
            .sem
            .scoping()
            .get_resolved_references(r.symbol_id.get()?)
            .find_map(|s| {
                let AstKind::StaticMemberExpression(m) = nodes.parent_kind(s.node_id()) else {
                    return None;
                };
                if m.property.name != "json" {
                    return None;
                }
                nodes.ancestor_kinds(s.node_id()).find_map(|n| match n {
                    AstKind::VariableDeclarator(v) => Some(v),
                    _ => None,
                })
            })?;
        let BindingPattern::BindingIdentifier(b) = &page.id else {
            return None;
        };
        for r in p.sem.scoping().get_resolved_references(b.symbol_id.get()?) {
            let AstKind::StaticMemberExpression(m) = nodes.parent_kind(r.node_id()) else {
                return None;
            };
            if m.property.name == "values" {
                let end = m.span.end;
                edits.push(Edit{span:Span::new(end,end),text:".map(({ id, name, description }) => ({ id: { name, entityId: id }, description }))".into()});
            }
        }
        if edits.len() == 1 {
            return None;
        }
    }
    edit::apply(&p.file.text, edits)
}
