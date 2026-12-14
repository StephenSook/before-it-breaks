use super::Context;

pub(super) fn count(ctx: &mut Context<'_>) {
    let end = ctx.semi;
    let q = ctx.quote;
    let label = ctx.label();
    let callee = ctx.callee;
    let ty = ctx.token_type();
    let field = if ctx.f.call.family == crate::Family::Search {
        "id"
    } else {
        "status"
    };
    let mut query: Vec<_> = ctx
        .query
        .split('&')
        .filter(|s| s.starts_with("jql="))
        .collect();
    let fields = format!("fields={field}");
    query.extend([fields.as_str(), "maxResults=5000"]);
    let url = format!("{}?{}", ctx.path, query.join("&"));
    ctx.insert(&format!(
        "// The new call has no total, so count every page.
let total = 0{end}
let countToken{ty}{end}
do {{
  const count = await {callee}(countToken
    ? route`{url}&nextPageToken=${{countToken}}`
    : route`{url}`){end}
  if (!count.ok) throw new Error(`{label} count failed: ${{count.status}}`){end}
  const page = await count.json(){end}
  total += page.issues.length{end}
  countToken = page.isLast ? undefined : page.nextPageToken{end}
  if (page.isLast === false && !countToken) throw new Error({q}Jira stopped before the last page{q}){end}
}} while (countToken){end}"
    ));
}
