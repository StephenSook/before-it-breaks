use crate::{parse::Parsed, *};
use bib_core::types::{
    CallFactsCall, CallFactsCaller as Caller, CallFactsLoop, CallFactsParams,
    CallFactsParamsFields, CallFactsParamsJql, CallFactsParamsMaxResults, CallFactsParamsStartAt,
    CallFactsReads, CallFactsRefusalFacts, EntryStatus, OtherUse, ScanReportUnreadable,
};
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

fn method(p: &Parsed<'_>, c: &CallExpression<'_>) -> String {
    let Some(arg) = c.arguments.get(1) else {
        return "GET".into();
    };
    let Some(Expression::ObjectExpression(obj)) = arg.as_expression().map(|e| p.resolve(e)) else {
        return "?".into();
    };
    for x in obj.properties.iter().rev() {
        let ObjectPropertyKind::ObjectProperty(k) = x else {
            return "?".into();
        };
        let Some(key) = k.key.static_name() else {
            return "?".into();
        };
        if key == "method" {
            return match p.resolve(&k.value) {
                Expression::StringLiteral(s) => {
                    s.value.as_str().unwrap_or_default().to_ascii_uppercase()
                }
                _ => "?".into(),
            };
        }
    }
    "GET".into()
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

fn route<'a>(p: &Parsed<'a>, arg: Option<&'a Expression<'a>>) -> (Route, String) {
    let Some(e) = arg.map(|e| p.resolve(e)) else {
        return (Route::NotReadable, String::new());
    };
    if let Expression::ConditionalExpression(c) = e {
        let a = literal_route(p, Some(&c.consequent));
        let b = literal_route(p, Some(&c.alternate));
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
    literal_route(p, Some(e))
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

fn literal_route<'a>(p: &Parsed<'a>, arg: Option<&'a Expression<'a>>) -> (Route, String) {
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
            url.push('{');
            url.push_str(p.src(e.span()));
            url.push('}');
        }
    }
    (kind, url)
}

fn matches_path(pattern: &str, path: &str) -> bool {
    let mut parts = path.split('/');
    pattern.split('/').all(|seg| {
        parts.next().is_some_and(|s| {
            s == seg || (seg.starts_with('{') && seg.ends_with('}') && !s.is_empty())
        })
    }) && parts.next().is_none()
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

pub(crate) fn collect(p: &Parsed<'_>, cat: &Catalogue, report: &mut ScanReport) {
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
        let (product, receiver, who) = request(p, c);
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
        match product {
            "requestConfluence" | "requestBitbucket" | "requestGraph" | "requestJira" | "fetch" => {
            }
            "" if receiver.is_some() && who != Identity::Unknown => {
                report.unreadable.push(unreadable());
                continue;
            }
            _ => continue,
        }
        let (kind, url) = route(p, c.arguments.first().and_then(Argument::as_expression));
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
        let verb = method(p, c);
        let scope = nodes.ancestor_ids(node.id()).find(|id| {
            matches!(
                nodes.kind(*id),
                AstKind::Function(_) | AstKind::ArrowFunctionExpression(_)
            )
        });
        if verb != "GET"
            && verb != "?"
            && !(verb == "POST" && path.starts_with("/rest/api/3/search"))
        {
            report.other_uses.push(OtherUse::Writes);
            writes.insert(scope);
        }
        if !path.starts_with('/') || verb == "?" || kind == Route::NotReadable {
            report.unreadable.push(unreadable());
            continue;
        }
        let jira = matches!(product, "requestJira" | "fetch");
        let entry = cat
            .entries
            .iter()
            .filter(|e| {
                e.family.is_some()
                    && e.status != EntryStatus::Withdrawn
                    && e.status != EntryStatus::Unknown
                    && jira
                    && e.method == verb
                    && (matches_path(&e.path, path)
                        || (e
                            .replacement
                            .as_ref()
                            .is_some_and(|r| matches_path(&r.path, path))
                            && query.split('&').any(|q| q.starts_with("startAt="))))
            })
            .max_by_key(|e| e.path.split('/').filter(|s| !s.starts_with('{')).count());
        let Some((entry, family)) = entry.and_then(|e| e.family.map(|family| (e, family))) else {
            // A template for an unknown resource may select a retiring route.
            // A recognized replacement with a variable id is still readable.
            let known = matches_path("/rest/api/3/issue/{id}", path)
                || matches_path("/rest/api/2/issue/{id}", path)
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
                report.unreadable.push(unreadable());
            } else {
                report.other_atlassian_calls += 1;
            }
            continue;
        };
        let caller = match product {
            "fetch" => Caller::Fetch,
            _ if receiver.is_none_or(|r| name(p.resolve(r)) == "bridge") => {
                Caller::BridgeRequestJira
            }
            _ => Caller::RequestJira,
        };
        let mut facts = CallFacts {
            id: id(p, c),
            file: p.file.path.clone(),
            line: p.line(c.span.start) as u64,
            call: CallFactsCall {
                method: if verb == "POST" {
                    Method::Post
                } else {
                    Method::Get
                },
                family,
                path: path.into(),
                entry_id: entry.id.clone(),
                which: which(entry),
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
        needs::analyze(p, c, query, &mut facts);
        let entry = entry::find(p, c.node_id.get(), facts.r#loop.kind == LoopKind::Recursion);
        report.entries.insert(facts.id.clone(), entry);
        report.calls.push(facts);
    }
}
