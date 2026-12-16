import api, {route} from '@forge/api';
export async function run() {
  let offset = 0;
  const keys = [];
  while (keys.length < 250) {
    const address = route`/rest/api/3/search?jql=project=X&startAt=${offset}&maxResults=50`;
    const r = await api.asUser().requestJira(address);
    if (!r.ok) break;
    const page = await r.json();
    keys.push(...page.issues.map(i => i.key));
    offset += page.issues.length;
    if (offset >= page.total || !page.issues.length) break;
  }
  return keys;
}
