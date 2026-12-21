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

// Also used on a pull request head, which might contain no retiring calls.
pub(super) fn returned_function(p: &Parsed<'_>, outer: NodeId) -> Option<NodeId> {
    match p.resolve(returned(p.sem.nodes().kind(outer))?) {
        Expression::ArrowFunctionExpression(a) => Some(a.node_id.get()),
        Expression::FunctionExpression(f) => Some(f.node_id.get()),
        Expression::Identifier(i) if !p.sem.scoping().symbol_is_mutated(p.symbol(i)?) => {
            let AstKind::Function(f) = p.decl(i)? else {
                return None;
            };
            Some(f.node_id.get())
        }
        _ => None,
    }
}

// Allow console.log(...) as a statement, never a console value or method
// passed to another function, or a call whose result affects the answer.
fn console_statement(p: &Parsed<'_>, id: NodeId) -> bool {
    let nodes = p.sem.nodes();
    let AstKind::StaticMemberExpression(member) = nodes.parent_kind(id) else {
        return false;
    };
    let AstKind::CallExpression(call) = nodes.parent_kind(member.node_id.get()) else {
        return false;
    };
    call.callee.span() == member.span
        && matches!(
            nodes.parent_kind(call.node_id.get()),
            AstKind::ExpressionStatement(_)
        )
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
        if reference.is_write() || reference.flags().is_member_write_target() {
            return false;
        }
        return match id.name.as_str() {
            // A snippet may omit the Forge imports. The box still needs real bindings.
            "api" | "route" | "requestJira" | "undefined" => true,
            "Error" | "TypeError" | "RangeError" | "JSON" | "Number" | "String" | "Boolean"
            | "Array" | "Object" | "encodeURIComponent" | "decodeURIComponent" | "Promise" => true,
            "console" => console_statement(p, reference.node_id()),
            _ => false,
        };
    };
    if factory.contains_inclusive(scope.symbol_span(symbol)) {
        // A second var declaration can replace a returned function without an assignment.
        return scope.symbol_redeclarations(symbol).is_empty();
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
) -> Option<(Kind, SymbolId)> {
    let arg = call.arguments.first()?.as_expression()?;
    let Expression::TaggedTemplateExpression(tag) = p.resolve(arg) else {
        return None;
    };
    if !p.is_forge_route(&tag.tag) {
        return None;
    }
    let template = &tag.quasi;
    let (before, rest) = path.split_once('{')?;
    let (key, after) = rest.split_once('}')?;
    let kind = match key {
        "boardId" => Kind::Board,
        "sprintId" => Kind::Sprint,
        _ => return None,
    };
    // The ID must be the only substitution. Trying just page zero cannot
    // distinguish a repair that ignores a caller's offset from one that honors it.
    let [id] = template.expressions.as_slice() else {
        return None;
    };
    let parts = &template.quasis;
    let suffix = parts[1].value.raw.split('?').next()?;
    if parts[0].value.raw != before || suffix != after || after.contains('{') {
        return None;
    }
    Some((kind, p.symbol(id.get_identifier_reference()?)?))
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
    let stable = |s| !scope.symbol_is_mutated(s) && scope.symbol_redeclarations(s).is_empty();
    // An anonymous default is the exported value itself. There is no mutable
    // local binding named "default" to look up.
    if !(binding.default && binding.name == "default")
        && !stable(scope.get_root_binding(binding.name.as_str().into())?)
    {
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
    let (kind, picked) = address(p, call, path)?;
    let mut input = None;
    let mut args = Vec::new();
    for param in &params.items {
        let id = param.pattern.get_binding_identifier()?;
        let symbol = id.symbol_id.get()?;
        if !stable(symbol) {
            return None;
        }
        let arg = match id.name.as_str() {
            "kind" if label_only(p, symbol, inner) => FactoryArg::Kind,
            "startAt" if scope.get_resolved_reference_ids(symbol).is_empty() => FactoryArg::StartAt,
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
    if !self_contained(p, nodes.kind(outer).span()) {
        return None;
    }
    Some((input?, args))
}
