import { load } from './load.ts';
import { RECORDED, RECORDED_SET } from './recorded.ts';
import { approximate, changeOne, filled, longDay, type Field, type Report } from './verify.ts';

// The recorded check on the home page. The receipt is checked here, in this browser, by the checker and with the keys
// that the receipt page uses. Every number and the day are read out of the receipt after its signature has been
// checked. Until then, and when the check can't be made, the page shows no number at all.
const proof = document.getElementById('proof')!;
const said = document.getElementById('said')!;
const note = document.getElementById('note')!;
const button = proof.querySelector('button')!;
const time = proof.querySelector('time')!;
const change = button.textContent;

/** The one line under the word, for each state. */
const lines = {
  asking: 'Your browser has not checked this receipt yet.',
  checking: 'Checking the receipt...',
  same: 'Your browser checked the signature.',
  changed: 'The signature no longer matches.',
  failed: 'Your browser could not check this receipt.',
};

function part<T extends HTMLElement = HTMLElement>(figure: Element, selector: string) {
  return figure.querySelector<T>(selector)!;
}

/** Draw one state. Without a checked record every number, the day and the word are empty. */
function paint(state: keyof typeof lines, record?: Report, edit?: Field) {
  const shown = record?.shown;
  proof.dataset.state = state;
  note.textContent = lines[state];
  said.textContent = record?.word ?? '';
  if (record) said.dataset.word = record.word;
  else delete said.dataset.word;
  time.textContent = record?.madeAt === undefined ? '' : longDay(record.madeAt);
  if (record?.madeAt === undefined) time.removeAttribute('datetime');
  else time.dateTime = new Date(record.madeAt).toISOString().slice(0, 10);
  // One scale across the three pictures.
  const top = shown ? Math.max(...Object.values(shown).map(count => count ?? 0)) : 0;
  for (const figure of proof.querySelectorAll('figure')) {
    const field = (figure as HTMLElement).dataset.field as Field | undefined;
    const signed = shown !== undefined && field !== undefined;
    const value = signed ? shown[field] : null;
    const wrong = shown !== undefined && (field === undefined || field === edit);
    figure.classList.toggle('wrong', wrong);
    figure.toggleAttribute('data-edited', signed && field === edit);
    part(figure, '.squares').style.setProperty('--filled', filled(value, top));
    // The picture without a field is not in the receipt. It holds words and no number, and it says where it stands.
    part(figure, 'strong').textContent = !shown ? ' ' : field === undefined ? 'No total' : (value?.toLocaleString('en-US') ?? 'No count');
    // The line of a signed count: that a copy of it was changed, or the caution that the checked receipt carries for it.
    const line = field === edit ? 'Changed' : field === 'new' && record ? approximate(record) : '';
    part(figure, 'span').textContent = !shown ? '' : field === undefined ? 'Not in the receipt' : line;
  }
}

async function check() {
  button.hidden = true;
  button.textContent = change;
  paint('checking');
  try {
    const { check } = await load();
    const original = check(RECORDED, false);
    // Only the receipt as our app signed it is shown: the same answer, with its counts and its time.
    if (original.word !== 'SAME ANSWER' || !original.shown || original.madeAt === undefined) throw Error();
    // The first arrival may move. A press on the button never replays it.
    proof.dataset.arrive = '';
    paint('same', original);
    button.hidden = false;
    button.onclick = () => {
      delete proof.dataset.arrive;
      try {
        const copy = proof.dataset.state === 'same' ? changeOne(check, RECORDED, original) : undefined;
        if (copy) paint('changed', copy.record, copy.edit);
        else paint('same', original);
        button.textContent = copy ? 'Show original' : change;
      } catch {
        fail();
      }
    };
  } catch {
    fail();
  }
}

function fail() {
  button.hidden = true;
  paint('failed');
}

document.querySelector<HTMLAnchorElement>('#receipt')!.href = '/r#' + RECORDED;
document.querySelector<HTMLAnchorElement>('#receipt-set')!.href = '/r#' + RECORDED_SET;
// A person who has asked their browser to save data gets no download they did not ask for.
if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true) {
  paint('asking');
  button.textContent = 'Check the recorded receipt';
  button.hidden = false;
  button.onclick = () => void check().then(() => button.focus());
} else {
  void check();
}
