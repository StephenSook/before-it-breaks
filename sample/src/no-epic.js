import api, { route } from '@forge/api';

/** How much work has no epic? */
export async function noEpic(boardId) {
  const answer = await api.asUser().requestJira(route`/rest/agile/1.0/board/${boardId}/epic/none/issue?fields=id&maxResults=1`);
  if (!answer.ok) throw new Error(`Jira answered ${answer.status}`);
  const result = await answer.json();
  return result.total;
}
