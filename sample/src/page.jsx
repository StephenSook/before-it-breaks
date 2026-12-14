import React, { useEffect, useState } from 'react';
import { invoke } from '@forge/bridge';
import ForgeReconciler, { DynamicTable, Heading, Text, Textfield } from '@forge/react';

const COLUMNS = { cells: [{ key: 'key', content: 'Key' }, { key: 'summary', content: 'Summary' }] };

/** How much work waits on a board, and what comes next. */
function Brief() {
  const [boardId, setBoardId] = useState('1');
  const [brief, setBrief] = useState(null);

  useEffect(() => {
    invoke('brief', { boardId }).then(setBrief, () => setBrief(null));
  }, [boardId]);

  const rows = (brief?.next ?? []).map(({ key, summary }) => ({ key, cells: [{ content: key }, { content: summary }] }));
  return (
    <>
      <Textfield name="board" defaultValue={boardId} onBlur={(event) => setBoardId(event.target.value)} />
      <Heading as="h2">{brief ? `${brief.waiting} items are waiting` : 'Pick a board'}</Heading>
      <DynamicTable head={COLUMNS} rows={rows} />
      <Text>The next 50, in the order of the board.</Text>
    </>
  );
}

ForgeReconciler.render(<Brief />);
