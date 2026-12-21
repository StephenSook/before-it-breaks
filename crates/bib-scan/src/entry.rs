mod factory;

use crate::{EntryPoint, parse::Parsed};
use bib_core::types::{EntryPointParams as Input, EntryPointParamsKind as Kind};
use oxc::{
    ast::{AstKind, ast::*},
    semantic::NodeId,
    span::GetSpan,
};

fn named_kind(name: &str) -> Option<Kind> {
    match name.to_ascii_lowercase().as_str() {
        "board" | "boardid" | "rapidviewid" => Some(Kind::Board),
        "sprint" | "sprintid" => Some(Kind::Sprint),
        "epic" | "epicid" | "epickey" | "epicidorkey" => Some(Kind::Epic),
        "jql" => Some(Kind::Jql),
        _ => None,
    }
}

fn object_field(p: &Parsed<'_>, pattern: &BindingPattern<'_>, single: bool) -> Option<String> {
    match pattern {
        BindingPattern::ObjectPattern(object) if object.rest.is_none() => {
            let [property] = object.properties.as_slice() else {
                return None;
            };
            property.value.get_identifier_name()?;
            Some(property.key.literal_name()?.as_str()?.to_owned())
        }
        BindingPattern::BindingIdentifier(id) if single => {
            let mut field = None;
            for reference in p.sem.scoping().get_resolved_references(id.symbol_id.get()?) {
                let AstKind::StaticMemberExpression(member) =
                    p.sem.nodes().parent_kind(reference.node_id())
                else {
                    return None;
                };
                let key = member.property.name.as_str();
                if reference.flags().is_member_write_target()
                    || field.is_some_and(|name| name != key)
                {
                    return None;
                }
                field = Some(key);
            }
            field.map(str::to_owned)
        }
        _ => None,
    }
}

fn input(p: &Parsed<'_>, param: &FormalParameter<'_>, single: bool) -> Input {
    let name = param
        .pattern
        .get_identifier_name()
        .map_or_else(|| p.src(param.pattern.span()).to_owned(), |s| s.to_string());
    let ty = param
        .type_annotation
        .as_ref()
        .map(|t| p.src(t.type_annotation.span()));
    let kind = named_kind(&name).unwrap_or(match ty {
        Some("number") => Kind::Number,
        Some("string") => Kind::Text,
        _ => Kind::Unknown,
    });
    let mut input = Input {
        name,
        kind,
        field: None,
    };
    if input.kind == Kind::Unknown
        && let Some(field) = object_field(p, &param.pattern, single)
        && let Some(kind) = named_kind(&field)
    {
        input.kind = kind;
        input.field = Some(field);
    }
    input
}

#[derive(serde::Serialize)]
pub(crate) struct Binding {
    name: String,
    default: bool,
    factory: bool,
}

/// A corrected function need not contain a retiring call. Match only callable
/// module bindings, never a comment, a nested helper or an imported alias.
pub(crate) fn function_names(p: &Parsed<'_>) -> Vec<Binding> {
    p.sem
        .nodes()
        .iter()
        .filter_map(|node| module_binding(p, node.id()))
        .collect()
}

// A function expression's name is visible only inside that function.
fn declared_name(f: &Function<'_>) -> Option<String> {
    f.id.as_ref()
        .filter(|_| f.is_function_declaration())
        .map(|id| id.name.to_string())
}

fn module_binding(p: &Parsed<'_>, id: NodeId) -> Option<Binding> {
    let nodes = p.sem.nodes();
    let name = match nodes.kind(id) {
        AstKind::Function(f) if f.body.is_some() => declared_name(f),
        AstKind::ArrowFunctionExpression(_) => None,
        _ => return None,
    };
    let mut parents = nodes
        .ancestor_kinds(id)
        .skip_while(|parent| matches!(parent, AstKind::ParenthesizedExpression(_)));
    let mut parent = parents.next()?;
    let binding = if let AstKind::VariableDeclarator(var) = parent {
        if !matches!(parents.next(), Some(AstKind::VariableDeclaration(_))) {
            return None;
        }
        parent = parents.next()?;
        var.id.get_identifier_name()?.to_string()
    } else if matches!(parent, AstKind::ExportDefaultDeclaration(_)) {
        name.unwrap_or_else(|| "default".into())
    } else {
        name?
    };
    matches!(
        parent,
        AstKind::Program(_)
            | AstKind::ExportNamedDeclaration(_)
            | AstKind::ExportDeclaration(_)
            | AstKind::ExportDefaultDeclaration(_)
    )
    .then(|| Binding {
        name: binding,
        default: matches!(parent, AstKind::ExportDefaultDeclaration(_)),
        factory: factory::returned_function(p, id).is_some(),
    })
}

pub(crate) fn find<'a>(
    p: &Parsed<'a>,
    call: &'a CallExpression<'a>,
    path: &str,
    recursive: bool,
) -> EntryPoint {
    let nodes = p.sem.nodes();
    let mut functions =
        nodes
            .ancestor_ids(call.node_id.get())
            .filter_map(|id| match nodes.kind(id) {
                AstKind::Function(f) => Some((id, declared_name(f), &f.params)),
                AstKind::ArrowFunctionExpression(a) => Some((id, None, &a.params)),
                _ => None,
            });
    let mut entry = EntryPoint {
        file: p.file.path.clone(),
        r#fn: "(top level)".into(),
        exported: false,
        non_module: None,
        enclosing_fn: None,
        factory: None,
        factory_version: None,
        params: vec![],
    };
    let Some((mut id, mut name, mut params)) = functions.next() else {
        return entry;
    };
    if let Some((outer, outer_name, outer_params)) = functions.next() {
        if recursive {
            // A recursive worker takes a page offset. Run the function that supplies it.
            (id, name, params) = (outer, outer_name, outer_params);
        } else if factory::returned_function(p, outer) == Some(id) {
            if let Some((input, args)) = factory::inputs(p, outer, id, call, path) {
                (id, name) = (outer, outer_name);
                entry.factory = Some(args);
                entry.factory_version = Some(1);
                entry.params.push(input);
            } else {
                // Leave the local function out of reach. Neither set of inputs can be picked.
                for param in outer_params.items.iter().chain(&params.items) {
                    entry.params.push(Input {
                        name: p.src(param.pattern.span()).to_owned(),
                        kind: Kind::Unknown,
                        field: None,
                    });
                }
            }
        }
    }
    let binding = if let Some(module) = module_binding(p, id) {
        Some(if module.default {
            "default".into()
        } else {
            module.name
        })
    } else {
        entry.non_module = Some(true);
        entry.enclosing_fn = nodes
            .ancestor_ids(id)
            .find_map(|parent| module_binding(p, parent))
            .map(|outer| outer.name);
        match nodes.parent_kind(id) {
            AstKind::VariableDeclarator(v) => v.id.get_identifier_name().map(|s| s.to_string()),
            AstKind::MethodDefinition(m) => Some(p.src(m.key.span()).into()),
            AstKind::ObjectProperty(o) => Some(p.src(o.key.span()).into()),
            _ => None,
        }
    };
    entry.r#fn = binding.or(name).unwrap_or_else(|| "(anonymous)".into());
    if entry.params.is_empty() {
        let single = params.parameters_count() == 1;
        entry.params = params
            .items
            .iter()
            .map(|arg| input(p, arg, single))
            .collect();
    }
    for parent in nodes.ancestor_kinds(id) {
        match parent {
            AstKind::Function(_)
            | AstKind::ArrowFunctionExpression(_)
            | AstKind::CallExpression(_) => break,
            AstKind::ExportDeclaration(_)
            | AstKind::ExportNamedDeclaration(_)
            | AstKind::ExportDefaultDeclaration(_) => {
                entry.exported = true;
                break;
            }
            AstKind::Program(_) => {
                // An alias can give a different function this name in the module namespace.
                entry.exported = nodes.iter().any(|n| {
                    matches!(n.kind(), AstKind::ExportSpecifier(s)
                        if matches!(s.local, ModuleExportName::IdentifierReference(_))
                            && s.local.name().as_str() == entry.r#fn
                            && s.exported.name().as_str() == entry.r#fn)
                });
            }
            _ => {}
        }
    }
    entry
}
