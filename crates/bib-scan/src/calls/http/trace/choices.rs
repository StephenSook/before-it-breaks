//! Which assignments can reach this use of the address?
use super::*;

pub(super) fn values<'a>(
    p: &Parsed<'a>,
    writes: &[&'a AssignmentExpression<'a>],
    read: &IdentifierReference<'a>,
    d: &'a VariableDeclarator<'a>,
    work: &mut Work,
) -> Vec<&'a Expression<'a>> {
    let nodes = p.sem.nodes();
    let scope = |id: NodeId| {
        nodes.ancestor_ids(id).find(|id| {
            matches!(
                nodes.kind(*id),
                AstKind::Function(_) | AstKind::ArrowFunctionExpression(_)
            )
        })
    };
    if !matches!(d.id, BindingPattern::BindingIdentifier(_)) {
        return vec![];
    }
    let mut values = vec![];
    let mut include_initial = true;
    let mut previous = None;
    let mut flow = Flow {
        p,
        work,
        read: read.span.start,
    };
    let symbol = p.symbol(read);
    let mut branched = false;
    let read_scope = scope(read.node_id.get());
    for &a in writes {
        if flow.work.cut {
            return vec![];
        }
        if a.span.end > read.span.start {
            continue;
        }
        if a.operator.as_str() == "+="
            && matches!(p.resolve(&a.right), Expression::TemplateLiteral(t) if t.quasis[0].value.raw.starts_with('?'))
        {
            branched = true;
            continue;
        }
        if a.operator.as_str() != "=" || scope(a.node_id.get()) != read_scope {
            return vec![];
        }
        let mut branch = None;
        let mut exits = false;
        for k in nodes.ancestor_kinds(a.node_id.get()) {
            match k {
                AstKind::Function(_) | AstKind::ArrowFunctionExpression(_) => break,
                AstKind::IfStatement(_) | AstKind::SwitchStatement(_)
                    if k.span().end <= read.span.start =>
                {
                    // A nested choice covering both arms of an inner if need
                    // not cover the other arm of its enclosing choice.
                    branch = Some(k);
                }
                AstKind::BlockStatement(b) if b.span.end <= read.span.start => {
                    exits |= flow.terminal(&b.body)
                }
                AstKind::SwitchCase(s) => exits |= flow.terminal(&s.consequent),
                _ => {}
            }
        }
        // Writes are in source order. Decide once at the start of a group,
        // before collecting any of its alternatives.
        let start = branch.map(|k| k.span().start);
        if branch.is_none() || (previous != start && flow.overwrites(branch, symbol)) {
            values.clear();
            include_initial = false;
        }
        previous = start;
        branched = branch.is_some();
        if !exits {
            values.push(&a.right);
        }
    }
    if include_initial {
        values.extend(d.init.iter());
    }
    if branched { values } else { vec![] }
}

struct Flow<'p, 'a> {
    p: &'p Parsed<'a>,
    work: &'p mut Work,
    read: u32,
}

impl Flow<'_, '_> {
    fn overwrites(&mut self, branch: Option<AstKind<'_>>, symbol: Option<SymbolId>) -> bool {
        match branch {
            Some(AstKind::IfStatement(s)) => self.both_arms(s, symbol, false),
            Some(AstKind::SwitchStatement(s)) => {
                let mut default = false;
                let mut next = false;
                for case in s.cases.iter().rev() {
                    if !self.work.spend(1) {
                        return false;
                    }
                    default |= case.test.is_none();
                    // A fall-through case is safe only if the next case is.
                    next = self.block(&case.consequent, symbol, next);
                    if !next {
                        return false;
                    }
                }
                default
            }
            _ => false,
        }
    }

    fn terminal(&mut self, body: &[Statement<'_>]) -> bool {
        body.last()
            .is_some_and(|stmt| self.covers(stmt, None, false))
    }

    fn block(&mut self, body: &[Statement<'_>], symbol: Option<SymbolId>, mut next: bool) -> bool {
        for stmt in body.iter().rev() {
            next = self.covers(stmt, symbol, next);
            if self.work.cut {
                return false;
            }
        }
        next
    }

    fn both_arms(&mut self, s: &IfStatement<'_>, symbol: Option<SymbolId>, next: bool) -> bool {
        let other = s
            .alternate
            .as_ref()
            .map_or(next, |alt| self.covers(alt, symbol, next));
        other && self.covers(&s.consequent, symbol, next)
    }

    // Every path must bypass the read or overwrite this binding. With no
    // binding only exits count. "next" is the result for normal fall-through.
    fn covers(&mut self, stmt: &Statement<'_>, symbol: Option<SymbolId>, next: bool) -> bool {
        if !self.work.spend(1) {
            return false;
        }
        let (id, label, is_break) = match stmt {
            Statement::BlockStatement(b) if symbol.is_none() => return self.terminal(&b.body),
            Statement::BlockStatement(b) => return self.block(&b.body, symbol, next),
            Statement::IfStatement(s) => return self.both_arms(s, symbol, next),
            Statement::ExpressionStatement(s) if symbol.is_some() => {
                return next
                    || matches!(s.expression.get_inner_expression(), Expression::AssignmentExpression(a)
                    if a.operator.as_str() == "=" && matches!(&a.left,
                        AssignmentTarget::AssignmentTargetIdentifier(i) if self.p.symbol(i) == symbol));
            }
            Statement::ReturnStatement(_) | Statement::ThrowStatement(_) => return true,
            Statement::BreakStatement(s) => (s.node_id.get(), &s.label, true),
            Statement::ContinueStatement(s) => (s.node_id.get(), &s.label, false),
            _ => return next,
        };
        // Skip the write only if the jump bypasses this request. In particular
        // a case break still reaches a read after the enclosing switch.
        self.p
            .sem
            .nodes()
            .ancestor_kinds(id)
            .find(|&k| match label {
                Some(l) => matches!(k, AstKind::LabeledStatement(s) if s.label.name == l.name),
                None => {
                    k.is_iteration_statement()
                        || (is_break && matches!(k, AstKind::SwitchStatement(_)))
                }
            })
            .is_some_and(|target| target.span().end > self.read)
    }
}
