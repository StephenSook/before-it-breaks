//! Resolve only the address argument of an HTTP call. None of these
//! approximations can reach the editor or produce a proof.
use super::*;
use bib_core::types::ReportedCallReason;

const OUTSIDE: &str = "This call doesn't go through Forge, so we can't check it on your Jira.";
const PARTIAL: &str = "We can't read the whole address here.";

fn property<'a>(
    p: &Parsed<'a>,
    obj: &'a Expression<'a>,
    keys: &[&str],
) -> Option<&'a Expression<'a>> {
    let Expression::ObjectExpression(obj) = p.resolve(obj) else {
        return None;
    };
    obj.properties.iter().rev().find_map(|prop| {
        let ObjectPropertyKind::ObjectProperty(k) = prop else {
            return None;
        };
        keys.contains(&k.key.static_name()?.as_str()?)
            .then_some(&k.value)
    })
}

fn arg<'a>(args: &'a [Argument<'a>], n: usize) -> Option<&'a Expression<'a>> {
    args.get(n)?.as_expression()
}

// Do not use this more permissive reader for repairs. An unknown host
// or a URL object can still tell us which endpoint will go away.
pub(super) fn address<'a>(
    p: &Parsed<'a>,
    e: &'a Expression<'a>,
    bindings: &Bindings,
    depth: u8,
) -> Option<String> {
    let next = depth.checked_sub(1)?;
    let e = p.resolve(e);
    let read = |e| address(p, e, bindings, next);
    match e {
        Expression::NewExpression(n) if matches!(name(&n.callee), "URL" | "Request") => {
            read(arg(&n.arguments, 0)?)
        }
        Expression::CallExpression(c) if name(&c.callee) == "toString" => {
            read(c.callee.get_member_expr()?.object())
        }
        Expression::CallExpression(c)
            if matches!(name(&c.callee), "route" | "assumeTrustedRoute") =>
        {
            read(arg(&c.arguments, 0)?)
        }
        Expression::StaticMemberExpression(m) if m.property.name == "href" => read(&m.object),
        Expression::BinaryExpression(b) if b.operator.as_str() == "+" => {
            let left = read(&b.left);
            let right = read(&b.right);
            if left.is_none() && right.is_none() {
                return None;
            }
            let mut url = left.unwrap_or_else(|| "{...}".into());
            url.push_str(right.as_deref().unwrap_or("{...}"));
            (url.len() <= 8192).then_some(url)
        }
        _ => {
            let (kind, url) = route(p, Some(e), bindings);
            (kind != Route::NotReadable).then_some(url)
        }
    }
}

fn package<'a>(p: &Parsed<'a>, e: &'a Expression<'a>) -> Option<&'a str> {
    match p.resolve(e) {
        Expression::Identifier(i) => {
            let AstKind::ImportDefaultSpecifier(d) = p.decl(i)? else {
                return None;
            };
            p.sem
                .nodes()
                .ancestor_kinds(d.node_id.get())
                .find_map(|k| match k {
                    AstKind::ImportDeclaration(d) => d.source.value.as_str(),
                    _ => None,
                })
        }
        Expression::CallExpression(c) if name(&c.callee) == "require" => {
            let Expression::StringLiteral(s) = arg(&c.arguments, 0)? else {
                return None;
            };
            s.value.as_str()
        }
        _ => None,
    }
}

fn client<'a>(p: &Parsed<'a>, receiver: &'a Expression<'a>) -> bool {
    if base(p, receiver).is_some() {
        return true;
    }
    if matches!(p.resolve(receiver),Expression::NewExpression(n) if matches!(name(&n.callee), "Map" | "WeakMap" | "Set" | "URLSearchParams"))
    {
        return false;
    }
    if let Expression::CallExpression(c) = p.resolve(receiver)
        && matches!(name(&c.callee), "create" | "extend" | "defaults")
        && let Some(m) = c.callee.get_member_expr()
    {
        return matches!(name(m.object()), "axios" | "got" | "request")
            || matches!(package(p, m.object()), Some("axios" | "got" | "request"));
    }
    let n = name(receiver).to_ascii_lowercase();
    matches!(
        n.as_str(),
        "axios" | "got" | "request" | "http" | "https" | "jira" | "api" | "rest"
    ) || n.ends_with("client")
        || n.ends_with("api")
        || n.ends_with("http")
        || matches!(
            package(p, receiver),
            Some("axios" | "got" | "request" | "http" | "https" | "node:http" | "node:https")
        )
}

fn base<'a>(p: &Parsed<'a>, receiver: &'a Expression<'a>) -> Option<&'a Expression<'a>> {
    let obj = match p.resolve(receiver) {
        Expression::CallExpression(c) => arg(&c.arguments, 0)?,
        Expression::NewExpression(c) => arg(&c.arguments, 0)?,
        obj => obj,
    };
    property(p, obj, &["baseURL", "baseUrl", "prefixUrl"])
}

#[derive(Clone)]
pub(super) struct Client {
    pub site: (String, u32),
    pub forge: bool,
    fetch: bool,
    pub(super) owner: oxc::span::Span,
    path: usize,
    prefix: String,
    verb: String,
}

pub(super) enum Owner<'a> {
    Binding(&'a BindingIdentifier<'a>),
    Method(u32, &'a str),
}

// Follow one parameter into a real request, even when the function also
// parses the response. This summary is never a repairable forwarder.
pub(super) fn forwarded<'a>(
    p: &Parsed<'a>,
    c: &'a CallExpression<'a>,
    bindings: &Bindings,
) -> Option<(Owner<'a>, Client)> {
    let (direct, receiver, _) = request(p, c);
    let (target, verb) = if direct == "requestJira" {
        (arg(&c.arguments, 0)?, method(p, c.arguments.get(1)))
    } else {
        let request = request_parts(p, c, direct, receiver, bindings)?;
        (request.target, request.verb)
    };
    let nodes = p.sem.nodes();
    // An executor can capture the enclosing path parameter. The symbol
    // check below still rejects a parameter shadowed by the executor.
    let executor = |a: &ArrowFunctionExpression<'_>| {
        nodes.ancestor_kinds(a.node_id.get()).take(2).any(|node| {
            let AstKind::NewExpression(expr) = node else { return false; };
            matches!(&expr.callee, Expression::Identifier(i) if i.name == "Promise" && p.symbol(i).is_none())
                && arg(&expr.arguments, 0).is_some_and(|e| e.span() == a.span)
        })
    };
    let (id, binding, params) =
        nodes
            .ancestor_ids(c.node_id.get())
            .find_map(|id| match nodes.kind(id) {
                AstKind::Function(f) => Some((id, f.id.as_ref(), &f.params)),
                AstKind::ArrowFunctionExpression(a) if !executor(a) => Some((id, None, &a.params)),
                _ => None,
            })?;
    let mut target = p.resolve(target);
    // Look through the URL object and a fixed query, but never drop a
    // path suffix. A suffix like /jql changes which call this is.
    if let Expression::CallExpression(call) = target
        && name(&call.callee) == "toString"
        && call.arguments.is_empty()
    {
        target = p.resolve(call.callee.get_member_expr()?.object());
    }
    if let Expression::StaticMemberExpression(m) = target
        && m.property.name == "href"
    {
        target = p.resolve(&m.object);
    }
    if let Expression::BinaryExpression(b) = target
        && b.operator.as_str() == "+"
        && matches!(p.resolve(&b.right), Expression::StringLiteral(s) if s.value.as_str().is_some_and(|v|v.starts_with('?')))
    {
        target = p.resolve(&b.left);
    }
    let (key, prefix) = match target {
        Expression::BinaryExpression(b) if b.operator.as_str() == "+" => (
            &b.right,
            address(p, &b.left, bindings, 8).unwrap_or_default(),
        ),
        Expression::TemplateLiteral(t) => template_path(p, t, bindings)?,
        Expression::TaggedTemplateExpression(t) if name(&t.tag) == "route" => {
            template_path(p, &t.quasi, bindings)?
        }
        Expression::CallExpression(t)
            if matches!(name(&t.callee), "assumeTrustedRoute" | "route" | "URL") =>
        {
            (arg(&t.arguments, 0)?, String::new())
        }
        Expression::NewExpression(t) if name(&t.callee) == "URL" => {
            (arg(&t.arguments, 0)?, String::new())
        }
        _ => (target, String::new()),
    };
    let Expression::Identifier(reference) = p.resolve(key) else {
        return None;
    };
    let symbol = p.symbol(reference)?;
    let path = params.items.iter().position(|param| {
        matches!(&param.pattern, BindingPattern::BindingIdentifier(b) if b.symbol_id.get() == Some(symbol))
    })?;
    if p.sem.scoping().symbol_is_mutated(symbol) || prefix.contains(['?', '#']) {
        return None;
    }
    let owner = match nodes.parent_kind(id) {
        AstKind::VariableDeclarator(d) if let BindingPattern::BindingIdentifier(b) = &d.id => {
            Owner::Binding(b)
        }
        AstKind::MethodDefinition(m) => Owner::Method(class(p, c)?, p.src(m.key.span())),
        _ => Owner::Binding(binding?),
    };
    Some((
        owner,
        Client {
            site: (p.file.path.clone(), c.span.start),
            forge: direct == "requestJira",
            fetch: direct == "fetch",
            owner: nodes.kind(id).span(),
            path,
            prefix,
            verb,
        },
    ))
}

// The last interpolation before the query must end the path.
fn template_path<'a>(
    p: &Parsed<'a>,
    t: &'a TemplateLiteral<'a>,
    bindings: &Bindings,
) -> Option<(&'a Expression<'a>, String)> {
    let end = t
        .quasis
        .iter()
        .position(|q| q.value.raw.contains('?'))
        .unwrap_or(t.expressions.len());
    let tail = t.quasis.get(end)?.value.raw.as_str();
    if end == 0 || end > 32 || !(tail.is_empty() || tail.starts_with('?')) {
        return None;
    }
    let mut prefix = String::new();
    for i in 0..end {
        prefix.push_str(t.quasis[i].value.raw.as_str());
        if i + 1 < end {
            prefix.push_str(
                address(p, &t.expressions[i], bindings, 4)
                    .as_deref()
                    .unwrap_or("{...}"),
            );
        }
    }
    Some((&t.expressions[end - 1], prefix))
}

pub(super) fn class(p: &Parsed<'_>, c: &CallExpression<'_>) -> Option<u32> {
    p.sem
        .nodes()
        .ancestor_kinds(c.node_id.get())
        .find_map(|kind| match kind {
            AstKind::Class(d) => Some(d.span.start),
            _ => None,
        })
}

// A template can put the entire base URL in the first interpolation.
pub(super) fn without_base(url: &str) -> &str {
    url.strip_prefix('{')
        .and_then(|s| s.split_once('}'))
        .map(|(_, path)| path)
        .filter(|path| path.starts_with('/'))
        .unwrap_or(url)
}

// Generic clients also read unrelated services and storage keys. Only a
// Jira host or route makes a hole in their address a Jira warning.
fn unknown_resource(cat: &Catalogue, url: &str, forge: bool, fetch: bool) -> Option<Finding> {
    let url = url.split(['?', '#']).next()?;
    let (path, jira_host) = if let Some((_, rest)) = url.split_once("://") {
        let host = rest.split('/').next()?;
        if !host.ends_with(".atlassian.net") && host != "api.atlassian.com" {
            return None;
        }
        (&rest[host.len()..], true)
    } else {
        (without_base(url), false)
    };
    let jira_route = ["/rest/api/", "/rest/agile/", "/rest/software/"]
        .iter()
        .any(|prefix| path.starts_with(prefix));
    if !forge && !fetch {
        // After /rest/<api>/<version>/ the first segment names the resource.
        // A later hole may just be its id, even outside the catalogue.
        let resource = path.split('/').nth(if jira_route { 4 } else { 1 })?;
        if !(jira_host || jira_route) || !resource.starts_with('{') {
            return None;
        }
    } else if !forge && !jira_host && !jira_route && !path.starts_with('{') {
        return None;
    }
    (path.contains('{') && !known_path(cat, path, forge)).then_some(Finding::Choice)
}

impl Client {
    pub(super) fn read<'a>(
        &self,
        p: &Parsed<'a>,
        c: &'a CallExpression<'a>,
        bindings: &Bindings,
        cat: &Catalogue,
    ) -> Result<Option<Finding>, ()> {
        // Err keeps the request line when we could neither read nor list this use.
        let unreadable = || {
            let url = format!("{}{{...}}", self.prefix);
            unknown_resource(cat, &url, self.forge, self.fetch)
                .map(Some)
                .ok_or(())
        };
        let Some(target) = arg(&c.arguments, self.path) else {
            return unreadable();
        };
        if choice(p, target, bindings, cat, 6)
            || matches!(p.resolve(target), Expression::ConditionalExpression(t)
                if [&t.consequent, &t.alternate].iter().any(|branch|
                    address(p, branch, bindings, 6).is_some_and(|url| lookup(cat, "?", &url).is_some())))
        {
            return Ok(Some(Finding::Choice));
        }
        let Some(path) = address(p, target, bindings, 10) else {
            return unreadable();
        };
        let url = format!("{}{}", self.prefix, path);
        let verb = client_method(p, c, &self.verb);
        Ok(report(
            p,
            c,
            cat,
            &verb,
            &url,
            if self.forge { PARTIAL } else { OUTSIDE },
        )
        .map(Finding::Call)
        .or_else(|| unknown_resource(cat, &url, self.forge, self.fetch)))
    }
}

// Clients may pass the method separately, or spread the caller's
// options into fetch. A fixed method at the request site wins.
fn client_method<'a>(p: &Parsed<'a>, c: &'a CallExpression<'a>, verb: &str) -> String {
    if verb != "?" {
        return verb.into();
    }
    for arg in c.arguments.iter().filter_map(Argument::as_expression) {
        let expr = p.resolve(arg);
        let value = match method_property(expr) {
            Ok(Some(value)) => method_name(p.resolve(value)),
            _ => method_name(expr),
        };
        if matches!(
            value.as_str(),
            "GET" | "POST" | "DELETE" | "PATCH" | "PUT" | "HEAD" | "OPTIONS"
        ) {
            return value;
        }
    }
    verb.into()
}

struct Request<'a> {
    target: &'a Expression<'a>,
    verb: String,
    base: Option<&'a Expression<'a>>,
}

// Only treat a generic helper as a client when its first argument
// identifies an API client or the actual Forge route import.
fn request_context<'a>(p: &Parsed<'a>, first: &'a Expression<'a>) -> bool {
    let Expression::Identifier(i) = p.resolve(first) else {
        return false;
    };
    match p.decl(i) {
        Some(AstKind::ImportSpecifier(s)) => s.imported.name() == "route"
            && p.sem.nodes().ancestor_kinds(s.node_id.get()).any(
                |n| matches!(n, AstKind::ImportDeclaration(d) if d.source.value == "@forge/api"),
            ),
        _ => matches!(i.name.as_str(), "api" | "jira"),
    }
}

// A helper may take (site, path) or (path, options). An options object can
// be conditional, and a header such as 'Bearer ' + token is also a string.
fn helper_address<'a>(p: &Parsed<'a>, e: &'a Expression<'a>, bindings: &Bindings) -> bool {
    let readable = |part| {
        address(p, part, bindings, 10).is_some_and(|url| {
            let path = url.split(['?', '#']).next().unwrap_or_default();
            path.starts_with("rest/")
                || path.contains("/rest/")
                || path.starts_with('/')
                || path.starts_with("https://")
                || path.starts_with("http://")
                || (path.starts_with('{')
                    && matches!(
                        p.resolve(part),
                        Expression::TemplateLiteral(_) | Expression::TaggedTemplateExpression(_)
                    ))
        })
    };
    match p.resolve(e) {
        Expression::ConditionalExpression(c) => readable(&c.consequent) || readable(&c.alternate),
        _ => readable(e),
    }
}

fn request_parts<'a>(
    p: &Parsed<'a>,
    c: &'a CallExpression<'a>,
    direct: &str,
    receiver: Option<&'a Expression<'a>>,
    bindings: &Bindings,
) -> Option<Request<'a>> {
    let first = arg(&c.arguments, 0)?;
    let factory = matches!(p.resolve(&c.callee), Expression::CallExpression(call)
        if matches!(name(&call.callee),"create"|"extend"|"defaults") && client(p,&c.callee));
    let context =
        matches!(direct, "ask" | "request") && receiver.is_none() && request_context(p, first);
    let injected = match p.resolve(&c.callee) {
        Expression::LogicalExpression(l) => {
            matches!(l.operator.as_str(), "??" | "||")
                && name(&l.left) == "fetch"
                && name(&l.right) == "fetch"
        }
        Expression::Identifier(i) => matches!(p.decl(i),
            Some(AstKind::FormalParameter(param)) if param.type_annotation.as_ref()
                .is_some_and(|t| p.src(t.type_annotation.span()) == "typeof fetch")),
        _ => false,
    };
    let direct = if injected { "fetch" } else { direct };
    let helper = context
        || matches!(
            direct,
            "makeRequest"
                | "jiraRequest"
                | "fetchJira"
                | "jiraFetch"
                | "executeJiraRequest"
                | "agileFetch"
                | "fetchJson"
                | "fetchJSON"
                | "getJson"
                | "getJSON"
        );
    let mut verb = match direct {
        "get" | "post" | "put" | "patch" | "delete" | "del"
            if receiver.is_some_and(|r| client(p, r)) =>
        {
            Some(if direct == "del" {
                "DELETE".into()
            } else {
                direct.to_ascii_uppercase()
            })
        }
        _ if factory || helper => None,
        "fetch" | "axios" | "request" | "got" => None,
        _ if receiver.is_none()
            && matches!(
                package(p, &c.callee),
                Some(
                    "node-fetch" | "cross-fetch" | "axios" | "got" | "request" | "request-promise"
                )
            ) =>
        {
            None
        }
        _ => return None,
    };
    let mut target = first;
    let mut options = arg(&c.arguments, 1);
    if direct != "fetch"
        && let Some(url) = property(p, first, &["url", "uri", "path"])
    {
        target = url;
        options = Some(first);
    } else if verb.is_none()
        && direct != "fetch"
        && let Some(second) = options
    {
        let method = method_name(p.resolve(first));
        let site = context
            || matches!(p.resolve(first), Expression::Identifier(i)
                if matches!(i.name.as_str(), "ctx" | "context" | "api" | "site" | "baseUrl"));
        if matches!(method.as_str(), "GET" | "POST" | "PUT" | "DELETE" | "PATCH") {
            verb = Some(method);
            target = second;
        } else if matches!(
            direct,
            "jiraFetch" | "fetchJira" | "jiraRequest" | "executeJiraRequest"
        ) && site
            && let Some(third) = arg(&c.arguments, 2)
            && let method = method_name(p.resolve(second))
            && matches!(method.as_str(), "GET" | "POST" | "PUT" | "DELETE" | "PATCH")
            && address(p, third, bindings, 6)
                .is_none_or(|s| s.starts_with("/rest/") || s.starts_with("rest/"))
        {
            verb = Some(method);
            target = third;
            options = arg(&c.arguments, 3);
        } else if helper
            && matches!(
                p.resolve(first),
                Expression::Identifier(_) | Expression::ThisExpression(_)
            )
            && (helper_address(p, second, bindings)
                || (site && matches!(p.resolve(second), Expression::Identifier(_))))
        {
            target = second;
            options = arg(&c.arguments, 2);
        }
    }
    let verb =
        verb.unwrap_or_else(|| options.map_or_else(|| "GET".into(), |o| options_method(p, o)));
    let verb = if helper {
        client_method(p, c, &verb)
    } else {
        verb
    };
    let base = options
        .and_then(|o| base(p, o))
        .or_else(|| receiver.and_then(|r| base(p, r)))
        .or_else(|| if factory { base(p, &c.callee) } else { None });
    Some(Request { target, verb, base })
}

pub(super) enum Finding {
    Call(ReportedCall),
    Choice,
    UntracedHelper,
}

// A path in a branch or a helper argument is evidence for a warning only.
// A query value, options object or log message is not a request address.
pub(super) fn candidate<'a>(
    p: &Parsed<'a>,
    e: &'a Expression<'a>,
    bindings: &Bindings,
    cat: &Catalogue,
    depth: u8,
) -> bool {
    let known = |part| {
        address(p, part, bindings, 6).is_some_and(|url| {
            // A final interpolation can build a query from an object literal.
            // Keep its nested braces out of the endpoint comparison.
            let path = url.split(['?', '#']).next().unwrap_or_default();
            let last = path.rsplit('/').next().unwrap_or_default();
            let path = match last.split_once('{') {
                Some((name, hole)) if !name.is_empty() && hole.ends_with('}') => {
                    &path[..path.len() - hole.len() - 1]
                }
                _ => path,
            };
            lookup(cat, "?", path).is_some()
        })
    };
    match p.resolve(e) {
        Expression::ConditionalExpression(c) if known(&c.consequent) || known(&c.alternate) => true,
        e => known(e) || choice(p, e, bindings, cat, depth),
    }
}

fn uncertain_helper<'a>(
    p: &Parsed<'a>,
    c: &'a CallExpression<'a>,
    direct: &str,
    receiver: Option<&'a Expression<'a>>,
    bindings: &Bindings,
    cat: &Catalogue,
) -> bool {
    let helper = name(&c.callee);
    let possible = match helper {
        "get" | "post" | "_get" | "_post" | "json" => {
            receiver.is_none_or(|r| matches!(r, Expression::ThisExpression(_)))
        }
        "request" => {
            direct == "request"
                && arg(&c.arguments, 0).is_some_and(|first| {
                    matches!(
                        p.resolve(first),
                        Expression::Identifier(_) | Expression::ThisExpression(_)
                    )
                })
        }
        "req" | "api" | "requestJson" | "requestJSON" | "fetchJson" | "fetchJSON" | "fetchJira"
        | "callJira" | "jiraGet" | "jiraPost" | "jiraJson" | "jiraApi" => true,
        _ => helper.ends_with("Request") || helper.ends_with("Fetch"),
    };
    if !possible {
        return false;
    }
    for value in c.arguments.iter().filter_map(Argument::as_expression) {
        if address(p, value, bindings, 6).is_some_and(|url| {
            url.contains("://")
                && !url.contains(".atlassian.net/")
                && !url.contains("api.atlassian.com/")
        }) {
            break;
        }
        if candidate(p, value, bindings, cat, 6) {
            return true;
        }
        // Once the path is known, later arguments may be headers or a body.
        if helper_address(p, value, bindings) {
            break;
        }
    }
    false
}

// Follow the address only. A conditional in the query, a log argument
// or an unrelated variable with the same spelling is not a choice of paths.
pub(super) fn choice<'a>(
    p: &Parsed<'a>,
    e: &'a Expression<'a>,
    bindings: &Bindings,
    cat: &Catalogue,
    depth: u8,
) -> bool {
    let Some(next) = depth.checked_sub(1) else {
        return false;
    };
    let check = |e| choice(p, e, bindings, cat, next);
    let e = p.resolve(e);
    let template = |t: &'a TemplateLiteral<'a>| {
        t.expressions
            .iter()
            .zip(&t.quasis)
            .take_while(|(_, q)| !q.value.raw.contains(['?', '#']))
            .any(|(hole, _)| check(hole))
    };
    match e {
        Expression::Identifier(i) => bindings.branched(p, i),
        Expression::ConditionalExpression(c) => {
            if route(p, Some(e), bindings).0 != Route::NotReadable {
                return false;
            }
            let branch = |part| {
                address(p, part, bindings, 6).is_some_and(|url| lookup(cat, "?", &url).is_some())
            };
            (branch(&c.consequent) && branch(&c.alternate))
                || check(&c.consequent)
                || check(&c.alternate)
        }
        Expression::BinaryExpression(b) if b.operator.as_str() == "+" => {
            check(&b.left)
                || (!address(p, &b.left, bindings, 4).is_some_and(|s| s.contains(['?', '#']))
                    && check(&b.right))
        }
        Expression::LogicalExpression(l) => {
            candidate(p, &l.left, bindings, cat, next)
                || candidate(p, &l.right, bindings, cat, next)
        }
        Expression::TemplateLiteral(t) => template(t),
        Expression::TaggedTemplateExpression(t) => template(&t.quasi),
        Expression::NewExpression(n) if matches!(name(&n.callee), "URL" | "Request") => {
            arg(&n.arguments, 0).is_some_and(check)
        }
        Expression::StaticMemberExpression(m) if m.property.name == "href" => check(&m.object),
        Expression::CallExpression(c) if name(&c.callee) == "toString" => c
            .callee
            .get_member_expr()
            .is_some_and(|m| check(m.object())),
        Expression::CallExpression(c)
            if matches!(name(&c.callee), "assumeTrustedRoute" | "route") =>
        {
            arg(&c.arguments, 0).is_some_and(check)
        }
        Expression::CallExpression(c) if bindings.builder(p, c).is_none() => {
            matches!(c.callee.get_inner_expression(), Expression::Identifier(i) if bindings.branched(p, i))
                || c.arguments
                    .iter()
                    .filter_map(Argument::as_expression)
                    .any(|a| candidate(p, a, bindings, cat, next))
        }
        _ => false,
    }
}

pub(super) fn external<'a>(
    p: &Parsed<'a>,
    c: &'a CallExpression<'a>,
    direct: &str,
    receiver: Option<&'a Expression<'a>>,
    bindings: &Bindings,
    cat: &Catalogue,
) -> Option<Finding> {
    // A Forge import or binding can have the same local name as a helper.
    if matches!(
        direct,
        "requestJira" | "requestConfluence" | "requestBitbucket" | "requestGraph"
    ) {
        return None;
    }
    let warning = || {
        uncertain_helper(p, c, direct, receiver, bindings, cat).then_some(Finding::UntracedHelper)
    };
    let Some(Request { target, verb, base }) = request_parts(p, c, direct, receiver, bindings)
    else {
        return warning();
    };
    if choice(p, target, bindings, cat, 6) {
        return Some(Finding::Choice);
    }
    if let Expression::ConditionalExpression(choice) = p.resolve(target) {
        return [&choice.consequent, &choice.alternate]
            .into_iter()
            .find_map(|branch| {
                report(
                    p,
                    c,
                    cat,
                    &verb,
                    &address(p, branch, bindings, 10)?,
                    OUTSIDE,
                )
            })
            .map(Finding::Call);
    }
    let Some(mut url) = address(p, target, bindings, 10) else {
        return warning();
    };
    if !url.contains("://")
        && !url.contains("/rest/")
        && let Some(prefix) = base
        && let Some(root) = address(p, prefix, bindings, 10)
    {
        url = format!(
            "{}/{}",
            root.trim_end_matches('/'),
            url.trim_start_matches('/')
        );
    }
    report(p, c, cat, &verb, &url, OUTSIDE)
        .map(Finding::Call)
        .or_else(|| unknown_resource(cat, &url, false, false))
}

pub(super) fn partial<'a>(
    p: &Parsed<'a>,
    c: &'a CallExpression<'a>,
    cat: &Catalogue,
    bindings: &Bindings,
    target: &'a Expression<'a>,
    verb: &str,
) -> Option<ReportedCall> {
    let check = |e| report(p, c, cat, verb, &address(p, e, bindings, 10)?, PARTIAL);
    match p.resolve(target) {
        Expression::ConditionalExpression(choice) => {
            check(&choice.consequent).or_else(|| check(&choice.alternate))
        }
        e => check(e),
    }
}

fn report(
    p: &Parsed<'_>,
    c: &CallExpression<'_>,
    cat: &Catalogue,
    verb: &str,
    url: &str,
    message: &str,
) -> Option<ReportedCall> {
    let (entry, path) = lookup(cat, verb, url)?;
    Some(ReportedCall {
        id: id(p, c),
        file: p.file.path.clone(),
        line: p.line(c.span.start) as u64,
        method: verb.to_owned(),
        path,
        entry_id: entry.id.clone(),
        reason: Some(ReportedCallReason {
            message: message.into(),
            plan_for: entry.plan_for.clone(),
        }),
    })
}

fn lookup<'a>(cat: &'a Catalogue, verb: &str, url: &str) -> Option<(&'a Entry, String)> {
    let path = url.split(['?', '#']).next()?.trim_end_matches('/');
    let path = path
        .strip_prefix("rest/")
        .map(|rest| format!("/rest/{rest}"))
        .unwrap_or_else(|| path.to_owned());
    let start = path.find("/rest/")?;
    let original = &path[start..];
    // A trailing expression can supply a query. Keep a slash before a
    // hole, since /search/{resource} can be a different endpoint.
    let original = match original.rsplit_once('{') {
        Some((prefix, tail)) if tail.ends_with('}') && !prefix.ends_with('/') => prefix,
        _ => original,
    };
    let lookup = match original {
        "/rest/api/2/search" | "/rest/api/latest/search" => "/rest/api/3/search",
        _ => original,
    };
    let entry = cat
        .entries
        .iter()
        .filter(|e| {
            (e.method == verb || (verb == "?" && e.family.is_some()))
                && e.status != EntryStatus::Withdrawn
                && matches_path(&e.path, lookup)
        })
        .min_by_key(|e| (e.path.matches('{').count(), e.method != "GET"))?;
    Some((
        entry,
        if lookup == original {
            entry.path.clone()
        } else {
            original.to_owned()
        },
    ))
}
