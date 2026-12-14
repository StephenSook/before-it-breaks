//! Replace recognized paging controls, leaving the user's item processing in place.
use super::*;

struct Loop<'a> {
    p: &'a Parsed<'a>,
    offset: &'a str,
    page: &'a str,
    indent: &'a str,
    nl: &'static str,
    semi: &'static str,
    quote: char,
    edits: Vec<Edit>,
}

pub(super) fn binding<'a>(stmt: &'a Statement<'a>) -> Option<&'a str> {
    let Statement::VariableDeclaration(d) = stmt else {
        return None;
    };
    let [v] = d.declarations.as_slice() else {
        return None;
    };
    let BindingPattern::BindingIdentifier(id) = &v.id else {
        return None;
    };
    Some(id.name.as_str())
}

fn pad<'a>(p: &Parsed<'a>, at: u32) -> Option<&'a str> {
    let spaces = p.file.text[..at as usize].rsplit('\n').next()?;
    spaces.trim().is_empty().then_some(spaces)
}

pub(super) fn route<'a>(
    p: &Parsed<'a>,
    call: &CallExpression<'_>,
    path: &str,
    indent: &str,
    unit: &str,
) -> Option<(&'a str, Edit)> {
    let Expression::TaggedTemplateExpression(tag) = call.arguments.first()?.as_expression()? else {
        return None;
    };
    if p.src(tag.tag.span()) != "route"
        || tag
            .quasi
            .expressions
            .iter()
            .any(|e| !matches!(e, Expression::Identifier(_) | Expression::NumericLiteral(_)))
    {
        return None;
    }
    let raw = p.src(tag.quasi.span).strip_suffix('`')?;
    let (_, query) = raw.split_once('?')?;
    let mut params: Vec<_> = query.split('&').collect();
    let index = params.iter().position(|q| q.starts_with("startAt="))?;
    let offset = params[index]
        .strip_prefix("startAt=${")?
        .strip_suffix('}')?;
    if offset.is_empty()
        || !offset
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '_' | '$'))
        || params.iter().filter(|q| q.starts_with("startAt=")).count() != 1
        || params.iter().any(|q| q.starts_with("nextPageToken="))
        || raw.matches(&format!("${{{offset}}}")).count() != 1
    {
        return None;
    }
    params[index] = "nextPageToken=${nextPageToken}";
    let later = params.join("&");
    params.remove(index);
    let first = params.join("&");
    let suffix = if first.is_empty() {
        String::new()
    } else {
        format!("?{first}")
    };
    let continuation = format!(
        "{}{}{unit}",
        edit::newline(&p.file.text),
        pad(p, tag.span.start).unwrap_or(indent)
    );
    Some((
        offset,
        Edit {
            span: tag.span,
            text: format!(
                "nextPageToken{continuation}? route`{path}?{later}`{continuation}: route`{path}{suffix}`"
            ),
        },
    ))
}

pub(super) fn rewrite<'a>(
    p: &Parsed<'a>,
    call: &'a CallExpression<'a>,
    f: &CallFacts,
    address: Edit,
    replacement: &str,
) -> Option<String> {
    if f.reads.body_escapes != Escape::No
        || f.reads.issues != Issues::Items
        || !matches!(f.reads.total, Total::LoopEndOnly | Total::No)
        || f.r#as == Identity::Unknown
        || f.fallback_value.is_some()
        || !matches!(f.call.family, Family::BoardIssues | Family::Search)
        || (f.call.family == Family::Search && f.params.fields.kind != FieldsKind::Fixed)
    {
        return None;
    }
    let nodes = p.sem.nodes();
    let recursive = f.r#loop.kind == LoopKind::Recursion;
    let body = nodes
        .ancestor_kinds(call.node_id.get())
        .filter_map(|k| match k {
            AstKind::FunctionBody(b) => Some(b),
            _ => None,
        })
        .nth(usize::from(recursive))?;
    let stmts = body.statements.as_slice();
    let pos = stmts
        .iter()
        .position(|s| s.span().contains_inclusive(call.span))?;
    let stmt = &stmts[pos];
    let before = &stmts[..pos];
    let inner = match stmt {
        Statement::WhileStatement(w) => &w.body,
        Statement::DoWhileStatement(d) => &d.body,
        Statement::ForStatement(l) => &l.body,
        Statement::VariableDeclaration(_) if recursive => stmt,
        _ => return None,
    };
    let steps = if recursive {
        nodes
            .ancestor_kinds(call.node_id.get())
            .find_map(|a| match a {
                AstKind::FunctionBody(b) => Some(b.statements.as_slice()),
                _ => None,
            })?
    } else {
        let Statement::BlockStatement(b) = inner else {
            return None;
        };
        b.body.as_slice()
    };
    let [request, json, rest @ ..] = steps else {
        return None;
    };
    let res = binding(request)?;
    let semi = if p.src(request.span()).ends_with(';') {
        ";"
    } else {
        ""
    };
    if p.src(request.span()) != format!("const {res} = await {}{semi}", p.src(call.span)) {
        return None;
    }
    let destructured = f.r#loop.kind == LoopKind::For;
    let page = if destructured {
        "{ issues }"
    } else {
        binding(json)?
    };
    if p.src(json.span()) != format!("const {page} = await {res}.json(){semi}") {
        return None;
    }
    let outer = pad(p, stmt.span().start)?;
    let indent = pad(p, request.span().start)?;
    let (offset, query) = route(p, call, &address.text, indent, indent.strip_prefix(outer)?)?;
    let quote = nodes
        .iter()
        .find_map(|n| match n.kind() {
            AstKind::ImportDeclaration(d) => p.src(d.source.span).chars().next(),
            _ => None,
        })
        .unwrap_or('\'');
    let mut patch = Loop {
        p,
        offset,
        page,
        indent,
        nl: edit::newline(&p.file.text),
        semi,
        quote,
        edits: vec![query],
    };
    let header = Span::new(stmt.span().start, inner.span().start);
    match stmt {
        Statement::WhileStatement(w) if p.src(w.test.span()) == "true" => {
            patch.open_ended(before, rest, f)?
        }
        Statement::WhileStatement(_) | Statement::DoWhileStatement(_) => {
            patch.counted(before, stmt, inner, rest)?
        }
        Statement::ForStatement(_) => patch.short_page(header, json, rest, f)?,
        Statement::VariableDeclaration(_) if recursive => {
            patch.recursive(stmt, stmts.get(pos + 1)?, request, rest)?
        }
        _ => return None,
    }
    // Reject collisions and reads of the old offset outside the statements we replace.
    for n in nodes
        .iter()
        .filter(|n| body.span.contains_inclusive(n.kind().span()))
    {
        let name = match n.kind() {
            AstKind::IdentifierReference(i) => i.name.as_str(),
            AstKind::BindingIdentifier(i) => i.name.as_str(),
            _ => continue,
        };
        if name == "nextPageToken"
            || (destructured && matches!(name, "isLast" | "next"))
            || (name == offset
                && !patch
                    .edits
                    .iter()
                    .any(|e| e.span.contains_inclusive(n.kind().span())))
        {
            return None;
        }
    }
    if let Some(start) = nodes
        .ancestor_kinds(body.node_id.get())
        .find_map(|n| match n {
            AstKind::ExportNamedDeclaration(d) => Some(d.span.start),
            AstKind::ExportDeclaration(d) => Some(d.span.start),
            _ => None,
        })
    {
        patch.document(start, &f.call.path, replacement);
    }
    edit::apply(&p.file.text, patch.edits)
}

impl Loop<'_> {
    fn put(&mut self, span: Span, text: String) {
        self.edits.push(Edit { span, text });
    }

    fn change(&mut self, span: Span, old: String, new: String) -> Option<()> {
        if self.p.src(span) != old {
            return None;
        }
        self.put(span, new);
        Some(())
    }

    fn document(&mut self, start: u32, path: &str, replacement: &str) {
        let prefix = self.p.file.text[..start as usize].trim_end();
        if let Some(doc) = prefix
            .strip_suffix("*/")
            .and_then(|s| s.rsplit_once("/**"))
            .map(|(_, s)| s)
            && !doc.contains("*/")
            && doc
                .lines()
                .any(|line| line.trim() == format!("* GET {path}"))
            && let Some(at) = prefix.rfind(path)
        {
            self.put(
                Span::new(at as u32, (at + path.len()) as u32),
                replacement.to_owned(),
            );
        }
    }

    fn guard(&self, last: &str, token: &str) -> String {
        let q = self.quote;
        format!(
            "if ({last} === false && !{token}) throw new Error({q}Jira stopped before the last page{q}){}",
            self.semi
        )
    }

    fn token(&self) -> String {
        let ty = if parse::source_type(self.p.file).is_some_and(|k| k.is_typescript()) {
            ": string | undefined"
        } else {
            ""
        };
        format!("let nextPageToken{ty}")
    }

    // Total-controlled while, or do-while with a maximum number of items.
    fn counted(
        &mut self,
        before: &[Statement<'_>],
        stmt: &Statement<'_>,
        inner: &Statement<'_>,
        steps: &[Statement<'_>],
    ) -> Option<()> {
        let [.., init, bound] = before else {
            return None;
        };
        let (off, b, s, nl, indent) = (self.offset, self.page, self.semi, self.nl, self.indent);
        let total = binding(bound)?;
        let capped = matches!(stmt, Statement::DoWhileStatement(_));
        let outer = pad(self.p, init.span().start)?;
        let header = if capped {
            "do ".to_owned()
        } else {
            format!("while ({off} < {total}) ")
        };
        let old = format!(
            "let {off} = 0{s}{nl}{outer}let {total} = {}{s}{nl}{outer}{header}",
            u8::from(!capped)
        );
        self.change(
            Span::new(init.span().start, inner.span().start),
            old,
            format!("{}{s}{nl}{outer}do ", self.token()),
        )?;
        let tail = Span::new(inner.span().end, stmt.span().end);
        self.change(
            tail,
            if capped {
                format!(" while ({off} < {total}){s}")
            } else {
                String::new()
            },
            format!(" while (nextPageToken){s}"),
        )?;
        let update = format!("nextPageToken = {b}.isLast ? undefined : {b}.nextPageToken{s}");
        let guard = self.guard(&format!("{b}.isLast"), "nextPageToken");
        match steps {
            [push, assign, inc] if !capped => {
                if !self
                    .p
                    .src(push.span())
                    .contains(&format!(".push(...{b}.issues.map("))
                {
                    return None;
                }
                self.change(assign.span(), format!("{total} = {b}.total{s}"), update)?;
                self.change(inc.span(), format!("{off} += {b}.issues.length{s}"), guard)?;
            }
            [assign, push, inc, stop] if capped => {
                let line = self.p.src(stop.span());
                let cap = line
                    .strip_prefix(&format!("if ({off} >= "))?
                    .strip_suffix(&format!(") break{s}"))?;
                if cap.is_empty() || !cap.chars().all(|c| c.is_alphanumeric() || c == '_') {
                    return None;
                }
                let collect = self.p.src(push.span());
                let (out, _) = collect.split_once(&format!(".push(...{b}.issues.map("))?;
                if out.is_empty() || !out.chars().all(|c| c.is_alphanumeric() || c == '_') {
                    return None;
                }
                let at = push.span().start + format!("{out}.push(...{b}.issues").len() as u32;
                self.put(
                    Span::new(at, at),
                    format!(".slice(0, {cap} - {out}.length)"),
                );
                self.change(
                    Span::new(assign.span().start, push.span().start),
                    format!("{total} = {b}.total{s}{nl}{indent}"),
                    String::new(),
                )?;
                self.change(inc.span(), format!("{off} += {b}.maxResults{s}"), update)?;
                self.put(stop.span(), format!("if ({out}.length >= {cap}) break{s}"));
                let at = inner.span().end - 1;
                let unit = indent.strip_prefix(pad(self.p, at)?)?;
                self.put(Span::new(at, at), format!("{unit}{guard}{nl}{outer}"));
            }
            _ => return None,
        }
        // A caller may still use the total, even if this loop only uses it as a bound.
        let Statement::VariableDeclaration(d) = bound else {
            return None;
        };
        let BindingPattern::BindingIdentifier(id) = &d.declarations[0].id else {
            return None;
        };
        self.p
            .sem
            .scoping()
            .get_resolved_references(id.symbol_id.get()?)
            .all(|r| {
                let span = self.p.sem.nodes().kind(r.node_id()).span();
                self.edits.iter().any(|e| e.span.contains_inclusive(span))
            })
            .then_some(())
    }

    fn open_ended(
        &mut self,
        before: &[Statement<'_>],
        steps: &[Statement<'_>],
        f: &CallFacts,
    ) -> Option<()> {
        let [push, stop, inc] = steps else {
            return None;
        };
        let (off, b, s, nl, pad) = (self.offset, self.page, self.semi, self.nl, self.indent);
        let size = f.params.max_results.value.as_ref()?;
        let (out, _) = self
            .p
            .src(push.span())
            .split_once(&format!(".push(...{b}.issues.map("))?;
        self.change(
            before.last()?.span(),
            format!("let {off} = 0{s}"),
            format!("{}{s}", self.token()),
        )?;
        let guard = self.guard(&format!("{b}.isLast"), &format!("{b}.nextPageToken"));
        self.change(
            stop.span(),
            format!("if ({out}.length >= {b}.total || {b}.issues.length === 0) break{s}"),
            format!("{guard}{nl}{pad}if ({b}.isLast || !{b}.nextPageToken) break{s}"),
        )?;
        self.change(
            inc.span(),
            format!("{off} += {size}{s}"),
            format!("nextPageToken = {b}.nextPageToken{s}"),
        )
    }

    fn short_page(
        &mut self,
        header: Span,
        json: &Statement<'_>,
        steps: &[Statement<'_>],
        f: &CallFacts,
    ) -> Option<()> {
        let [collect, stop] = steps else { return None };
        let (off, s, nl, pad) = (self.offset, self.semi, self.nl, self.indent);
        let size = f.params.max_results.value.as_ref()?;
        let Statement::ForOfStatement(items) = collect else {
            return None;
        };
        if self.p.src(items.right.span()) != "issues" {
            return None;
        }
        self.change(
            header,
            format!("for (let {off} = 0; ; {off} += {size}) "),
            format!("for ({}; ; ) ", self.token()),
        )?;
        self.put(
            json.span(),
            self.p.src(json.span()).replacen(
                "{ issues }",
                "{ issues, isLast, nextPageToken: next }",
                1,
            ),
        );
        let ret = self
            .p
            .src(stop.span())
            .strip_prefix(&format!("if (issues.length < {size}) return "))?;
        // The returned expression survives the edit. It must not need the old counter.
        let result = ret.strip_suffix(s)?;
        if result == off
            || result.is_empty()
            || !result
                .chars()
                .all(|c| c.is_alphanumeric() || matches!(c, '_' | '$'))
        {
            return None;
        }
        let guard = self.guard("isLast", "next");
        self.put(
            stop.span(),
            format!(
                "{guard}{nl}{pad}if (isLast || !next) return {ret}{nl}{pad}nextPageToken = next{s}"
            ),
        );
        Some(())
    }

    fn recursive(
        &mut self,
        stmt: &Statement<'_>,
        entry: &Statement<'_>,
        request: &Statement<'_>,
        steps: &[Statement<'_>],
    ) -> Option<()> {
        let (off, b, s, nl, pad) = (self.offset, self.page, self.semi, self.nl, self.indent);
        let name = binding(stmt)?;
        let (list, read, ret) = match steps {
            [items, read, ret] => {
                let list = binding(items)?;
                if !self
                    .p
                    .src(items.span())
                    .starts_with(&format!("const {list} = {b}.issues.map("))
                {
                    return None;
                }
                (list.to_string(), read, ret)
            }
            [read, ret] => (format!("{b}.issues"), read, ret),
            _ => return None,
        };
        let count = binding(read)?;
        let Statement::VariableDeclaration(decl) = stmt else {
            return None;
        };
        let BindingPattern::BindingIdentifier(id) = &decl.declarations[0].id else {
            return None;
        };
        if self
            .p
            .sem
            .scoping()
            .get_resolved_references(id.symbol_id.get()?)
            .any(|r| {
                let span = self.p.sem.nodes().kind(r.node_id()).span();
                !entry.span().contains_inclusive(span) && !ret.span().contains_inclusive(span)
            })
        {
            return None;
        }
        self.change(
            Span::new(stmt.span().start, request.span().start),
            format!("const {name} = async ({off}) => {{{nl}{pad}"),
            format!("const {name} = async (nextPageToken) => {{{nl}{pad}"),
        )?;
        self.change(
            read.span(),
            format!("const {count} = {off} + {list}.length{s}"),
            self.guard(&format!("{b}.isLast"), &format!("{b}.nextPageToken")),
        )?;
        self.change(ret.span(),format!("return {count} < {b}.total ? {list}.concat(await {name}({count})) : {list}{s}"),
            format!("return !{b}.isLast && {b}.nextPageToken ? {list}.concat(await {name}({b}.nextPageToken)) : {list}{s}"))?;
        self.change(
            entry.span(),
            format!("return {name}(0){s}"),
            format!("return {name}(){s}"),
        )
    }
}
