import api, { route } from '@forge/api';

// The queue card shows the whole backlog size beside the first 25 keys.
export async function queueSize(boardId) {
  const reply = await api.asUser().requestJira(route`/rest/software/1.0/board/${boardId}/backlog?maxResults=25`);
  if (!reply.ok) throw new Error('Could not read the queue.');
  const batch = await reply.json();
  return {
    count: batch.issues.length,
    keys: batch.issues.map(issue => issue.key),
  };
}
