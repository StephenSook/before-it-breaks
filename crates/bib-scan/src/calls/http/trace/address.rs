//! Only the tracer expands these expressions. Never use the repair reader
//! as a fallback here, since it has no access to this request's budget.
use super::*;

impl Work {
    fn append(&mut self, url: &mut String, part: &str) -> Option<()> {
        if self.cut || part.len() > 8192 - url.len() || part.len() > self.bytes {
            self.cut = true;
            return None;
        }
        self.bytes -= part.len();
        url.push_str(part);
        Some(())
    }
}

impl<'a> Trace<'_, 'a> {
    pub(super) fn template(&mut self, t: &'a TemplateLiteral<'a>, holes: usize) -> Option<String> {
        let mut url = String::new();
        let mut query = false;
        for (i, q) in t.quasis.iter().enumerate() {
            let raw = q.value.raw.as_str();
            self.work.append(&mut url, raw)?;
            query |= raw.contains('?');
            if i == holes || query {
                break;
            }
            if !self.work.spend(1) {
                return None;
            }
            let e = self.p.resolve(&t.expressions[i]);
            let part = match e {
                Expression::StringLiteral(s) => s.value.as_str()?,
                _ => self.bindings.value(self.p, e).map_or("{...}", |(_, s)| s),
            };
            self.work.append(&mut url, part)?;
            query |= part.contains('?');
        }
        Some(url)
    }

    pub(super) fn address(&mut self, e: &'a Expression<'a>, depth: u8) -> Option<String> {
        let next = depth.checked_sub(1)?;
        let e = self.p.resolve(e);
        let mut url = String::new();
        match e {
            Expression::TemplateLiteral(t) => return self.template(t, t.expressions.len()),
            Expression::TaggedTemplateExpression(t) if name(&t.tag) == "route" => {
                return self.template(&t.quasi, t.quasi.expressions.len());
            }
            Expression::BinaryExpression(b) if b.operator.as_str() == "+" => {
                let left = self.address(&b.left, next);
                let right = self.address(&b.right, next);
                if left.is_none() && right.is_none() {
                    return None;
                }
                url = left.unwrap_or_default();
                if url.is_empty() {
                    self.work.append(&mut url, "{...}")?;
                }
                self.work
                    .append(&mut url, right.as_deref().unwrap_or("{...}"))?;
            }
            Expression::StringLiteral(s) => self.work.append(&mut url, s.value.as_str()?)?,
            Expression::Identifier(_) => self
                .work
                .append(&mut url, self.bindings.value(self.p, e)?.1)?,
            _ => return None,
        }
        Some(url)
    }
}
