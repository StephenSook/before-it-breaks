use crate::{parse::Parsed, *};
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

fn identity(p: &Parsed<'_>, e: &Expression<'_>, depth: u8) -> &'static str {
    if depth > 4 {
        return "unknown";
    }
    match p.resolve(e) {
        Expression::CallExpression(c) => match name(&c.callee) {
            "asUser" => "user",
            "asApp" => "app",
            _ => {
                let Expression::Identifier(id) = c.callee.get_inner_expression() else {
                    return "unknown";
                };
                let body = match p.decl(id) {
                    Some(AstKind::Function(f)) => f.body.as_deref(),
                    Some(AstKind::VariableDeclarator(d)) => match &d.init {
                        Some(Expression::ArrowFunctionExpression(a)) => match &a.body {
                            ArrowFunctionBody::FunctionBody(b) => Some(b.as_ref()),
                            e => {
                                return e
                                    .as_expression()
                                    .map_or("unknown", |x| identity(p, x, depth + 1));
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
                        .map_or("unknown", |x| identity(p, x, depth + 1)),
                    Some(Statement::ExpressionStatement(s)) => {
                        identity(p, &s.expression, depth + 1)
                    }
                    _ => "unknown",
                }
            }
        },
        Expression::AwaitExpression(a) => identity(p, &a.argument, depth + 1),
        _ => "unknown",
    }
}

fn route<'a>(p: &Parsed<'a>, arg: Option<&'a Expression<'a>>) -> (&'static str, String) {
    let Some(e) = arg.map(|e| p.resolve(e)) else {
        return ("not-readable", String::new());
    };
    if let Expression::ConditionalExpression(c) = e {
        let a = literal_route(p, Some(&c.consequent));
        let b = literal_route(p, Some(&c.alternate));
        if a == b
            || (a.0 == b.0
                && a.1.strip_prefix(&b.1).is_some_and(|tail| {
                    tail.starts_with("&nextPageToken=") || tail.starts_with("?nextPageToken=")
                }))
        {
            return b;
        }
        return ("not-readable", String::new());
    }
    literal_route(p, Some(e))
}

fn literal_route<'a>(p: &Parsed<'a>, arg: Option<&'a Expression<'a>>) -> (&'static str, String) {
    let Some(mut e) = arg.map(|e| p.resolve(e)) else {
        return ("not-readable", String::new());
    };
    let mut kind = "string";
    if let Expression::CallExpression(c) = e
        && name(&c.callee) == "assumeTrustedRoute"
        && let Some(a) = c.arguments.first().and_then(Argument::as_expression)
    {
        kind = "trusted-route";
        e = p.resolve(a);
    }
    let t = match e {
        Expression::TaggedTemplateExpression(t) => {
            kind = "route-tag";
            &t.quasi
        }
        Expression::TemplateLiteral(t) => t.as_ref(),
        Expression::StringLiteral(s) => return (kind, s.value.as_str().unwrap_or_default().into()),
        _ => return ("not-readable", String::new()),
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

fn which(entry: &Entry) -> &'static str {
    let rest = entry.path.trim_start_matches("/rest/agile/1.0/");
    match rest.split('/').collect::<Vec<_>>().as_slice() {
        ["board", _, "issue"] => "1",
        ["board", _, "backlog"] => "2",
        ["board", _, "epic", "none", "issue"] => "4",
        ["board", _, "epic", _, "issue"] => "3",
        ["board", _, "sprint", _, "issue"] => "5",
        ["epic", "none", "issue"] => "7",
        ["epic", _, "issue"] => "6",
        ["sprint", _, "issue"] => "8",
        _ if entry.family.as_deref() == Some("workflow-search") => "workflow-search",
        _ => "search",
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

pub(crate) fn collect(p: &Parsed<'_>, cat: &Catalogue, report: &mut ScanReport) {
    let mut writes = std::collections::HashSet::new();
    let nodes = p.sem.nodes();
    let server=nodes.iter().any(|n|matches!(n.kind(),AstKind::StringLiteral(lit) if matches!(lit.value.as_str(),Some("Server"|"Data Center"|"DataCenter")) && matches!(nodes.parent_kind(n.id()),AstKind::BinaryExpression(_))));
    let connect=nodes.iter().any(|n|matches!(n.kind(),AstKind::ImportDeclaration(i) if i.source.value=="atlassian-connect-express"));
    for node in nodes.iter() {
        if let AstKind::ImportDeclaration(i) = node.kind() {
            let pkg = i.source.value.as_str().unwrap_or_default();
            match pkg {
                "@forge/sql" => report.other_uses.push("sql".into()),
                "@forge/llm" => report.other_uses.push("llm".into()),
                "@forge/kvs" | "@forge/storage" => report.other_uses.push("storage".into()),
                _ if !pkg.starts_with(['.', '/']) && !pkg.starts_with("@forge/") => {
                    report.other_uses.push("unknown-package".into())
                }
                _ => {}
            }
        }
        let AstKind::CallExpression(c) = node.kind() else {
            continue;
        };
        let callee = p.resolve(&c.callee);
        let receiver = callee.get_member_expr().map(|m| m.object());
        let mut product = name(callee);
        if let Expression::Identifier(i) = callee
            && let Some(AstKind::ImportSpecifier(s)) = p.decl(i)
        {
            product = s.imported.name().as_str();
        }
        if receiver.is_some_and(|r| name(r) == "storage") {
            report.other_uses.push("storage".into());
        }
        match product {
            "requestConfluence" | "requestBitbucket" | "requestGraph" => {
                report.other_atlassian_calls += 1;
                continue;
            }
            "requestJira" | "fetch" => {}
            _ => continue,
        }
        let (mut kind, url) = route(p, c.arguments.first().and_then(Argument::as_expression));
        let (address, query) = url.split_once('?').unwrap_or((&url, ""));
        let path = address
            .split_once("://")
            .and_then(|(_, rest)| rest.find('/').map(|n| &rest[n..]))
            .unwrap_or(address);
        if product == "fetch" && !path.starts_with("/rest/") {
            if !address.contains(".atlassian.net/") {
                report.other_uses.push("other-sites".into());
                continue;
            }
            report.other_atlassian_calls += 1;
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
            report.other_uses.push("writes".into());
            writes.insert(scope);
        }
        let unreadable = !path.starts_with('/') || verb == "?" || address.starts_with('{');
        let entry = cat
            .entries
            .iter()
            .filter(|e| {
                e.family.is_some()
                    && e.status != "withdrawn"
                    && e.status != "unknown"
                    && (e.method == verb || verb == "?")
                    && (matches_path(&e.path, path)
                        || (e
                            .replacement
                            .as_ref()
                            .is_some_and(|r| matches_path(&r.path, path))
                            && query.split('&').any(|q| q.starts_with("startAt="))))
            })
            .max_by_key(|e| e.path.split('/').filter(|s| !s.starts_with('{')).count());
        if entry.is_none() && !unreadable {
            report.other_atlassian_calls += 1;
            continue;
        }
        let mut unread = Vec::new();
        if unreadable {
            kind = "not-readable";
            unread.push("address".into());
        }
        let (caller, who) = match (product, receiver) {
            ("fetch", _) => ("fetch", "unknown"),
            (_, None) => ("bridge.requestJira", "user"),
            (_, Some(r)) if name(r) == "bridge" => ("bridge.requestJira", "user"),
            (_, Some(r)) => ("requestJira", identity(p, r, 0)),
        };
        let mut facts = CallFacts {
            id: id(p, c),
            file: p.file.path.clone(),
            line: p.line(c.span.start),
            call: Call {
                method: if verb == "POST" { "POST" } else { "GET" }.into(),
                family: entry
                    .and_then(|e| e.family.clone())
                    .unwrap_or_else(|| "board-issues".into()),
                path: path.into(),
                entry_id: entry.map(|e| e.id.clone()).unwrap_or_default(),
                which: entry.map_or("search", which).into(),
            },
            caller: caller.into(),
            r#as: who.into(),
            route: kind.into(),
            params: Params::default(),
            reads: Reads::default(),
            r#loop: Loop::default(),
            fallback_value: None,
            scopes: vec![],
            refusal_facts: RefusalFacts::default(),
            unread,
        };
        facts.refusal_facts = RefusalFacts {
            writes_then_searches: facts.call.family == "search" && writes.contains(&scope),
            also_data_center: server,
            connect_sign_in: connect,
        };
        needs::analyze(p, c, query, &mut facts);
        let entry = entry::find(p, c.node_id.get(), facts.r#loop.kind == "recursion");
        report.entries.insert(facts.id.clone(), entry);
        report.calls.push(facts);
    }
}
