//! A v1 content id does not say which v2 resource owns it. Only adapt a
//! direct Forge GET when every use of its answer ends at a known scalar.
use super::*;
use oxc::semantic::NodeId;
use std::collections::{BTreeMap, BTreeSet};

const CONTENT: &str = "GET /wiki/rest/api/content/{id}";
const SPACE: &str = "GET /wiki/rest/api/space/{spaceKey}";
const LIST: &str = "GET /wiki/rest/api/content";

pub(crate) fn supports(entry: &Entry) -> bool {
    matches!(entry.id.as_str(), CONTENT | SPACE | LIST)
}

pub(crate) fn missing_scopes(f: &CallFacts) -> Vec<&'static str> {
    const PAGE_READ: &str = "read:page:confluence";
    const SPACE_READ: &str = "read:space:confluence";
    let required: &[&str] = match f.call.entry_id.as_str() {
        CONTENT => &[PAGE_READ], // The page and blog post reads use the same scope.
        SPACE => &[SPACE_READ],
        LIST => &[SPACE_READ, PAGE_READ],
        _ => &[],
    };
    required
        .iter()
        .copied()
        .filter(|scope| !f.scopes.iter().any(|s| s == scope))
        .collect()
}

pub(crate) struct Plan {
    pub fields: Vec<String>,
    pub expand: Vec<String>,
    // The original receiver, each interpolation and options are evaluated
    // once, in their original order, outside the generated function.
    args: Vec<(String, String)>,
    key: String,
    title: String,
}

const REQUEST: &str = "Use the Forge client and route tag directly in the Confluence GET.";
const ANSWER: &str = "We cannot see every field read from this Confluence answer.";
const RESPONSE: &str = "We can keep only ok, status and one JSON read of this response.";

// Use the same source and type for validation and projection. Only space
// IDs change type between the two APIs.
#[derive(Clone, Copy)]
enum Scalar {
    Text(&'static str),
    Integer(&'static str),
    Flag(&'static str),
    SpaceId(&'static str),
    Derived(&'static str),
}

impl Scalar {
    fn expression(self) -> String {
        match self {
            Self::SpaceId(path) => format!("+{path}"),
            Self::Text(s) | Self::Integer(s) | Self::Flag(s) | Self::Derived(s) => s.into(),
        }
    }

    fn check(self) -> Option<String> {
        let path = match self {
            Self::Derived(_) => return None,
            Self::Text(s) | Self::Integer(s) | Self::Flag(s) | Self::SpaceId(s) => s,
        };
        let (_, field) = path.split_once('.')?;
        let value = path.replace('.', "?.");
        let bad = match self {
            Self::Text(_) => format!("typeof {value} !== 'string'"),
            Self::Flag(_) => format!("typeof {value} !== 'boolean'"),
            Self::Integer(_) => format!("!Number.isSafeInteger({value})"),
            Self::SpaceId(_) => format!(
                "typeof {value} !== 'string' || !/^[0-9]+$/.test({path}) || !Number.isSafeInteger(+{path})"
            ),
            Self::Derived(_) => return None,
        };
        Some(format!("if ({bad}) return failed(502, '{field}');"))
    }
}

impl Plan {
    fn has(&self, name: &str) -> bool {
        self.expand.iter().any(|s| s == name)
    }

    // A single table drives both the read check and the generated projection.
    fn source(&self, kind: &str, path: &str) -> Option<Scalar> {
        use Scalar::*;
        match (kind, path) {
            (SPACE, "id") => Some(SpaceId("item.id")),
            (SPACE, "key") => Some(Text("item.key")),
            (SPACE, "name") => Some(Text("item.name")),
            (SPACE, "type") => Some(Text("item.type")),
            (_, "status") => Some(Text("item.status")),
            (SPACE, _) => None,
            (_, "id") => Some(Text("item.id")),
            (_, "title") => Some(Text("item.title")),
            (CONTENT, "type") => Some(Derived("blog ? 'blogpost' : 'page'")),
            (LIST, "type") => Some(Derived("'page'")),
            (CONTENT, "space.id") if self.expand.is_empty() => Some(SpaceId("item.spaceId")),
            (CONTENT, "body.storage.value") if self.has("body.storage") => {
                Some(Text("item.body.storage.value"))
            }
            (CONTENT, "body.storage.representation") if self.has("body.storage") => {
                Some(Text("item.body.storage.representation"))
            }
            (CONTENT, "body.view.representation") if self.has("body.view") => {
                Some(Text("view.body.view.representation"))
            }
            // Rendered HTML had different data-colorid tokens in two pairs.
            // Never supply body.view.value, even if the text looks the same.
            (_, field) if self.has("version") || (kind == CONTENT && self.expand.is_empty()) => {
                match field {
                    "version.number" => Some(Integer("item.version.number")),
                    "version.message" => Some(Text("item.version.message")),
                    "version.minorEdit" => Some(Flag("item.version.minorEdit")),
                    "version.when" => Some(Text("item.version.createdAt")),
                    "version.by.accountId" => Some(Text("item.version.authorId")),
                    _ => None,
                }
            }
            _ => None,
        }
    }
}

// A local client with the same method name need not return a Forge response.
fn forge_import(p: &Parsed<'_>, expr: &Expression<'_>, name: &str) -> bool {
    let Expression::Identifier(i) = expr else {
        return false;
    };
    let id = match p.decl(i) {
        Some(AstKind::ImportDefaultSpecifier(d)) if name == "default" => d.node_id.get(),
        Some(AstKind::ImportSpecifier(d)) if d.imported.name() == name => d.node_id.get(),
        _ => return false,
    };
    p.sem.nodes().ancestor_kinds(id).any(|k| matches!(k, AstKind::ImportDeclaration(d) if d.source.value.as_str() == Some("@forge/api")))
}

fn forge_client(p: &Parsed<'_>, expr: &Expression<'_>) -> bool {
    let Expression::CallExpression(c) = expr else {
        return forge_import(p, expr, "default");
    };
    if c.optional || !c.arguments.is_empty() {
        return false;
    }
    match &c.callee {
        Expression::StaticMemberExpression(m) => {
            !m.optional
                && matches!(m.property.name.as_str(), "asApp" | "asUser")
                && forge_import(p, &m.object, "default")
        }
        other => forge_import(p, other, "asUser") || forge_import(p, other, "asApp"),
    }
}

pub(crate) fn plan(
    p: &Parsed<'_>,
    call: &CallExpression<'_>,
    entry: &Entry,
) -> Result<Plan, String> {
    let kind = entry.id.as_str();
    let Expression::StaticMemberExpression(member) = &call.callee else {
        return Err(REQUEST.into());
    };
    if member.property.name != "requestConfluence"
        || member.optional
        || call.optional
        || !forge_client(p, &member.object)
        || call.arguments.len() > 2
    {
        return Err(REQUEST.into());
    }
    let Some(Argument::TaggedTemplateExpression(tag)) = call.arguments.first() else {
        return Err(REQUEST.into());
    };
    if p.src(tag.tag.span()) != "route" || !forge_import(p, &tag.tag, "route") {
        return Err(REQUEST.into());
    }
    let mut plan = Plan {
        args: vec![("client".into(), p.src(member.object.span()).into())],
        fields: vec![],
        expand: vec![],
        key: String::new(),
        title: String::new(),
    };
    let mut url = String::new();
    let mut inputs = vec![];
    for (index, part) in tag.quasi.quasis.iter().enumerate() {
        let raw = part.value.raw.as_str();
        if raw.contains(['\\', '#', '{', '}', '\n', '\r']) {
            return Err(REQUEST.into());
        }
        url.push_str(raw);
        if let Some(expr) = tag.quasi.expressions.get(index) {
            if !matches!(
                expr,
                Expression::Identifier(_) | Expression::StaticMemberExpression(_)
            ) {
                return Err(REQUEST.into());
            }
            let name = format!("input{index}");
            url.push_str(&format!("${{{name}}}"));
            inputs.push(p.src(expr.span()));
        }
    }
    // A tag receives all interpolations before converting them, then the
    // caller evaluates options. Keep the converted text for every request.
    match inputs.as_slice() {
        [] => {}
        [one] => plan.args.push(("input0".into(), format!("String({one})"))),
        [one, two] => plan.args.push((
            "[input0, input1]".into(),
            format!("[{one}, {two}].map(String)"),
        )),
        _ => return Err(REQUEST.into()),
    }
    if let Some(options) = call.arguments.get(1) {
        let Argument::ObjectExpression(obj) = options else {
            return Err(REQUEST.into());
        };
        const PLAIN: &str = "Use plain method and headers properties for this Confluence read.";
        for prop in &obj.properties {
            let ObjectPropertyKind::ObjectProperty(k) = prop else {
                return Err(PLAIN.into());
            };
            let key = k.key.static_name().ok_or(PLAIN)?;
            if !matches!(key.as_str(), Some("method" | "headers")) {
                return Err(REQUEST.into());
            }
            if key == "method"
                && !matches!(&k.value, Expression::StringLiteral(s) if s.value.as_str() == Some("GET"))
            {
                return Err(REQUEST.into());
            }
        }
        plan.args
            .push(("options".into(), p.src(options.span()).into()));
    }
    let (path, query) = url.split_once('?').unwrap_or((&url, ""));
    let hole = |s: &str| s == "${input0}" || s == "${input1}";
    let space_key = |s: &str| {
        let personal = s.starts_with('~');
        hole(s)
            || (!s.is_empty()
                && !s.contains("..")
                && s.bytes().all(|b| {
                    b.is_ascii_alphanumeric()
                        || matches!(b, b'_' | b'-' | b'~')
                        || personal && matches!(b, b'.' | b':' | b'@')
                }))
    };
    match kind {
        CONTENT => {
            let id = path
                .strip_prefix("/wiki/rest/api/content/")
                .ok_or(REQUEST)?;
            if id.is_empty() || !(hole(id) || id.bytes().all(|b| b.is_ascii_digit())) {
                return Err("This content path is not a page or blog post id.".into());
            }
            plan.key = id.into();
        }
        SPACE => {
            let key = path.strip_prefix("/wiki/rest/api/space/").ok_or(REQUEST)?;
            if !space_key(key) {
                return Err("We cannot match this space key.".into());
            }
            plan.key = key.into();
        }
        LIST if path == "/wiki/rest/api/content" => {}
        _ => return Err(REQUEST.into()),
    }
    let mut seen = BTreeSet::new();
    if !query.is_empty() {
        for pair in query.split('&') {
            let (key, value) = pair.split_once('=').ok_or(REQUEST)?;
            if !seen.insert(key) {
                return Err(format!("The query repeats {key}."));
            }
            match (kind, key) {
                (LIST, "spaceKey") if space_key(value) => plan.key = value.into(),
                (LIST, "title")
                    if !value.is_empty()
                        && (hole(value) || !value.contains('$') && !value.contains('{')) =>
                {
                    plan.title = value.into()
                }
                (LIST, "type") if value == "page" => {}
                (LIST, "start") if value == "0" => {}
                (LIST | CONTENT, "expand") => {
                    for field in value.split(',') {
                        if (field != "version"
                            && !(kind == CONTENT && matches!(field, "body.storage" | "body.view")))
                            || plan.has(field)
                        {
                            return Err("We cannot keep this Confluence expand option.".into());
                        }
                        plan.expand.push(field.into());
                    }
                }
                _ => {
                    return Err(format!(
                        "We cannot keep the {key} query option for this Confluence read."
                    ));
                }
            }
        }
    }
    if kind == LIST && (plan.title.is_empty() || plan.key.is_empty()) {
        return Err("We need both spaceKey and title to find one page.".into());
    }
    plan.fields = trace(p, call.node_id.get(), &plan, kind)?;
    Ok(plan)
}

// Follow bindings by symbol, never by spelling. No user property can turn
// back into a response or an awaited promise.
#[derive(Clone)]
enum Read {
    Request,
    Response,
    Json,
    Body(String),
}

fn unknown(read: &Read) -> String {
    match read {
        Read::Request | Read::Response | Read::Json => RESPONSE.into(),
        Read::Body(field) if !field.is_empty() => {
            format!("We cannot keep the whole {field} answer or an unknown field on it.")
        }
        _ => ANSWER.into(),
    }
}

fn trace(p: &Parsed<'_>, root: NodeId, plan: &Plan, kind: &str) -> Result<Vec<String>, String> {
    use Read::*;
    let nodes = p.sem.nodes();
    let scope = p.sem.scoping();
    let mut work = vec![(root, Request)];
    let mut fields = BTreeSet::new();
    let mut symbols = BTreeSet::new();
    let mut json = false;
    if nodes
        .iter()
        .any(|n| matches!(n.kind(), AstKind::CallExpression(c) if calls::name(&c.callee) == "eval"))
    {
        return Err(ANSWER.into());
    }
    while let Some((id, read)) = work.pop() {
        let mut bind = |pattern: &BindingPattern<'_>, value: Read| -> Result<(), String> {
            let BindingPattern::BindingIdentifier(i) = pattern else {
                return Err(unknown(&value));
            };
            let symbol = i.symbol_id.get().ok_or(ANSWER)?;
            if scope.symbol_is_mutated(symbol) || !symbols.insert(symbol) {
                return Err(unknown(&value));
            }
            let before = work.len();
            for reference in scope.get_resolved_references(symbol) {
                work.push((reference.node_id(), value.clone()));
            }
            // Even an unused initializer may dereference a missing parent.
            if before == work.len() {
                return Err(unknown(&value));
            }
            Ok(())
        };
        let parent = nodes.parent_id(id);
        let span = nodes.kind(id).span();
        let key = match nodes.kind(parent) {
            AstKind::ParenthesizedExpression(_)
            | AstKind::TSAsExpression(_)
            | AstKind::TSTypeAssertion(_)
            | AstKind::TSNonNullExpression(_)
            | AstKind::TSSatisfiesExpression(_)
            | AstKind::ChainExpression(_) => {
                work.push((parent, read));
                continue;
            }
            AstKind::AwaitExpression(_) => {
                work.push((
                    parent,
                    match read {
                        Request => Response,
                        Json => Body(String::new()),
                        other => other,
                    },
                ));
                continue;
            }
            AstKind::VariableDeclarator(d)
                if d.init.as_ref().is_some_and(|i| i.span() == span)
                    && matches!(nodes.parent_kind(parent), AstKind::VariableDeclaration(v) if v.kind == VariableDeclarationKind::Const)
                    && nodes.ancestor_kinds(parent).any(|k| {
                        matches!(
                            k,
                            AstKind::Function(_) | AstKind::ArrowFunctionExpression(_)
                        )
                    }) =>
            {
                bind(&d.id, read)?;
                continue;
            }
            AstKind::StaticMemberExpression(m) if m.object.span() == span => {
                m.property.name.as_str()
            }
            AstKind::ComputedMemberExpression(m) if m.object.span() == span => {
                match &m.expression {
                    Expression::StringLiteral(s) => s.value.as_str().ok_or(ANSWER)?,
                    Expression::NumericLiteral(n) => p.src(n.span),
                    _ => return Err(unknown(&read)),
                }
            }
            _ => return Err(unknown(&read)),
        };
        if key.is_empty() || key.contains('.') {
            return Err(unknown(&read));
        }
        let invoke = || match nodes.parent_kind(parent) {
            AstKind::CallExpression(c) if c.callee.span() == nodes.kind(parent).span() => Some(c),
            _ => None,
        };
        match read {
            Response if matches!(key, "ok" | "status") => {}
            Response if key == "json" && !json => {
                let call = invoke()
                    .filter(|c| c.arguments.is_empty())
                    .ok_or(RESPONSE)?;
                // Calling json in a closure or loop could consume one response twice.
                let context = |id| {
                    nodes.ancestor_ids(id).find(|n| {
                        matches!(
                            nodes.kind(*n),
                            AstKind::Function(_)
                                | AstKind::ArrowFunctionExpression(_)
                                | AstKind::WhileStatement(_)
                                | AstKind::DoWhileStatement(_)
                                | AstKind::ForStatement(_)
                                | AstKind::ForInStatement(_)
                                | AstKind::ForOfStatement(_)
                        )
                    })
                };
                if context(root) != context(parent) {
                    return Err(RESPONSE.into());
                }
                json = true;
                // Finish checking response uses before following the JSON body.
                work.insert(0, (call.node_id.get(), Json));
            }
            Body(ref path) if kind == LIST && path == "results" => match key {
                "length" => {
                    fields.insert("results.length".into());
                }
                "map" => {
                    let Some([Argument::ArrowFunctionExpression(a)]) =
                        invoke().map(|c| c.arguments.as_slice())
                    else {
                        return Err(unknown(&read));
                    };
                    let [item] = a.params.items.as_slice() else {
                        return Err(unknown(&read));
                    };
                    if a.params.rest.is_some() {
                        return Err(unknown(&read));
                    }
                    fields.insert("results.length".into());
                    bind(&item.pattern, Body("results[]".into()))?;
                }
                _ if key.bytes().all(|x| x.is_ascii_digit())
                    && (key == "0" || !key.starts_with('0')) =>
                {
                    work.push((parent, Body("results[]".into())));
                }
                _ => return Err(unknown(&read)),
            },
            Body(path) => {
                let field = if path.is_empty() {
                    key.into()
                } else {
                    format!("{path}.{key}")
                };
                let item = if kind == LIST {
                    field.strip_prefix("results[].")
                } else {
                    Some(field.as_str())
                };
                if (kind == LIST && field == "size")
                    || item.is_some_and(|f| plan.source(kind, f).is_some())
                {
                    fields.insert(field);
                } else if (kind == LIST && field == "results")
                    || item.is_some_and(|f| {
                        matches!(
                            f,
                            "space"
                                | "body"
                                | "body.view"
                                | "body.storage"
                                | "version"
                                | "version.by"
                        )
                    })
                {
                    work.push((parent, Body(field)));
                } else {
                    return Err(format!(
                        "We cannot keep {field} for this Confluence answer."
                    ));
                }
            }
            _ => return Err(unknown(&read)),
        }
    }
    if !json || fields.is_empty() {
        return Err(ANSWER.into());
    }
    Ok(fields.into_iter().collect())
}

// The leaves all come from source(). Group siblings so that two version
// reads build one object and neither can overwrite the other.
fn object(fields: &[(&str, Scalar)]) -> String {
    let mut groups = BTreeMap::<_, Vec<_>>::new();
    for (field, value) in fields {
        let (key, rest) = field.split_once('.').unwrap_or((field, ""));
        groups.entry(key).or_default().push((rest, *value));
    }
    let props = groups
        .into_iter()
        .map(|(key, group)| {
            let value = if group[0].0.is_empty() {
                group[0].1.expression()
            } else {
                object(&group)
            };
            format!("{key}: {value}")
        })
        .collect::<Vec<_>>();
    format!("{{ {} }}", props.join(", "))
}

pub(super) fn rewrite(p: &Parsed<'_>, call: &CallExpression<'_>, entry: &Entry) -> Option<String> {
    let plan = plan(p, call, entry).ok()?;
    let kind = entry.id.as_str();
    let typed = parse::source_type(p.file)?.is_typescript();
    let any = if typed { ": any" } else { "" };
    let number = if typed { ": number" } else { "" };
    let params = plan
        .args
        .iter()
        .map(|(name, _)| format!("{name}{any}"))
        .collect::<Vec<_>>()
        .join(", ");
    let args = plan
        .args
        .iter()
        .map(|(_, expr)| expr.as_str())
        .collect::<Vec<_>>()
        .join(", ");
    let items = plan
        .fields
        .iter()
        .filter_map(|field| {
            let name = field.strip_prefix("results[].").unwrap_or(field);
            Some((name, plan.source(kind, name)?))
        })
        .collect::<Vec<_>>();
    let mut body = object(&items);
    let key = &plan.key;
    let mut lines = vec![
        format!("(async ({params}) => {{"),
        format!(
            "  const failed = (status{number}, field = '') => ({{ ok: false, status, json: async () => field ? {{ statusCode: status, field }} : {{ statusCode: status }} }});"
        ),
    ];
    // Keep one plain object and a GET method the second scan can read.
    let options = if plan.args.last().is_some_and(|(name, _)| name == "options") {
        lines.push("  const requestOptions = { ...options, method: 'GET' };".into());
        ", requestOptions"
    } else {
        ""
    };
    // The default v1 read hid trashed pages. Do not expose any unconfirmed status.
    if kind != SPACE {
        lines.push(format!(
            "  const visible = (row{any}) => row?.status === 'current' || row?.status === 'archived';"
        ));
    }
    let request =
        |path: &str| format!("await client.requestConfluence(route`/wiki/api/v2/{path}`{options})");
    if kind == CONTENT {
        let storage = plan.has("body.storage");
        let view = plan.has("body.view");
        let format = if storage {
            "?body-format=storage"
        } else if view {
            "?body-format=view"
        } else {
            ""
        };
        if key.starts_with('$') {
            lines.push("  if (!/^[0-9]+$/.test(input0)) return failed(400);".into());
        }
        lines.extend([
            format!(
                "  let response = {};",
                request(&format!("pages/{key}{format}"))
            ),
            "  const blog = response.status === 404;".into(),
            format!(
                "  if (blog) response = {};",
                request(&format!("blogposts/{key}{format}"))
            ),
            "  if (!response.ok) return response;".into(),
            "  const item = await response.json();".into(),
        ]);
        if items.iter().any(|(name, _)| *name == "status") {
            lines.push(
                "  if (typeof item?.status !== 'string') return failed(502, 'status');".into(),
            );
        }
        lines.push("  if (!visible(item)) return failed(404);".into());
        if storage && view {
            let second = |resource: &str| request(&format!("{resource}/{key}?body-format=view"));
            lines.extend([
                format!("  const rendered = blog ? {} : {};", second("blogposts"), second("pages")),
                "  if (!rendered.ok) return rendered;".into(),
                "  const view = await rendered.json();".into(),
                "  if (!visible(view)) return failed(404);".into(),
                "  if (typeof item.id !== 'string' || typeof view.id !== 'string') return failed(502, 'id');".into(),
                "  if (!Number.isSafeInteger(item.version?.number) || !Number.isSafeInteger(view.version?.number)) return failed(502, 'version.number');".into(),
                "  if (item.id !== view.id || item.version.number !== view.version.number) return failed(409);".into(),
            ]);
        } else if view && items.iter().any(|(name, _)| name.starts_with("body.view.")) {
            lines.push("  const view = item;".into());
        }
    } else {
        // Forge encodes query interpolations. Pass literal keys through the same tag.
        let query_key = if let Some(input) =
            key.strip_prefix("${").and_then(|s| s.strip_suffix('}'))
        {
            lines.push(format!("  if ({input}.includes('..') || !/^(?:[A-Za-z0-9_~-]+|~[A-Za-z0-9_~.:@-]+)$/.test({input})) return failed(400);"));
            key.clone()
        } else {
            format!("${{'{key}'}}")
        };
        let title = &plan.title;
        if let Some(input) = title.strip_prefix("${").and_then(|s| s.strip_suffix('}')) {
            lines.push(format!("  if (!{input}) return failed(400);"));
        }
        lines.extend([
            format!(
                "  const spaces = {};",
                request(&format!("spaces?keys={query_key}"))
            ),
            "  if (!spaces.ok) return spaces;".into(),
            "  const matches = (await spaces.json())?.results;".into(),
            "  if (!Array.isArray(matches)) return failed(502, 'results');".into(),
            "  if (!matches.length) return failed(404);".into(),
            "  const space = matches[0];".into(),
        ]);
        if kind == SPACE {
            lines.push("  const response = spaces, item = space;".into());
        } else {
            lines.extend([
                "  if (typeof space?.id !== 'string' || !/^[0-9]+$/.test(space.id)) return failed(502, 'id');".into(),
                format!(
                    "  const response = {};",
                    request(&format!("pages?space-id=${{space.id}}&title={title}"))
                ),
                "  if (!response.ok) return response;".into(),
                "  const page = await response.json();".into(),
                "  if (!Array.isArray(page?.results)) return failed(502, 'results');".into(),
                "  if (page._links?.next || page.results.length > 1) return failed(409);".into(),
                format!("  if (page.results.some((row{any}) => typeof row?.status !== 'string')) return failed(502, 'status');"),
                "  const rows = page.results.filter(visible);".into(),
            ]);
            let mut props = vec![];
            if plan.fields.iter().any(|s| s == "size") {
                props.push("size: rows.length".into());
            }
            if plan.fields.iter().any(|s| s.starts_with("results")) {
                let parameter = if items.is_empty() {
                    String::new()
                } else {
                    format!("item{any}")
                };
                props.push(format!("results: rows.map(({parameter}) => ({body}))"));
            }
            body = format!("{{ {} }}", props.join(", "));
        }
    }
    let checks: Vec<_> = items
        .iter()
        .filter(|(name, _)| kind == SPACE || *name != "status")
        .filter_map(|(_, source)| source.check())
        .collect();
    if kind == LIST && !checks.is_empty() {
        lines.push("  for (const item of rows) {".into());
        lines.extend(checks.iter().map(|line| format!("    {line}")));
        lines.push("  }".into());
    } else {
        lines.extend(checks.iter().map(|line| format!("  {line}")));
    }
    lines.extend([
        format!("  return {{ ok: true, status: response.status, json: async () => ({body}) }};"),
        format!("}})({args})"),
    ]);
    let indent = p.file.text[..call.span.start as usize]
        .rsplit('\n')
        .next()?
        .chars()
        .take_while(|c| c.is_whitespace())
        .collect::<String>();
    let text = lines.join(&format!("{}{indent}", edit::newline(&p.file.text)));
    edit::apply(
        &p.file.text,
        vec![Edit {
            span: call.span,
            text,
        }],
    )
}
