import { Fragment } from 'react';
import { opens, pairsOf, type Block, type Inline, type Paragraph, type WorkForm } from '../form.ts';
import { Yours } from '../parts.tsx';

/** An address as a person reads it, without the part that every address starts with. */
const short = (url: string): string => url.replace(/^https:\/\//, '');

/**
 * One piece of a line. Text is text and nothing else, whatever it holds: only a link that the form itself names is
 * drawn as a link, and only when it is a plain https address. Any other address stands there as its letters.
 */
function Piece({ part, open }: { part: Inline; open: (url: string) => void }) {
  if (part.type === 'inlineCard') {
    const url = part.attrs.url;
    if (!opens(url)) return <Yours>{url}</Yours>;
    return (
      <button type="button" className="link item-card" onClick={() => open(url)}>
        <Yours>{short(url)}</Yours>
      </button>
    );
  }
  const mark = part.marks?.[0];
  if (mark?.type === 'code') return <code>{part.text}</code>;
  if (mark?.type !== 'link') return <Yours>{part.text}</Yours>;
  const href = mark.attrs.href;
  // A link we will not open is shown whole: its words and where it wanted to go.
  if (!opens(href)) return <Yours>{`${part.text} (${href})`}</Yours>;
  return (
    <button type="button" className="link" onClick={() => open(href)}>
      <Yours>{part.text}</Yours>
    </button>
  );
}

const pieces = (content: Inline[], open: (url: string) => void) => content.map((part, n) => <Piece key={n} part={part} open={open} />);

/** One line of the item. A line that ends in an address, such as the receipt, stays one line. */
function Line({ line, open }: { line: Paragraph; open: (url: string) => void }) {
  const last = line.content.at(-1);
  return <p data-ends={last?.type === 'inlineCard' && opens(last.attrs.url) ? 'address' : undefined}>{pieces(line.content, open)}</p>;
}

/** A value that is a number is set as a number. Words such as "no total" are set as words, so they are never read as one. */
const isNumber = (value: string): boolean => /^\d[\d,. ]*$/.test(value);

function Part({ block, open }: { block: Block; open: (url: string) => void }) {
  if (block.type === 'paragraph') return <Line line={block} open={open} />;
  if (block.type === 'heading') return <h2 className="item-head">{pieces(block.content, open)}</h2>;
  if (block.type === 'orderedList') {
    return (
      <ol className="item-steps">
        {block.content.map((item, n) => (
          <li key={n}>
            {item.content.map((line, m) => (
              <Line key={m} line={line} open={open} />
            ))}
          </li>
        ))}
      </ol>
    );
  }
  if (block.type === 'expand') {
    // A folded part is closed until asked for. One press opens it, and every word in it goes to Jira as it stands.
    return (
      <details className="item-fold">
        <summary>
          <Yours>{block.attrs.title}</Yours>
        </summary>
        {block.content.map((line, n) => (
          <Line key={n} line={line} open={open} />
        ))}
      </details>
    );
  }
  const pairs = pairsOf(block);
  if (pairs !== null) {
    // The answers of the check, each under its name, set large the way they are on the board.
    return (
      <dl className="item-numbers">
        {pairs.map(({ name, value }, n) => (
          <div key={n}>
            <dt>
              <Yours>{name}</Yours>
            </dt>
            <dd className={isNumber(value) ? 'num' : 'word'}>
              <Yours>{value}</Yours>
            </dd>
          </div>
        ))}
      </dl>
    );
  }
  return (
    <table className="item-table">
      <tbody>
        {block.content.map((row, n) => (
          <tr key={n}>
            {row.content.map((cell, m) => {
              const lines = cell.content.map((line, k) => <Fragment key={k}>{pieces(line.content, open)} </Fragment>);
              return cell.type === 'tableHeader' ? <th key={m}>{lines}</th> : <td key={m}>{lines}</td>;
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * The work item as it will be in Jira, in its own order: where it goes, its title, then each part of its text. The
 * answers of the check are set large, the steps are a numbered list, and the two folded parts are closed. Every word
 * here is a word that goes to Jira, so none of it counts as ours.
 */
export function Item({ form, open }: { form: WorkForm; open: (url: string) => void }) {
  return (
    <div className="item">
      <p className="item-goes">
        <Yours>{form.destination}</Yours>
      </p>
      <p className="item-title">
        <Yours>{form.title}</Yours>
      </p>
      {form.description.content.map((block, n) => (
        <Part key={n} block={block} open={open} />
      ))}
    </div>
  );
}
