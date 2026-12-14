use super::Context;
use crate::Endpoint;
use crate::Entry;

pub(super) fn count(ctx: &mut Context<'_>, entry: &Entry) -> Option<()> {
    let callee = ctx.callee;
    let label = ctx.label();
    let q = ctx.quote;
    let end = ctx.semi;
    let count = entry.count_call.as_ref()?;
    let query = ctx.query.split('&').find(|a| a.starts_with("jql="));
    let request = match ctx.f.call.which {
        Endpoint::V1 | Endpoint::V2 if count.starts_with("GET ") && query.is_none() => {
            format!("route`{}/approximate-count`", ctx.path)
        }
        Endpoint::V8 | Endpoint::Search
            if count.starts_with("POST /rest/api/3/search/approximate-count") =>
        {
            let filter = if ctx.f.call.which == Endpoint::V8 {
                if query.is_some() {
                    return None;
                }
                let sprint = ctx.path.split('/').nth_back(1)?;
                format!("jql: `sprint = {sprint}`")
            } else {
                let value = query?.strip_prefix("jql=${")?.strip_suffix('}')?;
                if value == "jql" {
                    "jql".to_string()
                } else {
                    format!("jql: {value}")
                }
            };
            format!(
                "route`/rest/api/3/search/approximate-count`, {{\n  method: {q}POST{q},\n  headers: {{ {q}Content-Type{q}: {q}application/json{q} }},\n  body: JSON.stringify({{ {filter} }}),\n}}"
            )
        }
        _ => return None,
    };
    ctx.insert(&format!("// The new call has no total, so ask Jira's approximate count call.\nconst count = await {callee}({request}){end}\nif (!count.ok) throw new Error(`{label} count failed: ${{count.status}}`){end}\nconst total = (await count.json()).count{end}"));
    Some(())
}
