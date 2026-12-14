import api, { route } from '@forge/api';

/** One item, for the line that the person opens. */
export async function readItem(key) {
  const answer = await api.asUser().requestJira(route`/rest/api/3/issue/${key}?fields=summary,status`);
  if (!answer.ok) throw new Error(`Jira answered ${answer.status}`);
  const item = await answer.json();
  return { key: item.key, summary: item.fields.summary, status: item.fields.status.name };
}

/** The projects that the person can pick from. */
export async function listProjects() {
  const answer = await api.asUser().requestJira(route`/rest/api/3/project/search?maxResults=50`);
  if (!answer.ok) throw new Error(`Jira answered ${answer.status}`);
  const { values } = await answer.json();
  return values.map((project) => ({ key: project.key, name: project.name }));
}
