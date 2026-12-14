use super::Context;
use oxc::{ast::ast::CallExpression, span::GetSpan};

pub(super) fn fill(ctx: &mut Context<'_>, call: &CallExpression<'_>) -> Option<()> {
    let n = ctx.size();
    let body = &ctx.body;
    let ty = ctx.token_type();
    let end = ctx.semi;
    let callee = ctx.callee;
    let label = ctx.label();
    let path = &ctx.path;
    let params = if ctx.query.is_empty() {
        String::new()
    } else {
        format!("{}&", ctx.query)
    };
    let mut options = String::new();
    if let Some(arg) = call.arguments.get(1) {
        options.push_str(", ");
        let raw = ctx.p.src(arg.span());
        for (index, line) in raw.lines().enumerate() {
            if index == 0 {
                options.push_str(line);
            } else {
                options.push_str("\n  ");
                let line = line.strip_prefix(ctx.indent)?;
                let tabs = line.len() - line.trim_start().len();
                options.push_str(&"  ".repeat(tabs / ctx.unit.len()));
                options.push_str(line.trim_start());
            }
        }
    }
    ctx.insert(&format!(
        "// A page may come back short, so read on until we have {n}.
let nextPageToken{ty} = {body}.isLast ? undefined : {body}.nextPageToken{end}
while (nextPageToken && {body}.issues.length < {n}) {{
  const more = await {callee}(route`{path}?{params}nextPageToken=${{nextPageToken}}`{options}){end}
  if (!more.ok) throw new Error(`{label} read failed: ${{more.status}}`){end}
  const next = await more.json(){end}
  {body}.issues.push(...next.issues.slice(0, {n} - {body}.issues.length)){end}
  nextPageToken = next.isLast ? undefined : next.nextPageToken{end}
}}"
    ));
    Some(())
}
