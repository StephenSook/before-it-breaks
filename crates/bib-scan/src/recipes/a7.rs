use super::*;

/// Keep the narrow default for known navigable fields. A dynamic field
/// lookup or a whole issue needs all fields unless the caller chose them.
pub(super) fn fields(p: &Parsed<'_>, call: &CallExpression<'_>, f: &CallFacts) -> Option<Edit> {
    if f.params.fields.kind != FieldsKind::None
        || f.reads.issues != Issues::Items
        || f.reads.body_escapes != Escape::No
        || f.reads.start_at
        || f.reads.max_results
    {
        return None;
    }
    let span = match call
        .arguments
        .first()?
        .as_expression()?
        .get_inner_expression()
    {
        Expression::TaggedTemplateExpression(tag) if p.src(tag.tag.span()) == "route" => {
            tag.quasi.span
        }
        e @ (Expression::StringLiteral(_) | Expression::TemplateLiteral(_)) => e.span(),
        _ => return None,
    };
    let raw = p.src(span);
    let (_, query) = raw.split_once('?')?;
    if query.contains('#')
        || query
            .split('&')
            .any(|part| !part.contains('=') || part.starts_with("fields="))
    {
        return None;
    }
    let at = span.end - 1;
    Some(Edit {
        span: Span::new(at, at),
        text: if !f.reads.field_paths.is_empty()
            && f.reads.field_paths.iter().all(|s| {
                matches!(
                    s.as_str(),
                    "id" | "key" | "fields.summary" | "fields.status.name"
                )
            }) {
            "&fields=*navigable"
        } else {
            "&fields=*all"
        }
        .into(),
    })
}
