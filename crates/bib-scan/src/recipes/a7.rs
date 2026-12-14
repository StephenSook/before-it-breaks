use super::*;

/// The old search returned navigable fields when the caller omitted fields.
/// Preserve that choice without widening an explicit list.
pub(super) fn fields(p: &Parsed<'_>, call: &CallExpression<'_>, f: &CallFacts) -> Option<Edit> {
    if f.params.fields.kind != FieldsKind::None
        || f.reads.issues != Issues::Items
        || f.reads.body_escapes != Escape::No
        || f.reads.start_at
        || f.reads.max_results
        || !f
            .reads
            .field_paths
            .iter()
            .any(|path| path.starts_with("fields."))
    {
        return None;
    }
    let Expression::TaggedTemplateExpression(tag) = call.arguments.first()?.as_expression()? else {
        return None;
    };
    if p.src(tag.tag.span()) != "route" {
        return None;
    }
    let raw = p.src(tag.quasi.span);
    let (_, query) = raw.split_once('?')?;
    if query.contains('#')
        || query
            .split('&')
            .any(|part| !part.contains('=') || part.starts_with("fields="))
    {
        return None;
    }
    let at = tag.quasi.span.end - 1;
    Some(Edit {
        span: Span::new(at, at),
        text: "&fields=*navigable".into(),
    })
}
