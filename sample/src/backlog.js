import api, { route } from '@forge/api';

/** What the brief says about a board: how many items wait in its backlog, and the first page of them. */
export async function backlogBrief(boardId) {
  const answer = await api.asUser().requestJira(route`/rest/agile/1.0/board/${boardId}/backlog?fields=summary`);
  if (!answer.ok) throw new Error(`Jira answered ${answer.status}`);
  const page = await answer.json();
  return {
    waiting: page.total,
    next: page.issues.map((issue) => ({ key: issue.key, summary: issue.fields.summary })),
  };
}
