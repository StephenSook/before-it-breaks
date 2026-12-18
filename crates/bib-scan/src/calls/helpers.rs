//! Keep small, static summaries across files. Repairs require a single
//! return. A client summary can only name a request. No app code runs.
use super::*;
use oxc::semantic::SymbolId;
use std::collections::{HashMap, HashSet};

#[derive(Default)]
pub(crate) struct Links {
    exports: HashMap<String, HashMap<String, Helper>>,
    forwarded: HashSet<(String, u32)>,
    indirect: HashSet<(String, u32)>,
    json_sites: HashMap<String, (String, u32)>,
    incomplete: HashSet<(String, u32)>,
    pub(super) unknown: Vec<(u32, ScanReportUnreadable)>,
}

#[derive(Clone)]
enum Helper {
    Client(http::Client),
    Value(Route, String),
    Builder(Route, String, Vec<(usize, String)>),
    Forward {
        site: (String, u32),
        product: String,
        who: Identity,
        path: usize,
        verb: Verb,
        json: bool,
    },
}

#[derive(Clone)]
enum Verb {
    Fixed(String),
    Options(usize, String),
    Parameter(usize, String),
}

#[derive(Default)]
pub(super) struct Bindings(
    HashMap<SymbolId, Helper>,
    HashMap<u32, HashMap<String, http::Client>>,
    HashSet<SymbolId>,
);

impl Links {
    pub(crate) fn index(&mut self, p: &Parsed<'_>) {
        let empty = Bindings::default();
        let mut exports = HashMap::new();
        for node in p.sem.nodes().iter() {
            if let AstKind::CallExpression(c) = node.kind()
                && let Some((http::Owner::Binding(b), client)) = http::forwarded(p, c, &empty)
                && p.sem
                    .nodes()
                    .ancestor_kinds(b.node_id.get())
                    .take(3)
                    .any(|kind| {
                        matches!(
                            kind,
                            AstKind::ExportDeclaration(_) | AstKind::ExportNamedDeclaration(_)
                        )
                    })
            {
                exports
                    .entry(b.name.to_string())
                    .or_insert(Helper::Client(client));
            }
            if !matches!(
                node.kind(),
                AstKind::Function(_) | AstKind::VariableDeclarator(_)
            ) {
                continue;
            }
            let mut parents = p.sem.nodes().ancestor_kinds(node.id());
            let mut parent = parents.next();
            if matches!(parent, Some(AstKind::VariableDeclaration(_))) {
                parent = parents.next();
            }
            if matches!(
                parent,
                Some(AstKind::ExportDeclaration(_) | AstKind::ExportNamedDeclaration(_))
            ) && let Some((id, value)) = definition(p, node.kind(), &empty)
            {
                exports.insert(id.name.to_string(), value);
            }
        }
        if !exports.is_empty() {
            self.exports.insert(p.file.path.clone(), exports);
        }
    }

    pub(super) fn bindings(
        &mut self,
        p: &Parsed<'_>,
        files: &[SourceFile],
        cat: &Catalogue,
    ) -> Bindings {
        let mut values = Bindings::default();
        for node in p.sem.nodes().iter() {
            if let AstKind::ImportDeclaration(d) = node.kind()
                && let Some((_, path)) = d
                    .source
                    .value
                    .as_str()
                    .and_then(|s| to_js::resolve(files, &p.file.path, s))
                && let Some(exports) = self.exports.get(path)
                && let Some(specs) = &d.specifiers
            {
                for spec in specs {
                    if let ImportDeclarationSpecifier::ImportSpecifier(s) = spec
                        && let Some(id) = s.local.symbol_id.get()
                        && let Some(value) = exports.get(s.imported.name().as_str())
                    {
                        values.0.insert(id, value.clone());
                    }
                }
            }
        }
        // Resolve local builders against imports, never against other builders.
        let mut locals = HashMap::new();
        for node in p.sem.nodes().iter() {
            // A helper can return different paths without assigning a variable.
            // Keep the enclosing binding, never the name of an unrelated caller.
            let nodes = p.sem.nodes();
            let returned = match node.kind() {
                AstKind::ReturnStatement(r) => {
                    r.argument
                        .as_ref()
                        .zip(nodes.ancestor_ids(node.id()).find(|&id| {
                            matches!(
                                nodes.kind(id),
                                AstKind::Function(_) | AstKind::ArrowFunctionExpression(_)
                            )
                        }))
                }
                AstKind::ArrowFunctionExpression(a) => {
                    a.body.as_expression().map(|e| (e, node.id()))
                }
                _ => None,
            };
            if let Some((value, owner)) = returned
                && http::candidate(p, value, &values, cat, 2)
                && let Some(symbol) = match (nodes.kind(owner), nodes.parent_kind(owner)) {
                    (_, AstKind::VariableDeclarator(d))
                        if let BindingPattern::BindingIdentifier(b) = &d.id =>
                    {
                        b.symbol_id.get()
                    }
                    (AstKind::Function(f), _) => f.id.as_ref().and_then(|id| id.symbol_id.get()),
                    _ => None,
                }
            {
                values.2.insert(symbol);
            }
            if let AstKind::AssignmentExpression(a) = node.kind()
                && let AssignmentTarget::AssignmentTargetIdentifier(i) = &a.left
                && let Some(symbol) = p.symbol(i)
                && p.sem
                    .nodes()
                    .ancestor_kinds(node.id())
                    .any(|k| matches!(k, AstKind::IfStatement(_) | AstKind::SwitchStatement(_)))
                && (http::address(p, &a.right, &values, 6)
                    .is_some_and(|url| url.starts_with("rest/") || url.contains("/rest/"))
                    || matches!(p.decl(i), Some(AstKind::VariableDeclarator(d))
                        if d.init.as_ref().is_some_and(|init| http::candidate(p, init, &values, cat, 2))))
            {
                values.2.insert(symbol);
            }
            if let AstKind::CallExpression(c) = node.kind()
                && let Some((owner, client)) = http::forwarded(p, c, &values)
            {
                match owner {
                    http::Owner::Binding(b) => {
                        if let Some(symbol) = b.symbol_id.get()
                            && !p.sem.scoping().symbol_is_mutated(symbol)
                        {
                            locals.entry(symbol).or_insert(Helper::Client(client));
                        }
                    }
                    http::Owner::Method(class, name) => {
                        values
                            .1
                            .entry(class)
                            .or_default()
                            .insert(name.into(), client);
                    }
                }
            }
            if let Some((id, value)) = definition(p, node.kind(), &values)
                && let Some(symbol) = id.symbol_id.get()
            {
                locals.insert(symbol, value);
            }
        }
        values.0.extend(locals);
        // A callback, alias, write or computed route means we cannot account
        // for all the calls. Check each symbol in each importing file.
        for (symbol, value) in &values.0 {
            let (site, json) = match value {
                Helper::Client(client) => (&client.site, false),
                Helper::Forward { site, json, .. } => (site, *json),
                _ => continue,
            };
            for r in p.sem.scoping().get_resolved_references(*symbol) {
                let nodes = p.sem.nodes();
                let direct = match nodes.parent_kind(r.node_id()) {
                    AstKind::CallExpression(c)
                        if c.callee.span() == nodes.kind(r.node_id()).span() =>
                    {
                        Some(c)
                    }
                    _ => {
                        self.indirect.insert(site.clone());
                        None
                    }
                };
                if !json {
                    continue;
                }
                if let Some(c) = direct
                    && !c.optional
                    && c.arguments.len() == 1
                    && let Some(Expression::TaggedTemplateExpression(t)) =
                        c.arguments[0].as_expression()
                    && p.src(t.tag.span()) == "route"
                    && route(p, c.arguments[0].as_expression(), &values)
                        .1
                        .starts_with("/rest/")
                {
                    continue;
                }
                self.incomplete.insert(site.clone());
            }
        }
        values
    }

    pub(crate) fn finish(self, report: &mut ScanReport) {
        for f in &mut report.calls {
            if f.caller == Caller::Wrapper
                && self
                    .json_sites
                    .get(&f.id)
                    .is_none_or(|site| self.incomplete.contains(site))
            {
                f.unread.push("unresolved helper caller".into());
            }
        }
        // A listed invocation cannot account for callbacks or aliases.
        for (start, unknown) in self.unknown {
            let site = (unknown.file.clone(), start);
            if !self.forwarded.contains(&site) || self.indirect.contains(&site) {
                report.unreadable.push(unknown);
            }
        }
    }
}

fn returned<'a>(body: &'a FunctionBody<'a>) -> Option<&'a Expression<'a>> {
    let [Statement::ReturnStatement(ret)] = body.statements.as_slice() else {
        return None;
    };
    ret.argument.as_ref()
}

fn definition<'a>(
    p: &Parsed<'a>,
    node: AstKind<'a>,
    imports: &Bindings,
) -> Option<(&'a BindingIdentifier<'a>, Helper)> {
    let (id, params, expr) = match node {
        AstKind::Function(f) => (
            f.id.as_ref()?,
            Some(&*f.params),
            returned(f.body.as_ref()?)?,
        ),
        AstKind::VariableDeclarator(d) => {
            let BindingPattern::BindingIdentifier(id) = &d.id else {
                return None;
            };
            match d.init.as_ref()?.get_inner_expression() {
                Expression::ArrowFunctionExpression(a) => {
                    let expr = match &a.body {
                        ArrowFunctionBody::FunctionBody(b) => returned(b)?,
                        e => e.as_expression()?,
                    };
                    (&**id, Some(&*a.params), expr)
                }
                Expression::FunctionExpression(f) => {
                    (&**id, Some(&*f.params), returned(f.body.as_ref()?)?)
                }
                e => (&**id, None, e),
            }
        }
        _ => return None,
    };
    if p.sem.scoping().symbol_is_mutated(id.symbol_id.get()?) {
        return None;
    }
    let expr = p.resolve(expr);
    let mut json = false;
    let expr = match expr {
        Expression::CallExpression(c)
            if c.arguments.is_empty()
                && !c.optional
                && let Expression::StaticMemberExpression(m) = &c.callee
                && m.property.name == "json"
                && !m.optional
                && let Expression::AwaitExpression(a) = m.object.get_inner_expression()
                && let Expression::CallExpression(read) = a.argument.get_inner_expression()
                && read.arguments.len() == 1
                && !read.optional
                && params
                    .is_some_and(|ps| ps.items.len() == 1 && ps.items[0].initializer.is_none()) =>
        {
            json = true;
            a.argument.get_inner_expression()
        }
        _ => expr,
    };
    if let Some(params) = params
        && let Expression::CallExpression(call) = match expr {
            Expression::AwaitExpression(a) => a.argument.get_inner_expression(),
            _ => expr,
        }
        && let (product @ ("requestJira" | "requestConfluence" | "requestBitbucket"), _, who) =
            request(p, call)
    {
        let parameter = |e: &Expression<'_>| {
            let Expression::Identifier(i) = e.get_inner_expression() else {
                return None;
            };
            let symbol = p.symbol(i)?;
            params.items.iter().position(|param| {
                matches!(&param.pattern, BindingPattern::BindingIdentifier(b) if b.symbol_id.get() == Some(symbol))
            })
        };
        let arg = call.arguments.first()?.as_expression()?;
        let path = parameter(
            if let Expression::CallExpression(trusted) = arg
                && name(&trusted.callee) == "assumeTrustedRoute"
            {
                trusted.arguments.first()?.as_expression()?
            } else {
                arg
            },
        )?;
        let options = call.arguments.get(1).and_then(Argument::as_expression);
        let verb = if let Some(i) = options.and_then(parameter) {
            let default = params.items[i]
                .initializer
                .as_ref()
                .map_or_else(|| "GET".into(), |e| options_method(p, e));
            Verb::Options(i, default)
        } else if let Some(obj) = options
            && let Ok(Some(property)) = method_property(p.resolve(obj))
            && let Some(i) = parameter(property)
        {
            let default = params.items[i]
                .initializer
                .as_ref()
                .map_or_else(|| "GET".into(), |e| method_name(p.resolve(e)));
            Verb::Parameter(i, default)
        } else {
            Verb::Fixed(method(p, call.arguments.get(1)))
        };
        return Some((
            id,
            Helper::Forward {
                site: (p.file.path.clone(), call.span.start),
                product: product.into(),
                who,
                path,
                verb,
                json,
            },
        ));
    }
    let (kind, url) = literal_route(p, Some(expr), imports);
    if kind == Route::NotReadable || !url.starts_with('/') {
        return None;
    }
    Some((
        id,
        if let Some(params) = params {
            let holes = params
                .items
                .iter()
                .enumerate()
                .filter_map(|(i, param)| {
                    let key = format!("{{{}}}", param.pattern.get_identifier_name()?);
                    url.contains(&key).then_some((i, key))
                })
                .collect();
            Helper::Builder(kind, url, holes)
        } else {
            Helper::Value(kind, url)
        },
    ))
}

impl Bindings {
    pub(super) fn branched(&self, p: &Parsed<'_>, i: &IdentifierReference<'_>) -> bool {
        p.symbol(i).is_some_and(|s| self.2.contains(&s))
    }

    pub(super) fn client<'a>(
        &self,
        p: &Parsed<'a>,
        c: &'a CallExpression<'a>,
        links: &mut Links,
        cat: &Catalogue,
    ) -> Option<(http::Finding, bool)> {
        let client = match self.get(p, &c.callee) {
            Some(Helper::Client(client)) => client,
            _ if matches!(
                c.callee.get_member_expr()?.object(),
                Expression::ThisExpression(_)
            ) =>
            {
                self.1.get(&http::class(p, c)?)?.get(name(&c.callee))?
            }
            _ => return None,
        };
        // A retry inside the same helper is not a new caller.
        if client.site.0 == p.file.path && client.owner.contains_inclusive(c.span) {
            return None;
        }
        // A readable address can also be a route that needs no report.
        let Ok(found) = client.read(p, c, self, cat) else {
            links.indirect.insert(client.site.clone());
            return None;
        };
        links.forwarded.insert(client.site.clone());
        found.map(|finding| (finding, client.forge))
    }

    fn get(&self, p: &Parsed<'_>, expr: &Expression<'_>) -> Option<&Helper> {
        let Expression::Identifier(i) = expr.get_inner_expression() else {
            return None;
        };
        self.0.get(&p.symbol(i)?)
    }

    pub(super) fn value<'a>(
        &'a self,
        p: &Parsed<'_>,
        e: &Expression<'_>,
    ) -> Option<(Route, &'a str)> {
        match self.get(p, e)? {
            Helper::Value(kind, path) => Some((*kind, path)),
            _ => None,
        }
    }

    pub(super) fn builder(
        &self,
        p: &Parsed<'_>,
        c: &CallExpression<'_>,
    ) -> Option<(Route, String)> {
        match self.get(p, &c.callee)? {
            Helper::Builder(kind, path, holes) => {
                let mut path = path.clone();
                for (i, key) in holes {
                    if let Some(Expression::StringLiteral(s)) = c
                        .arguments
                        .get(*i)
                        .and_then(Argument::as_expression)
                        .map(|e| p.resolve(e))
                        && let Some(value) = s.value.as_str()
                        && !value.contains(['{', '}'])
                    {
                        path = path.replace(key, value);
                    }
                }
                Some((*kind, path))
            }
            _ => None,
        }
    }

    pub(super) fn forward(
        &self,
        p: &Parsed<'_>,
        c: &CallExpression<'_>,
        links: &mut Links,
    ) -> Option<(&str, Identity, usize, String, bool)> {
        let Helper::Forward {
            site,
            product,
            who,
            path,
            verb,
            json,
        } = self.get(p, &c.callee)?
        else {
            return None;
        };
        links.forwarded.insert(site.clone());
        if *json {
            links.json_sites.insert(id(p, c), site.clone());
        }
        let verb = match verb {
            Verb::Options(i, default) => c
                .arguments
                .get(*i)
                .map_or_else(|| default.clone(), |arg| method(p, Some(arg))),
            Verb::Parameter(i, default) => match c.arguments.get(*i) {
                None => default.clone(),
                Some(arg) => arg
                    .as_expression()
                    .map_or_else(|| "?".into(), |e| method_name(p.resolve(e))),
            },
            Verb::Fixed(s) => s.clone(),
        };
        Some((product, *who, *path, verb, *json))
    }
}
