import { Code, ErrorMessage, Inline, Label, Link, LoadingButton, Lozenge, Spinner, Stack, Text, Textfield, User } from '@forge/react';
import type { PanelNext, PanelView } from '../deliver/panel.ts';
import type { Screen } from './flow.ts';
import {
  CHECK_BUTTON, CHECK_GONE, CHECK_LABEL, CLOSE_BUTTON, COMMIT_LABEL, LOADING, NO_CHECK, NO_RECEIPT, OPEN_PAGE,
  dayOf, endsOf, lozengeOf, numbersOf, placeOf,
} from './words.ts';

// The panel as Jira draws it: only UI Kit parts, so it follows Jira's own look in light and in dark. No state lives
// here. `index.tsx` holds it and hands it in.

type Ours = Extract<PanelView, { is: 'ours' }>;

export interface Typed {
  commit: string;
  proofId: string;
}

export interface Props {
  screen: Screen;
  typed: Typed;
  /** True while a press waits for the backend. */
  busy: boolean;
  onType(typed: Typed): void;
  onCheck(): void;
  onClose(closeId: string): void;
}

const PageLink = ({ page }: { page: string | null }) => (page === null ? null : <Text><Link href={page}>{OPEN_PAGE}</Link></Text>);

/** The result with its day. A result is what held on that day, so the two never stand apart. */
function Result({ view }: { view: Ours }) {
  const { result, gone } = view;
  if (result === null) {
    if (gone) return <Text>{CHECK_GONE}</Text>;
    const { text, appearance } = lozengeOf('NOT PROVEN');
    return (
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center"><Lozenge appearance={appearance}>{text}</Lozenge></Inline>
        <Text>{NO_CHECK}</Text>
      </Stack>
    );
  }
  const { text, appearance } = lozengeOf(result.result);
  const numbers = numbersOf(result.shown);
  return (
    <Stack space="space.100">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Lozenge appearance={appearance}>{text}</Lozenge>
        <Text>{dayOf(result.at)}</Text>
      </Inline>
      {numbers === null ? null : <Text>{numbers}</Text>}
      {result.receipt === null ? <Text>{NO_RECEIPT}</Text> : <Text><Link href={result.receipt} openNewTab>Receipt</Link></Text>}
    </Stack>
  );
}

const Facts = ({ view }: { view: Ours }) => (
  <Stack space="space.100">
    <Text><Code>{placeOf(view.file, view.line)}</Code></Text>
    <Text>{endsOf(view.ends)}</Text>
    {view.agent ? <Text>{'Proposed through ' + view.agent.proposedBy + '. Reported reads: ' + view.agent.read + '.'}</Text> : null}
    <Inline space="space.050" alignBlock="center" shouldWrap>
      <Text>Approved by</Text>
      <User accountId={view.approvedBy} />
      <Text>{'on ' + dayOf(view.approvedAt)}</Text>
    </Inline>
  </Stack>
);

interface StepProps extends Omit<Props, 'screen'> {
  next: PanelNext;
  page: string | null;
  closing: { closeId: string; preview: string } | undefined;
  wrong: string | undefined;
}

/** The one next step. Only what can be done now is drawn. */
function Step({ next, page, closing, wrong, typed, busy, onType, onCheck, onClose }: StepProps) {
  if (next.step === 'checked') {
    return <Text>{next.say + ' Commit '}<Code>{next.commit.slice(0, 12)}</Code></Text>;
  }
  if (next.step === 'none') {
    return (
      <Stack space="space.100">
        <Text>{next.say}</Text>
        <PageLink page={page} />
      </Stack>
    );
  }
  if (closing) {
    return (
      <Stack space="space.100">
        <Text>{closing.preview}</Text>
        <Inline><LoadingButton appearance="primary" isLoading={busy} onClick={() => onClose(closing.closeId)}>{CLOSE_BUTTON}</LoadingButton></Inline>
      </Stack>
    );
  }
  return (
    <Stack space="space.100">
      <Text>{next.say}</Text>
      <PageLink page={page} />
      <Stack space="space.050">
        <Label labelFor="shipped-commit">{COMMIT_LABEL}</Label>
        <Textfield id="shipped-commit" name="commit" isMonospaced maxLength={40} value={typed.commit} isDisabled={busy}
          onChange={event => onType({ ...typed, commit: String(event.target.value) })} />
        <Label labelFor="new-check">{CHECK_LABEL}</Label>
        <Textfield id="new-check" name="check" isMonospaced maxLength={36} value={typed.proofId} isDisabled={busy}
          onChange={event => onType({ ...typed, proofId: String(event.target.value) })} />
        {wrong === undefined ? null : <ErrorMessage>{wrong}</ErrorMessage>}
      </Stack>
      {/* A button in a row keeps its own width. In a stack it would be as wide as the panel. */}
      <Inline><LoadingButton appearance="primary" isLoading={busy} onClick={onCheck}>{CHECK_BUTTON}</LoadingButton></Inline>
    </Stack>
  );
}

export function Panel({ screen, ...rest }: Props) {
  if (screen.at === 'loading') return <Spinner size="small" label={LOADING} />;
  if (screen.at === 'failed') return <Text>{screen.say}</Text>;
  const { view, closing, wrong, said } = screen;
  if (view.is === 'not-ours') {
    return (
      <Stack space="space.100">
        <Text>{view.say}</Text>
        <PageLink page={view.page} />
      </Stack>
    );
  }
  if (view.is !== 'ours') return <Text>{view.say}</Text>;
  return (
    <Stack space="space.200">
      <Result view={view} />
      <Facts view={view} />
      {said === undefined ? null : <Text weight="medium">{said}</Text>}
      <Step {...rest} next={view.next} page={view.page} closing={closing} wrong={wrong} />
    </Stack>
  );
}
