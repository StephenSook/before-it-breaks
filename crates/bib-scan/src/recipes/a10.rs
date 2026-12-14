use super::Context;
use oxc::{ast::ast::CallExpression, span::GetSpan};

pub(super) fn fill(ctx: &mut Context<'_>, call: &CallExpression<'_>) -> Option<()> {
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
    let request = format!(
        "{}(route`{path}?{params}nextPageToken=${{last.nextPageToken}}`{options})",
        ctx.callee
    );
    continuation(ctx, &request);
    Some(())
}

pub(super) fn continuation(ctx: &mut Context<'_>, request: &str) {
    let n = ctx.size();
    let body = &ctx.body;
    let q = ctx.quote;
    let end = ctx.semi;
    let label = ctx.label();
    ctx.insert(&format!(
        "// A page may come back short, so read on until we have {n}.
let last = {body}{end}
while ({body}.issues?.length < {n} && !last.isLast) {{
  if (last.isLast === false && !last.nextPageToken) throw new Error({q}Jira stopped before the last page{q}){end}
  if (!last.nextPageToken) break{end}
  const more = await {request}{end}
  if (!more.ok) throw new Error(`{label} read failed: ${{more.status}}`){end}
  last = await more.json(){end}
  {body}.issues.push(...last.issues.slice(0, {n} - {body}.issues.length)){end}
}}"
    ));
}
