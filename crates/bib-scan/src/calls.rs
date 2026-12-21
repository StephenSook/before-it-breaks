mod helpers;
mod http;
use crate::{parse::Parsed, *};
use bib_core::types::{
    CallFactsCall, CallFactsCaller as Caller, CallFactsLoop, CallFactsParams,
    CallFactsParamsFields, CallFactsParamsJql, CallFactsParamsMaxResults, CallFactsParamsStartAt,
    CallFactsReads, CallFactsRefusalFacts, EntryStatus, OtherUse, ScanReportUnreadable,
};
pub(crate) use helpers::Bindings;
pub(crate) use helpers::Links;
use oxc::{
    ast::{AstKind, ast::*},
    span::GetSpan,
};

pub(crate) fn name<'a>(e: &'a Expression<'a>) -> &'a str {
    match e.get_inner_expression() {
        Expression::StaticMemberExpression(m) => m.property.name.as_str(),
        Expression::Identifier(i) => i.name.as_str(),
        Expression::ComputedMemberExpression(m) => match &m.expression {
            Expression::StringLiteral(s) => s.value.as_str().unwrap_or_default(),
            _ => "",
        },
        _ => "",
    }
}

fn method_name(e: &Expression<'_>) -> String {
    match e {
        Expression::StringLiteral(s) => s.value.as_str().unwrap_or_default().to_ascii_uppercase(),
        Expression::TemplateLiteral(t) if t.expressions.is_empty() => {
            t.quasis[0].value.raw.as_str().to_ascii_uppercase()
        }
        _ => "?".into(),
    }
}

fn method(p: &Parsed<'_>, options: Option<&Argument<'_>>) -> String {
    match options {
        None => "GET".into(),
        Some(arg) => arg
            .as_expression()
            .map_or_else(|| "?".into(), |e| options_method(p, e)),
    }
}

fn options_method(p: &Parsed<'_>, e: &Expression<'_>) -> String {
    match method_property(p.resolve(e)) {
        Ok(Some(value)) => method_name(p.resolve(value)),
        Ok(None) => "GET".into(),
        Err(()) => "?".into(),
    }
}

// A computed key or spread after the last method can override it.
fn method_property<'a>(e: &'a Expression<'a>) -> Result<Option<&'a Expression<'a>>, ()> {
    let Expression::ObjectExpression(obj) = e else {
        return Err(());
    };
    for x in obj.properties.iter().rev() {
        let ObjectPropertyKind::ObjectProperty(k) = x else {
            return Err(());
        };
        if k.key.static_name().ok_or(())? == "method" {
            return Ok(Some(&k.value));
        }
    }
    Ok(None)
}

fn identity(p: &Parsed<'_>, e: &Expression<'_>, depth: u8) -> Identity {
    if depth > 4 {
        return Identity::Unknown;
    }
    match p.resolve(e) {
        Expression::CallExpression(c) => match name(&c.callee) {
            "asUser" => Identity::User,
            "asApp" => Identity::App,
            _ => {
                let Expression::Identifier(id) = c.callee.get_inner_expression() else {
                    return Identity::Unknown;
                };
                let body = match p.decl(id) {
                    Some(AstKind::Function(f)) => f.body.as_deref(),
                    Some(AstKind::VariableDeclarator(d)) => match &d.init {
                        Some(Expression::ArrowFunctionExpression(a)) => match &a.body {
                            ArrowFunctionBody::FunctionBody(b) => Some(b.as_ref()),
                            e => {
                                return e
                                    .as_expression()
                                    .map_or(Identity::Unknown, |x| identity(p, x, depth + 1));
                            }
                        },
                        _ => None,
                    },
                    _ => None,
                };
                match body.and_then(|b| b.statements.last()) {
                    Some(Statement::ReturnStatement(r)) => r
                        .argument
                        .as_ref()
                        .map_or(Identity::Unknown, |x| identity(p, x, depth + 1)),
                    Some(Statement::ExpressionStatement(s)) => {
                        identity(p, &s.expression, depth + 1)
                    }
                    _ => Identity::Unknown,
                }
            }
        },
        Expression::AwaitExpression(a) => identity(p, &a.argument, depth + 1),
        _ => Identity::Unknown,
    }
}

fn route<'a>(
    p: &Parsed<'a>,
    arg: Option<&'a Expression<'a>>,
    bindings: &Bindings,
) -> (Route, String) {
    let Some(e) = arg.map(|e| p.resolve(e)) else {
        return (Route::NotReadable, String::new());
    };
    if let Expression::ConditionalExpression(c) = e {
        let a = literal_route(p, Some(&c.consequent), bindings);
        let b = literal_route(p, Some(&c.alternate), bindings);
        if a.0 == b.0 {
            if a.1 == b.1 || adds_token(&a.1, &b.1) {
                return b;
            }
            if adds_token(&b.1, &a.1) {
                return a;
            }
        }
        return (Route::NotReadable, String::new());
    }
    literal_route(p, Some(e), bindings)
}

// A conditional may add the token at any position. The endpoint and
// all other parameters must still be identical in both branches.
fn adds_token(later: &str, first: &str) -> bool {
    let Some((path, query)) = later.split_once('?') else {
        return false;
    };
    let (base, original) = first.split_once('?').unwrap_or((first, ""));
    let mut remaining = query
        .split('&')
        .filter(|s| !s.starts_with("nextPageToken="));
    path == base
        && query
            .split('&')
            .filter(|s| s.starts_with("nextPageToken="))
            .count()
            == 1
        && if original.is_empty() {
            remaining.next().is_none()
        } else {
            remaining.eq(original.split('&'))
        }
}

fn literal_route<'a>(
    p: &Parsed<'a>,
    arg: Option<&'a Expression<'a>>,
    bindings: &Bindings,
) -> (Route, String) {
    let Some(mut e) = arg.map(|e| p.resolve(e)) else {
        return (Route::NotReadable, String::new());
    };
    let mut kind = Route::String;
    if let Expression::CallExpression(c) = e
        && name(&c.callee) == "assumeTrustedRoute"
        && let Some(a) = c.arguments.first().and_then(Argument::as_expression)
    {
        kind = Route::TrustedRoute;
        e = p.resolve(a);
    }
    let t = match e {
        Expression::Identifier(_) if let Some((k, url)) = bindings.value(p, e) => {
            return (k, url.into());
        }
        Expression::CallExpression(c) if let Some(path) = bindings.builder(p, c) => return path,
        Expression::BinaryExpression(b) if b.operator.as_str() == "+" => {
            let mut parts = vec![];
            let mut part = e;
            while let Expression::BinaryExpression(sum) = part
                && sum.operator.as_str() == "+"
            {
                parts.push(&sum.right);
                part = sum.left.get_inner_expression();
            }
            let mut path = String::new();
            for part in std::iter::once(part).chain(parts.into_iter().rev()) {
                match p.resolve(part) {
                    Expression::StringLiteral(s) => {
                        path.push_str(s.value.as_str().unwrap_or_default())
                    }
                    i if let Some((_, value)) = bindings.value(p, i) => path.push_str(value),
                    _ if path.starts_with('/') => path.push_str("{...}"),
                    _ => return (Route::NotReadable, String::new()),
                }
            }
            return (kind, path);
        }
        Expression::TaggedTemplateExpression(t) => {
            kind = Route::RouteTag;
            &t.quasi
        }
        Expression::TemplateLiteral(t) => t.as_ref(),
        Expression::StringLiteral(s) => return (kind, s.value.as_str().unwrap_or_default().into()),
        _ => return (Route::NotReadable, String::new()),
    };
    let mut url = String::new();
    for (i, q) in t.quasis.iter().enumerate() {
        url.push_str(q.value.raw.as_str());
        if let Some(e) = t.expressions.get(i) {
            if !url.contains('?') {
                match p.resolve(e) {
                    Expression::StringLiteral(s) => {
                        url.push_str(s.value.as_str().unwrap_or_default());
                        continue;
                    }
                    i if let Some((_, value)) = bindings.value(p, i) => {
                        url.push_str(value);
                        continue;
                    }
                    _ => {}
                }
            }
            url.push('{');
            // A slash or optional chain in a hole is not part of the URL.
            let text = p.src(e.span());
            if !url.contains('?') && text.contains(['?', '/', '#']) {
                url.push_str("...");
            } else {
                url.push_str(text);
            }
            url.push('}');
        }
    }
    (kind, url)
}

fn product_path<'a>(caller: &str, path: &'a str) -> &'a str {
    let prefix = match caller {
        "requestBitbucket" => "/2.0",
        "requestConfluence" => "/wiki/api/v2",
        _ => return path,
    };
    path.strip_prefix(prefix)
        .filter(|s| s.starts_with('/'))
        .unwrap_or(path)
}

fn belongs_to(caller: &str, path: &str) -> bool {
    match path.split('/').nth(1) {
        Some("rest" | "aql" | "object") => matches!(caller, "requestJira" | "fetch"),
        Some("wiki" | "pages") => caller == "requestConfluence",
        Some(
            "repositories" | "user" | "snippets" | "workspaces" | "pullrequests" | "addon"
            | "users" | "teams",
        ) => caller == "requestBitbucket",
        _ => false,
    }
}

fn matches_part(pattern: &str, part: &str, content_ids: bool) -> bool {
    if part == pattern {
        return true;
    }
    if pattern == "{repo_name}-issues-{task_id}.zip" {
        return part
            .strip_suffix(".zip")
            .and_then(|s| s.split_once("-issues-"))
            .is_some_and(|(repo, task)| !repo.is_empty() && !task.is_empty());
    }
    if !pattern.starts_with('{') || !pattern.ends_with('}') || matches!(part, "" | "." | "..") {
        return false;
    }
    if part.starts_with('{') && part.ends_with('}') && part.len() > 2 {
        return true;
    }
    if part.contains(['{', '}', '$']) {
        return false;
    }
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    match pattern {
        "{id}" if content_ids => digits(part),
        "{epicId}" | "{boardId}" | "{sprintId}" => digits(part),
        "{epicIdOrKey}" => {
            digits(part)
                || part.split_once('-').is_some_and(|(key, n)| {
                    key.starts_with(|c: char| c.is_ascii_alphabetic())
                        && key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
                        && digits(n)
                })
        }
        _ => true,
    }
}

fn matches_path(pattern: &str, path: &str) -> bool {
    // A literal like /content/search names a separate operation. Jira also
    // uses {id}, so limit the numeric rule to Confluence content routes.
    let content_ids = pattern.starts_with("/wiki/rest/api/content/")
        || pattern.starts_with("/pages/")
        || pattern.starts_with("/blogposts/");
    let mut parts = path.split('/');
    pattern.split('/').all(|seg| {
        parts
            .next()
            .is_some_and(|part| matches_part(seg, part, content_ids))
    }) && parts.next().is_none()
}

/// A paging repair keeps the original entry id even on the replacement route.
pub fn at_replacement(entry: &Entry, path: &str) -> bool {
    entry
        .replacement
        .as_ref()
        .is_some_and(|next| matches_path(&next.path, path) && !matches_path(&entry.path, path))
}

fn which(entry: &Entry) -> Endpoint {
    let rest = entry.path.trim_start_matches("/rest/agile/1.0/");
    match rest.split('/').collect::<Vec<_>>().as_slice() {
        ["board", _, "issue"] => Endpoint::V1,
        ["board", _, "backlog"] => Endpoint::V2,
        ["board", _, "epic", "none", "issue"] => Endpoint::V4,
        ["board", _, "epic", _, "issue"] => Endpoint::V3,
        ["board", _, "sprint", _, "issue"] => Endpoint::V5,
        ["epic", "none", "issue"] => Endpoint::V7,
        ["epic", _, "issue"] => Endpoint::V6,
        ["sprint", _, "issue"] => Endpoint::V8,
        _ if entry.family == Some(Family::WorkflowSearch) => Endpoint::WorkflowSearch,
        _ => Endpoint::Search,
    }
}

pub(crate) fn id(p: &Parsed<'_>, c: &CallExpression<'_>) -> String {
    format!(
        "{}:{}:{}:{}",
        p.file.path,
        c.span.start,
        c.span.end,
        hash(p.src(c.span))
    )
}

fn request<'a>(
    p: &Parsed<'a>,
    c: &'a CallExpression<'a>,
) -> (&'a str, Option<&'a Expression<'a>>, Identity) {
    let callee = p.resolve(&c.callee);
    let mut receiver = callee.get_member_expr().map(|m| m.object());
    let mut product = name(callee);
    let mut who = Identity::Unknown;
    match callee {
        Expression::Identifier(i) => match p.decl(i) {
            // A local function can shadow a global client. Follow the
            // binding in helpers instead of guessing from its name.
            Some(AstKind::Function(_)) => product = "",
            Some(AstKind::ImportSpecifier(s)) => {
                product = s.imported.name().as_str();
                if p.sem.nodes().ancestor_kinds(s.node_id.get()).any(|n| matches!(n,AstKind::ImportDeclaration(d) if matches!(d.source.value.as_str(),Some("@forge/api"|"@forge/bridge")))){
                    who=Identity::User;
                }
            }
            Some(AstKind::VariableDeclarator(d))
                if let BindingPattern::ObjectPattern(o) = &d.id =>
            {
                if let Some(prop) = o.properties.iter().find(|prop| {
                    prop.value
                        .get_identifier_name()
                        .is_some_and(|n| n == i.name)
                }) {
                    if let PropertyKey::StaticIdentifier(key) = &prop.key {
                        product = key.name.as_str();
                    }
                    receiver = d.init.as_ref();
                }
            }
            _ => {}
        },
        Expression::ComputedMemberExpression(m) => {
            if let Expression::StringLiteral(key) = p.resolve(&m.expression) {
                product = key.value.as_str().unwrap_or_default();
            }
        }
        _ => {}
    }
    if let Some(r) = receiver {
        who = if name(p.resolve(r)) == "bridge" {
            Identity::User
        } else {
            identity(p, r, 0)
        };
    }
    (product, receiver, who)
}

pub(crate) fn collect(
    p: &Parsed<'_>,
    files: &[SourceFile],
    cat: &Catalogue,
    links: &mut Links,
    report: &mut ScanReport,
    text: &mut untraced::Check<'_>,
) {
    let bindings = links.bindings(p, files, text.begin(p));
    let mut writes = std::collections::HashSet::new();
    let nodes = p.sem.nodes();
    let server=nodes.iter().any(|n|matches!(n.kind(),AstKind::StringLiteral(lit) if matches!(lit.value.as_str(),Some("Server"|"Data Center"|"DataCenter")) && matches!(nodes.parent_kind(n.id()),AstKind::BinaryExpression(_))));
    let connect=nodes.iter().any(|n|matches!(n.kind(),AstKind::ImportDeclaration(i) if i.source.value=="atlassian-connect-express"));
    for node in nodes.iter() {
        if let AstKind::ImportDeclaration(i) = node.kind() {
            let pkg = i.source.value.as_str().unwrap_or_default();
            match pkg {
                "@forge/sql" => report.other_uses.push(OtherUse::Sql),
                "@forge/llm" => report.other_uses.push(OtherUse::Llm),
                "@forge/kvs" | "@forge/storage" => report.other_uses.push(OtherUse::Storage),
                _ if !pkg.starts_with(['.', '/']) && !pkg.starts_with("@forge/") => {
                    report.other_uses.push(OtherUse::UnknownPackage)
                }
                _ => {}
            }
        }
        let AstKind::CallExpression(c) = node.kind() else {
            continue;
        };
        let (direct, receiver, identity) = request(p, c);
        let wrapper = bindings.forward(p, c, links);
        let wrapped = wrapper.is_some();
        let (product, who, index, forwarded_method, json) = match wrapper {
            Some((product, who, path, verb, json)) => (product, who, path, Some(verb), json),
            None => (direct, identity, 0, None, false),
        };
        let unreadable = || ScanReportUnreadable {
            file: p.file.path.clone(),
            line: p.line(c.span.start) as u64,
            why: format!(
                "We could not read the address of this call ({}:{}). We did not check it and did not change it.",
                p.file.path,
                p.line(c.span.start)
            ),
        };
        if receiver.is_some_and(|r| name(r) == "storage") {
            report.other_uses.push(OtherUse::Storage);
        }
        let scope = || {
            nodes.ancestor_ids(node.id()).find(|id| {
                matches!(
                    nodes.kind(*id),
                    AstKind::Function(_) | AstKind::ArrowFunctionExpression(_)
                )
            })
        };
        if !wrapped
            && let Some((found, forge)) = bindings.client(p, c, links, cat, text).or_else(|| {
                http::external(p, c, direct, receiver, &bindings, cat, text)
                    .map(|found| (found, false))
            })
        {
            let http::Finding::Call(found) = found else {
                links.unknown.push((c.span.start, unreadable(), None));
                continue;
            };
            if found.method != "GET" && !(found.method == "POST" && found.path.ends_with("/search"))
            {
                report.other_uses.push(OtherUse::Writes);
                writes.insert(scope());
            }
            if !forge {
                report.other_uses.push(OtherUse::OtherSites);
            }
            report.report_only.push(found);
            continue;
        }
        match product {
            "requestConfluence" | "requestBitbucket" | "requestGraph" | "requestJira" | "fetch" => {
            }
            "" if receiver.is_some() && who != Identity::Unknown => {
                links.unknown.push((c.span.start, unreadable(), None));
                continue;
            }
            _ => continue,
        }
        let target = c.arguments.get(index).and_then(Argument::as_expression);
        if product == "requestJira" && target.is_some_and(|e| http::choice(p, e, &bindings, cat, 6))
        {
            links.unknown.push((c.span.start, unreadable(), None));
            continue;
        }
        let (kind, url) = route(p, target, &bindings);
        let (address, query) = url.split_once('?').unwrap_or((&url, ""));
        let path = address
            .split_once("://")
            .and_then(|(_, rest)| rest.find('/').map(|n| &rest[n..]))
            .unwrap_or(address);
        if product == "fetch"
            && !path.starts_with("/rest/")
            && !address.contains(".atlassian.net/")
            && !address.contains("api.atlassian.com/")
            && !address.is_empty()
            && !address.starts_with('{')
        {
            report.other_uses.push(OtherUse::OtherSites);
            continue;
        }
        let verb = forwarded_method.unwrap_or_else(|| method(p, c.arguments.get(1)));
        let scope = scope();
        if verb != "GET"
            && verb != "?"
            && !(verb == "POST" && path.starts_with("/rest/api/3/search"))
        {
            report.other_uses.push(OtherUse::Writes);
            writes.insert(scope);
        }
        let partial = || {
            if product != "requestJira" {
                return None;
            }
            let target = c.arguments.get(index)?.as_expression()?;
            http::partial(p, c, cat, &bindings, target, &verb)
        };
        if !path.starts_with('/') || verb == "?" || kind == Route::NotReadable {
            if let Some((found, branch)) = partial() {
                text.cover(p, branch, &bindings);
                report.report_only.push(found);
            } else {
                let source = target
                    .filter(|_| path.starts_with('/') && kind != Route::NotReadable)
                    .and_then(|e| text.source(p, e, &bindings));
                links.unknown.push((c.span.start, unreadable(), source));
            }
            continue;
        }
        let path = product_path(product, path);
        let offset = query.split('&').any(|q| q.starts_with("startAt="));
        let entry = cat
            .entries
            .iter()
            .filter(|e| {
                e.method == verb
                    && belongs_to(product, &e.path)
                    && (matches_path(&e.path, path)
                        || (matches!(e.family, Some(Family::BoardIssues | Family::Search))
                            && e.replacement
                                .as_ref()
                                .is_some_and(|r| r.method == verb && matches_path(&r.path, path))))
            })
            .min_by_key(|e| e.path.matches('{').count())
            .filter(|e| e.status != EntryStatus::Withdrawn);
        let Some(entry) = entry else {
            if let Some((found, branch)) = partial() {
                text.cover(p, branch, &bindings);
                report.report_only.push(found);
                continue;
            }
            // A template for an unknown resource may select a retiring route.
            // A recognized replacement with a variable id is still readable.
            let known = (product == "requestConfluence" && matches_path("/blogposts/{id}", path))
                || matches_path("/rest/api/3/issue/{id}", path)
                || matches_path("/rest/api/2/issue/{id}", path)
                || (product == "requestJira"
                    && matches_path("/rest/agile/1.0/sprint/{sprintId}/properties/{key}", path))
                || cat.entries.iter().any(|e| {
                    matches_path(&e.path, path)
                        || e.count_call
                            .as_deref()
                            .and_then(|call| call.split_whitespace().nth(1))
                            .is_some_and(|url| {
                                matches_path(url.split('?').next().unwrap_or_default(), path)
                            })
                        || e.replacement
                            .as_ref()
                            .is_some_and(|r| matches_path(&r.path, path))
                });
            if path.contains('{') && !known {
                let source = target.and_then(|e| text.source(p, e, &bindings));
                links.unknown.push((c.span.start, unreadable(), source));
            } else {
                report.other_atlassian_calls += 1;
            }
            continue;
        };
        // Derive our moved catalogue from the same ten replacements as the page.
        let moved = !matches_path(&entry.path, path);
        if moved {
            report.uses_moved = Some(true);
        }
        // Keep unsupported Confluence reads in the report, with a reason.
        let mut reason = None;
        let mut confluence = None;
        let family = if product == "requestConfluence"
            && verb == "GET"
            && recipes::confluence::supports(entry)
        {
            let result = if wrapped {
                Err("We cannot follow this Confluence helper.".into())
            } else {
                recipes::confluence::plan(p, c, entry)
            };
            match result {
                Ok(plan) => {
                    confluence = Some(plan);
                    Some(Family::Confluence)
                }
                Err(message) => {
                    reason = Some(bib_core::types::ReportedCallReason {
                        message,
                        plan_for: entry.plan_for.clone(),
                    });
                    None
                }
            }
        } else {
            entry.family
        };
        let Some(family) = family.filter(|_| {
            (product != "fetch" || moved)
                && entry.status != EntryStatus::Unknown
                && matches!(verb.as_str(), "GET" | "POST")
        }) else {
            if let Some(target) = target {
                text.cover(p, target, &bindings);
            }
            report.report_only.push(ReportedCall {
                id: id(p, c),
                file: p.file.path.clone(),
                line: p.line(c.span.start) as u64,
                method: verb,
                path: entry.path.clone(),
                entry_id: entry.id.clone(),
                reason,
            });
            continue;
        };
        let caller = match product {
            "requestConfluence" => Caller::RequestConfluence,
            _ if wrapped => Caller::Wrapper,
            _ if receiver.is_none_or(|r| name(p.resolve(r)) == "bridge") => {
                Caller::BridgeRequestJira
            }
            _ => Caller::RequestJira,
        };
        let mut facts = CallFacts {
            id: id(p, c),
            file: p.file.path.clone(),
            line: p.line(c.span.start) as u64,
            already_moved: moved.then_some(true),
            call: CallFactsCall {
                method: if verb == "POST" {
                    Method::Post
                } else {
                    Method::Get
                },
                family,
                path: path.into(),
                entry_id: entry.id.clone(),
                which: if confluence.is_some() {
                    Endpoint::Confluence
                } else {
                    which(entry)
                },
            },
            caller,
            r#as: who,
            route: kind,
            params: CallFactsParams {
                start_at: CallFactsParamsStartAt {
                    kind: StartKind::None,
                    value: None,
                },
                max_results: CallFactsParamsMaxResults {
                    kind: MaxKind::None,
                    value: None,
                },
                jql: CallFactsParamsJql {
                    kind: JqlKind::None,
                    bounded: Bounded::Unknown,
                },
                fields: CallFactsParamsFields {
                    kind: FieldsKind::None,
                    names: None,
                },
                expand: vec![],
                validate_query: None,
                properties: None,
            },
            reads: CallFactsReads {
                total: Total::No,
                start_at: false,
                max_results: false,
                is_last: false,
                issues: Issues::No,
                field_paths: vec![],
                body_escapes: Escape::No,
            },
            r#loop: CallFactsLoop {
                kind: LoopKind::None,
                stops: vec![],
                cap: None,
            },
            fallback_value: None,
            scopes: vec![],
            unread: vec![],
            refusal_facts: CallFactsRefusalFacts {
                writes_then_searches: family == Family::Search && writes.contains(&scope),
                also_data_center: server,
                connect_sign_in: connect,
            },
        };
        let missing = if let Some(plan) = confluence {
            facts.reads.field_paths = plan.fields;
            facts.params.expand = plan.expand;
            false
        } else {
            needs::analyze(p, c, query, &mut facts, json)
        };
        if moved {
            if missing {
                let replacement = entry.replacement.as_ref().expect("matched replacement");
                facts.call.entry_id = format!("{} {}", replacement.method, replacement.path);
                if product == "fetch" {
                    facts.caller = Caller::Fetch;
                }
            } else if offset && product != "fetch" {
                // The existing offset-loop repair has a different cause.
                facts.already_moved = None;
            } else {
                report.other_atlassian_calls += 1;
                continue;
            }
        }
        let entry = entry::find(p, c, &entry.path, facts.r#loop.kind == LoopKind::Recursion);
        report.entries.insert(facts.id.clone(), entry);
        report.calls.push(facts);
        if let Some(target) = target {
            text.cover(p, target, &bindings);
        }
    }
}
