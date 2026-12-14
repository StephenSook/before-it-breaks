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
fn address<'a>(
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
        obj => obj,
    };
    property(p, obj, &["baseURL", "baseUrl", "prefixUrl"])
}

pub(super) fn external<'a>(
    p: &Parsed<'a>,
    c: &'a CallExpression<'a>,
    direct: &str,
    receiver: Option<&'a Expression<'a>>,
    bindings: &Bindings,
    cat: &Catalogue,
) -> Option<ReportedCall> {
    let first = arg(&c.arguments, 0)?;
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
        "fetch" | "axios" | "request" | "got" | "makeRequest" | "jiraRequest" | "fetchJira"
        | "fetchJson" => None,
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
    if let Some(url) = property(p, first, &["url", "uri", "path"]) {
        target = url;
        options = Some(first);
    } else if verb.is_none()
        && direct != "fetch"
        && let Some(second) = options
    {
        let method = method_name(p.resolve(first));
        if matches!(method.as_str(), "GET" | "POST" | "PUT" | "DELETE" | "PATCH") {
            verb = Some(method);
            target = second;
        }
    }
    let verb =
        verb.unwrap_or_else(|| options.map_or_else(|| "GET".into(), |o| options_method(p, o)));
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
            });
    }
    let mut url = address(p, target, bindings, 10)?;
    if !url.contains("://")
        && !url.contains("/rest/")
        && let Some(prefix) = options
            .and_then(|o| base(p, o))
            .or_else(|| receiver.and_then(|r| base(p, r)))
        && let Some(root) = address(p, prefix, bindings, 10)
    {
        url = format!(
            "{}/{}",
            root.trim_end_matches('/'),
            url.trim_start_matches('/')
        );
    }
    report(p, c, cat, &verb, &url, OUTSIDE)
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
    Some(ReportedCall {
        id: id(p, c),
        file: p.file.path.clone(),
        line: p.line(c.span.start) as u64,
        method: verb.to_owned(),
        path: if lookup == original {
            entry.path.clone()
        } else {
            original.to_owned()
        },
        entry_id: entry.id.clone(),
        reason: Some(ReportedCallReason {
            message: message.into(),
            plan_for: entry.plan_for.clone(),
        }),
    })
}
