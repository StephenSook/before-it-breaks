mod a1;
mod a10;
mod a11;
mod a2;
mod a3;
mod a4;
mod a5;
mod a7;
mod a8;
mod a9;
pub(crate) mod confluence;
mod moved;
mod paging;
mod w1;

use crate::{edit::Edit, parse::Parsed, *};
use oxc::{
    ast::{AstKind, ast::*},
    span::{GetSpan, Span},
};

pub(super) use a11::can_wrap;

pub(super) fn build(
    files: &[SourceFile],
    f: &CallFacts,
    level: Level,
    entry: &Entry,
) -> Option<(Vec<SourceFile>, RecipeId)> {
    if files.iter().filter(|x| x.path == f.file).count() != 1 {
        return None;
    }
    let mut result = files.to_vec();
    let file = result.iter_mut().find(|x| x.path == f.file)?;
    let (text, recipe) = parse::with_file(file, |p| {
        if f.call.family == Family::Confluence {
            if level != Level::Cheap {
                return None;
            }
            let call = edit::target(p, &f.id)?;
            return Some((confluence::rewrite(p, call, entry)?, RecipeId::C1));
        }
        if f.already_moved.is_some() {
            if level != Level::Cheap || entry.count_call.is_none() || !f.unread.is_empty() {
                return None;
            }
            return Some((moved::rewrite(p, f)?, RecipeId::A2));
        }
        if f.unread.is_empty()
            && let Some((text, id)) = plan(p, f, level, entry)
        {
            return Some((text, id));
        }
        // Keep a direct token walk when A4 can already do the job.
        if f.r#loop.kind != LoopKind::None
            && (level != Level::Fallback
                || (f.unread.is_empty() && plan(p, f, Level::Cheap, entry).is_some()))
        {
            return None;
        }
        if !can_wrap(f) || f.caller == bib_core::types::CallFactsCaller::Wrapper {
            return None;
        }
        let text = a11::rewrite(p, f, level, entry)?;
        Some((text, RecipeId::A11))
    })??;
    file.text = text;
    let missing = if recipe == RecipeId::C1 {
        // A scan with two apps cannot tell us which manifest owns this call.
        if result.iter().filter(|x| parse::is_manifest(x)).count() > 1 {
            return None;
        }
        confluence::missing_scopes(f)
    } else if matches!(recipe, RecipeId::A2 | RecipeId::A5 | RecipeId::A11)
        && level == Level::Cheap
        && matches!(f.call.which, Endpoint::V6 | Endpoint::V8 | Endpoint::Search)
        && !f.scopes.iter().any(|s| s == "read:jira-work")
    {
        vec!["read:jira-work"]
    } else {
        vec![]
    };
    if !missing.is_empty()
        && let Some(manifest) = result.iter_mut().find(|x| parse::is_manifest(x))
    {
        manifest.text = edit::scope(&manifest.text, &missing)?;
    }
    Some((result, recipe))
}

fn plan(p: &Parsed<'_>, f: &CallFacts, level: Level, entry: &Entry) -> Option<(String, RecipeId)> {
    let call = edit::target(p, &f.id)?;
    if f.call.path == "/rest/api/3/search/jql" && level == Level::Cheap {
        return Some((a9::partial(p, call, f)?, RecipeId::A9));
    }
    let address = edit::address(p, call, entry)?;
    if f.call.family == Family::WorkflowSearch {
        if level != Level::Cheap {
            return None;
        }
        return Some((w1::rewrite(p, call, f, address)?, RecipeId::W1));
    }
    if f.params.max_results.value == Some(0.into()) {
        return a5::rewrite(p, call, f, level, entry, address);
    }
    if f.call.method == Method::Post {
        return Some((a8::rewrite(p, call, f, level, address)?, RecipeId::A8));
    }
    if f.call.method != Method::Get
        || (f.reads.is_last && f.r#loop.kind == LoopKind::None)
        || f.params.max_results.kind == MaxKind::FromCaller
    {
        return None;
    }
    if f.r#loop.kind != LoopKind::None {
        if level != Level::Cheap || f.params.start_at.kind != StartKind::MovesInLoop {
            return None;
        }
        let replacement = &entry.replacement.as_ref()?.path;
        let path = address.text.clone();
        return Some((
            a4::rewrite(p, call, f, address, replacement)
                .or_else(|| paging::rewrite(p, call, f, &path))?,
            RecipeId::A4,
        ));
    }
    if f.params.start_at.kind != StartKind::None {
        return None;
    }
    if matches!(
        f.fallback_value.as_deref(),
        Some("return [];" | "return []")
    ) || p
        .sem
        .nodes()
        .ancestor_kinds(call.node_id.get())
        .any(|a| matches!(a, AstKind::CatchClause(_)))
    {
        if level != Level::Cheap || !a1::eligible(f) {
            return None;
        }
        return Some((
            edit::apply(&p.file.text, vec![a9::retry(p, call, &address)?])?,
            RecipeId::A9,
        ));
    }
    let mut edits = vec![];
    let recipe = match (level, f.reads.total) {
        (Level::Cheap, Total::No) if a1::eligible(f) => RecipeId::A1,
        (Level::Cheap, Total::No)
            if f.call.family == Family::Search
                && f.params.fields.kind != FieldsKind::None
                && f.reads.issues != Issues::No
                && f.reads.body_escapes == Escape::No
                && !f.reads.start_at
                && !f.reads.max_results =>
        {
            RecipeId::A1
        }
        (Level::Cheap, Total::No) if f.call.family == Family::Search => {
            edits.push(a7::fields(p, call, f)?);
            RecipeId::A7
        }
        (Level::Cheap, Total::Number | Total::GuardedFallback) => {
            let mut ctx = Context::new(p, call, f, &address)?;
            a2::count(&mut ctx, entry)?;
            edits.extend(ctx.edits);
            RecipeId::A2
        }
        (Level::Fallback, Total::No | Total::Number | Total::GuardedFallback)
            if a1::eligible(f) || f.reads.total != Total::No =>
        {
            let mut ctx = Context::new(p, call, f, &address)?;
            a10::fill(&mut ctx, call)?;
            let id = if f.reads.total == Total::No {
                RecipeId::A10
            } else {
                a3::count(&mut ctx);
                RecipeId::A3
            };
            edits.extend(ctx.edits);
            id
        }
        _ => return None,
    };
    // A second parse catches duplicate declarations, but not a new local
    // hiding a value the original function used from an outer scope.
    let function = p
        .sem
        .nodes()
        .ancestor_kinds(call.node_id.get())
        .find(|n| {
            matches!(
                n,
                AstKind::Function(_) | AstKind::ArrowFunctionExpression(_)
            )
        })
        .map(|n| n.span());
    let conflicts = |name: &str| match name {
        "count" | "total" => matches!(recipe, RecipeId::A2 | RecipeId::A3),
        "page" | "countToken" => recipe == RecipeId::A3,
        "last" | "more" => matches!(recipe, RecipeId::A10 | RecipeId::A3),
        _ => false,
    };
    if recipe != RecipeId::A1
        && p.sem.nodes().iter().any(|node| {
            if function.is_some_and(|s| !s.contains_inclusive(node.kind().span())) {
                return false;
            }
            match node.kind() {
                AstKind::IdentifierReference(i) => conflicts(i.name.as_str()),
                AstKind::BindingIdentifier(i) => conflicts(i.name.as_str()),
                _ => false,
            }
        })
    {
        return None;
    }
    edits.push(address);
    Some((edit::apply(&p.file.text, edits)?, recipe))
}

struct Context<'a> {
    p: &'a Parsed<'a>,
    f: &'a CallFacts,
    body: String,
    callee: &'a str,
    path: String,
    query: &'a str,
    at: u32,
    indent: &'a str,
    unit: &'a str,
    semi: &'static str,
    quote: char,
    edits: Vec<Edit>,
}

impl<'a> Context<'a> {
    fn new(
        p: &'a Parsed<'a>,
        call: &'a CallExpression<'a>,
        f: &'a CallFacts,
        address: &Edit,
    ) -> Option<Self> {
        if f.route != Route::RouteTag
            || f.r#as == Identity::Unknown
            || !matches!(
                f.call.which,
                Endpoint::V1
                    | Endpoint::V2
                    | Endpoint::V4
                    | Endpoint::V7
                    | Endpoint::V8
                    | Endpoint::Search
            )
            || (f.call.family == Family::Search
                && f.call.method != Method::Post
                && f.params.fields.kind != FieldsKind::Fixed)
        {
            return None;
        }
        let nodes = p.sem.nodes();
        let Expression::TaggedTemplateExpression(t) = call.arguments.first()?.as_expression()?
        else {
            return None;
        };
        if calls::name(&t.tag) != "route"
            || t.quasi
                .expressions
                .iter()
                .any(|x| !matches!(x, Expression::Identifier(_) | Expression::NumericLiteral(_)))
        {
            return None;
        }
        let raw = p.src(t.quasi.span);
        let query = raw[1..raw.len() - 1].split_once('?').map_or("", |(_, q)| q);
        let binding = |node| {
            nodes.ancestor_kinds(node).find(|k| {
                !matches!(
                    k,
                    AstKind::AwaitExpression(_)
                        | AstKind::TSAsExpression(_)
                        | AstKind::TSSatisfiesExpression(_)
                        | AstKind::ParenthesizedExpression(_)
                )
            })
        };
        let AstKind::VariableDeclarator(res) = binding(call.node_id.get())? else {
            return None;
        };
        let BindingPattern::BindingIdentifier(id) = &res.id else {
            return None;
        };
        let json = p
            .sem
            .scoping()
            .get_resolved_references(id.symbol_id.get()?)
            .find_map(|r| {
                let member = nodes.parent_id(r.node_id());
                if let AstKind::StaticMemberExpression(m) = nodes.kind(member)
                    && m.property.name == "json"
                    && let AstKind::CallExpression(c) = nodes.parent_kind(member)
                {
                    Some(c)
                } else {
                    None
                }
            })?;
        let AstKind::VariableDeclarator(decl) = binding(json.node_id.get())? else {
            return None;
        };
        let BindingPattern::BindingIdentifier(b) = &decl.id else {
            return None;
        };
        let AstKind::VariableDeclaration(statement) = nodes.parent_kind(decl.node_id.get()) else {
            return None;
        };
        let src = &p.file.text;
        let begin = statement.span.start as usize;
        let indent = src[..begin].rsplit('\n').next()?;
        if !indent.trim().is_empty() {
            return None;
        }
        let unit = if indent.contains('\t') {
            "\t"
        } else if indent.len() == 4 {
            "    "
        } else {
            "  "
        };
        let semi = if p.src(statement.span).ends_with(';') {
            ";"
        } else {
            ""
        };
        let end = statement.span.end as usize;
        let (comment, _) = src[end..].split_once('\n')?;
        if !comment.trim().is_empty() && !comment.trim_start().starts_with("//") {
            return None;
        }
        let at = (end + comment.len() + 1) as u32;
        let quote = nodes
            .iter()
            .find_map(|n| match n.kind() {
                AstKind::ImportDeclaration(d) => p.src(d.source.span).chars().next(),
                _ => None,
            })
            .unwrap_or('\'');
        let mut ctx = Self {
            p,
            f,
            body: b.name.to_string(),
            callee: p.src(call.callee.span()),
            path: address.text.clone(),
            query,
            at,
            indent,
            unit,
            semi,
            quote,
            edits: vec![],
        };
        if f.reads.total != Total::No {
            let mut replaced = false;
            for reference in p.sem.scoping().get_resolved_references(b.symbol_id.get()?) {
                let parent = nodes.parent_id(reference.node_id());
                match nodes.kind(parent) {
                    AstKind::StaticMemberExpression(m) if m.property.name == "issues" => {}
                    AstKind::StaticMemberExpression(m) if m.property.name == "total" => {
                        let mut expr = parent;
                        if let AstKind::LogicalExpression(l) = nodes.parent_kind(parent) {
                            if l.left.span() != m.span
                                || !matches!(l.operator.as_str(), "??" | "||")
                                || p.src(l.right.span()) != format!("{}.issues.length", ctx.body)
                            {
                                return None;
                            }
                            expr = nodes.parent_id(parent);
                        }
                        let span = if let AstKind::ObjectProperty(k) = nodes.parent_kind(expr)
                            && k.key.static_name().is_some_and(|s| s == "total")
                            && k.value.span() == nodes.kind(expr).span()
                        {
                            k.span
                        } else {
                            nodes.kind(expr).span()
                        };
                        if p.src(span).contains("/*") || p.src(span).contains("//") {
                            return None;
                        }
                        ctx.edits.push(Edit {
                            span,
                            text: "total".into(),
                        });
                        replaced = true;
                    }
                    AstKind::ReturnStatement(_) if f.reads.body_escapes == Escape::Returned => {
                        let n = ctx.size();
                        let body = &ctx.body;
                        ctx.edits.push(Edit{span:nodes.kind(reference.node_id()).span(),text:format!("{{ ...({body}.expand && {{ expand: {body}.expand }}), startAt: 0, maxResults: {n}, total, issues: {body}.issues }}")});
                        replaced = true;
                    }
                    _ => return None,
                }
            }
            if !replaced {
                return None;
            }
        }
        Some(ctx)
    }

    fn token_type(&self) -> &'static str {
        if parse::source_type(self.p.file).is_some_and(|k| k.is_typescript()) {
            ": string | undefined"
        } else {
            ""
        }
    }
    fn size(&self) -> u64 {
        self.f
            .params
            .max_results
            .value
            .as_ref()
            .and_then(serde_json::Number::as_u64)
            .unwrap_or(50)
    }
    fn label(&self) -> &'static str {
        if self.f.call.which == Endpoint::V2 {
            "Backlog"
        } else {
            "Issue"
        }
    }
    fn insert(&mut self, block: &str) {
        let mut text = String::new();
        for line in block.lines() {
            text.push_str(self.indent);
            let spaces = line.len() - line.trim_start().len();
            text.push_str(&self.unit.repeat(spaces / 2));
            text.push_str(line.trim_start());
            text.push_str(edit::newline(&self.p.file.text));
        }
        self.edits.push(Edit {
            span: Span::new(self.at, self.at),
            text,
        });
    }
}
