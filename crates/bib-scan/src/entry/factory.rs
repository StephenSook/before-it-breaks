//! Only promote a local function when the module binding returns that exact function.
use super::{Input, Kind, module_binding};
use crate::parse::Parsed;
use bib_core::types::EntryPointFactory as FactoryArg;
use oxc::{
    ast::{AstKind, ast::*},
    semantic::{NodeId, SymbolId},
    span::{GetSpan, Span},
};

fn returned<'a>(outer: AstKind<'a>) -> Option<&'a Expression<'a>> {
    let body = match outer {
        AstKind::Function(f) => f.body.as_deref()?,
        AstKind::ArrowFunctionExpression(a) => match &a.body {
            ArrowFunctionBody::FunctionBody(b) => b,
            expr => return expr.as_expression(),
        },
        _ => return None,
    };
    let (Statement::ReturnStatement(ret), setup) = body.statements.split_last()? else {
        return None;
    };
    if !setup.iter().all(|s| {
        matches!(
            s,
            Statement::VariableDeclaration(_) | Statement::FunctionDeclaration(_)
        )
    }) {
        return None;
    }
    ret.argument.as_ref()
}

pub(super) fn returns(p: &Parsed<'_>, outer: NodeId, inner: NodeId) -> bool {
    let nodes = p.sem.nodes();
    let Some(expr) = returned(nodes.kind(outer)) else {
        return false;
    };
    let target = p.resolve(expr);
    if let Expression::Identifier(i) = target {
        // A local function declaration, as opposed to a variable holding an arrow.
        return matches!(p.decl(i), Some(AstKind::Function(f)) if f.node_id.get() == inner)
            && p.symbol(i)
                .is_some_and(|s| !p.sem.scoping().symbol_is_mutated(s));
    }
    target.span() == nodes.kind(inner).span()
}

fn allowed_reference(p: &Parsed<'_>, factory: Span, id: &IdentifierReference<'_>) -> bool {
    let scope = p.sem.scoping();
    let Some(reference) = id.reference_id.get() else {
        return false;
    };
    let reference = scope.get_reference(reference);
    if reference.flags().is_type_only() {
        return true;
    }
    let Some(symbol) = reference.symbol_id() else {
        // A snippet may omit the Forge imports. The box still needs real bindings.
        return matches!(
            id.name.as_str(),
            "api" | "route" | "requestJira" | "undefined"
        );
    };
    if factory.contains_inclusive(scope.symbol_span(symbol)) {
        return true;
    }
    matches!(p.sem.nodes().parent_kind(scope.symbol_declaration(symbol)),
        AstKind::ImportDeclaration(d) if matches!(d.source.value.as_str(), Some("@forge/api" | "@forge/bridge")))
}

// A module variable can affect the answer even if it isn't in the URL.
fn self_contained(p: &Parsed<'_>, factory: Span) -> bool {
    p.sem.nodes().iter().all(|n| match n.kind() {
        AstKind::IdentifierReference(id) if factory.contains_inclusive(id.span) => {
            allowed_reference(p, factory, id)
        }
        AstKind::ThisExpression(t) => !factory.contains_inclusive(t.span),
        _ => true,
    })
}

// The label may be unused or returned as data. It cannot select a branch or build a request.
fn label_only(p: &Parsed<'_>, symbol: SymbolId, inner: NodeId) -> bool {
    let nodes = p.sem.nodes();
    p.sem.scoping().get_resolved_references(symbol).all(|r| {
        let mut parents = nodes.ancestors(r.node_id());
        let mut next = || parents.next().map(|n| n.kind());
        matches!(next(), Some(AstKind::ObjectProperty(prop)) if prop.key.static_name().is_some())
            && matches!(next(), Some(AstKind::ObjectExpression(_)))
            && matches!(next(), Some(AstKind::ReturnStatement(_)))
            && parents
                .find(|n| n.kind().is_function_like())
                .is_some_and(|n| n.id() == inner)
    })
}

// Compare the literal path on both sides of the hole with the catalogue. An
// identifier called "id" elsewhere in a path or query tells us nothing.
fn address<'a>(
    p: &Parsed<'a>,
    call: &'a CallExpression<'a>,
    path: &str,
) -> Option<(Kind, SymbolId, Option<SymbolId>)> {
    let arg = call.arguments.first()?.as_expression()?;
    let template = match p.resolve(arg) {
        Expression::TaggedTemplateExpression(t) if t.tag.is_specific_id("route") => &t.quasi,
        Expression::TemplateLiteral(t) => t.as_ref(),
        _ => return None,
    };
    let (before, rest) = path.split_once('{')?;
    let (key, after) = rest.split_once('}')?;
    let kind = match key {
        "boardId" => Kind::Board,
        "sprintId" => Kind::Sprint,
        _ => return None,
    };
    let parts = &template.quasis;
    let tail = parts.get(1)?.value.raw.as_str();
    let (suffix, query) = tail.split_once('?').unwrap_or((tail, ""));
    if parts[0].value.raw != before || suffix != after || after.contains('{') {
        return None;
    }
    let symbol = |expr: &Expression<'_>| p.symbol(expr.get_identifier_reference()?);
    match template.expressions.as_slice() {
        [id] => Some((kind, symbol(id)?, None)),
        [id, offset]
            if query.split('&').next_back() == Some("startAt=")
                && (parts[2].value.raw.is_empty() || parts[2].value.raw.starts_with('&')) =>
        {
            Some((kind, symbol(id)?, Some(symbol(offset)?)))
        }
        _ => None,
    }
}

pub(super) fn inputs<'a>(
    p: &Parsed<'a>,
    outer: NodeId,
    inner: NodeId,
    call: &'a CallExpression<'a>,
    path: &str,
) -> Option<(Input, Vec<FactoryArg>)> {
    let binding = module_binding(p, outer)?;
    let scope = p.sem.scoping();
    if scope.symbol_is_mutated(scope.get_root_binding(binding.name.as_str().into())?) {
        return None;
    }
    let nodes = p.sem.nodes();
    let params = match nodes.kind(outer) {
        AstKind::Function(f) if !f.r#async && !f.generator => &f.params,
        AstKind::ArrowFunctionExpression(a) if !a.r#async => &a.params,
        _ => return None,
    };
    let inner_params = match nodes.kind(inner) {
        AstKind::Function(f) if !f.generator => &f.params,
        AstKind::ArrowFunctionExpression(a) => &a.params,
        _ => return None,
    };
    if inner_params.parameters_count() != 0 || params.rest.is_some() {
        return None;
    }
    let (kind, picked, offset) = address(p, call, path)?;
    let mut input = None;
    let mut args = Vec::new();
    for param in &params.items {
        let id = param.pattern.get_binding_identifier()?;
        let symbol = id.symbol_id.get()?;
        if scope.symbol_is_mutated(symbol) {
            return None;
        }
        let arg = match id.name.as_str() {
            "kind" if label_only(p, symbol, inner) => FactoryArg::Kind,
            "startAt" => {
                // The offset may be unused, or used exactly once as the whole query value.
                if offset.is_some_and(|s| s != symbol)
                    || scope.get_resolved_reference_ids(symbol).len()
                        != usize::from(offset.is_some())
                {
                    return None;
                }
                FactoryArg::StartAt
            }
            name if symbol == picked
                && matches!(
                    (kind, name),
                    (Kind::Board, "boardId" | "board" | "id")
                        | (Kind::Sprint, "sprintId" | "sprint" | "id")
                ) =>
            {
                input = Some(Input {
                    name: name.to_owned(),
                    kind,
                    field: None,
                });
                FactoryArg::Input
            }
            _ => return None,
        };
        args.push(arg);
    }
    if offset.is_some() && !args.contains(&FactoryArg::StartAt)
        || !self_contained(p, nodes.kind(outer).span())
    {
        return None;
    }
    Some((input?, args))
}
