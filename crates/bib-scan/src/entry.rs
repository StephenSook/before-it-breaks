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

fn module_binding(p: &Parsed<'_>, id: NodeId) -> Option<Binding> {
    let nodes = p.sem.nodes();
    let name = match nodes.kind(id) {
        AstKind::Function(f) if f.body.is_some() => f.id.as_ref().map(|id| id.name.to_string()),
        AstKind::ArrowFunctionExpression(_) => None,
        _ => return None,
    };
    let mut parents = nodes.ancestor_kinds(id);
    let mut parent = parents.next()?;
    let binding = if let AstKind::VariableDeclarator(var) = parent {
        if !matches!(parents.next(), Some(AstKind::VariableDeclaration(_))) {
            return None;
        }
        parent = parents.next()?;
        var.id.get_identifier_name()?.to_string()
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
    .then_some(Binding {
        name: binding,
        default: matches!(parent, AstKind::ExportDefaultDeclaration(_)),
    })
}

pub(crate) fn find(p: &Parsed<'_>, call: NodeId, recursive: bool) -> EntryPoint {
    let nodes = p.sem.nodes();
    let mut functions = nodes
        .ancestor_ids(call)
        .filter_map(|id| match nodes.kind(id) {
            AstKind::Function(f) => {
                Some((id, f.id.as_ref().map(|b| b.name.to_string()), &f.params))
            }
            AstKind::ArrowFunctionExpression(a) => Some((id, None, &a.params)),
            _ => None,
        });
    let first = functions.next();
    // A recursive worker takes a page offset. Run the outer function that supplies it.
    let target = if recursive {
        functions.next().or(first)
    } else {
        first
    };
    let mut entry = EntryPoint {
        file: p.file.path.clone(),
        r#fn: "(top level)".into(),
        exported: false,
        non_module: None,
        params: vec![],
    };
    let Some((id, name, params)) = target else {
        return entry;
    };
    entry.non_module = module_binding(p, id).is_none().then_some(true);
    let binding = match nodes.parent_kind(id) {
        AstKind::VariableDeclarator(v) => v.id.get_identifier_name().map(|s| s.to_string()),
        AstKind::MethodDefinition(m) => Some(p.src(m.key.span()).into()),
        AstKind::ObjectProperty(o) => Some(p.src(o.key.span()).into()),
        AstKind::ExportDefaultDeclaration(_) => Some("default".into()),
        _ => None,
    };
    entry.r#fn = binding.or(name).unwrap_or_else(|| "(anonymous)".into());
    let single = params.parameters_count() == 1;
    entry.params = params
        .items
        .iter()
        .map(|arg| input(p, arg, single))
        .collect();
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
                entry.exported=nodes.iter().any(|n| matches!(n.kind(),AstKind::ExportSpecifier(s) if s.local.name().as_str()==entry.r#fn));
            }
            _ => {}
        }
    }
    entry
}
