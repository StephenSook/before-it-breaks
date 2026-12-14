import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify, webcrypto } from 'node:crypto';
import { ask, ids, shape } from './jira.js';
import { callHash, differences, sameOrder } from './measure.js';
import { runBoxOnce } from './box.js';
import { BACKLOG_BOARD, EPIC_BOARDS, SECOND_BOARD, SPRINT } from './config.js';

const OLD = `/rest/agile/1.0/board/${BACKLOG_BOARD}`;
const NEW = `/rest/software/1.0/board/${BACKLOG_BOARD}`;
const q = encodeURIComponent;
const EVERY = 'created >= "2000-01-01" ORDER BY created ASC';
const look = async (...a) => { const r = await ask(...a); return { ...r.seen, got: shape(r.body) }; };

async function who() {
  const out = {};
  for (const as of ['user', 'app']) { const r = await ask(as, 'GET', '/rest/api/3/myself'); out[as] = { ...r.seen, accountType: r.body?.accountType, headerNames: r.headerNames }; }
  return out;
}

// Fact 1: do the count calls answer the signed-in person, and do they match the old total?
async function count() {
  const out = [];
  for (const as of ['user', 'app']) for (const list of ['backlog', 'issue']) {
    const old = await look(as, 'GET', `${OLD}/${list}?maxResults=1&fields=id`);
    const now = await look(as, 'GET', `${NEW}/${list}/approximate-count`);
    out.push({ list, as, oldTotal: old.got?.total, count: now.got?.count, equal: Number.isInteger(old.got?.total) && old.got.total === now.got?.count, old, now });
  }
  const jql = 'created >= "2000-01-01"';
  for (const as of ['user', 'app']) out.push({ list: 'search', as, now: await look(as, 'POST', '/rest/api/3/search/approximate-count', { jql }) });
  return out;
}

// Fact 2: what one call costs. Jira only prints the points left when the hour is nearly used up,
// so `spend` reads 5,000-item pages until the number shows, and `cost` then reads it around each call.
async function spend({ floor = 12000 } = {}) {
  const t = performance.now(); const pages = []; let token = '';
  while (performance.now() - t < 14000) {
    const r = await ask('user', 'GET', `${NEW}/issue?fields=id&maxResults=5000${token && `&nextPageToken=${q(token)}`}`);
    pages.push({ at: r.seen.at, status: r.seen.status, ms: r.seen.ms, items: ids(r.body).length, quota: r.seen.quota, headers: r.seen.headers });
    token = r.body?.nextPageToken ?? '';
    const left = r.seen.quota?.left;
    if (r.seen.status !== 200 || (left !== null && left !== undefined && left < floor + 5001)) break;
  }
  return pages;
}
async function cost() {
  const probe = ['user', 'GET', '/rest/api/3/serverInfo'];
  const calls = {
    'old page, 50 items': ['user', 'GET', `${OLD}/backlog?maxResults=50&fields=id`],
    'new page, 50 items': ['user', 'GET', `${NEW}/backlog?maxResults=50&fields=id`],
    'board count call': ['user', 'GET', `${NEW}/backlog/approximate-count`],
    'search count call (POST)': ['user', 'POST', '/rest/api/3/search/approximate-count', { jql: 'created >= "2000-01-01"' }],
    'new page, 1 item': ['user', 'GET', `${NEW}/backlog?maxResults=1&fields=id`],
    'one 5,000 page': ['user', 'GET', `${NEW}/backlog?maxResults=5000&fields=id`],
  };
  const out = []; let before = (await ask(...probe)).seen;
  for (const [name, call] of Object.entries(calls)) for (let i = 0; i < (name.includes('5,000') ? 1 : 3); i++) {
    const r = await ask(...call); const now = r.seen;
    const known = before.quota?.left != null && now.quota?.left != null && now.quota.resetsIn <= before.quota.resetsIn;
    out.push({ name, status: now.status, at: now.at, ms: now.ms, items: ids(r.body).length, before: before.headers, after: now.headers, points: known ? before.quota.left - now.quota.left : null });
    before = now;
  }
  return out;
}

// Fact 3: the new search by POST, with a startAt and with expand as a list. The first and last rows must work.
async function post() {
  const base = { jql: EVERY, maxResults: 2, fields: ['summary'] }; const p = '/rest/api/3/search/jql';
  const out = {};
  out['plain (control)'] = await look('user', 'POST', p, base);
  out['with startAt 0'] = await look('user', 'POST', p, { ...base, startAt: 0 });
  out['with startAt 2'] = await look('user', 'POST', p, { ...base, startAt: 2 });
  out['with expand as a list'] = await look('user', 'POST', p, { ...base, expand: ['names', 'schema'] });
  out['with a made-up name'] = await look('user', 'POST', p, { ...base, notAName: 1 });
  out['with validateQuery'] = await look('user', 'POST', p, { ...base, validateQuery: 'strict' });
  out['with expand as text (control)'] = await look('user', 'POST', p, { ...base, expand: 'names,schema' });
  const a = await ask('user', 'GET', `${p}?jql=${q(EVERY)}&maxResults=2&fields=id`); const b = await ask('user', 'GET', `${p}?jql=${q(EVERY)}&maxResults=2&fields=id&startAt=2`);
  out['GET with startAt 2'] = { ...b.seen, got: shape(b.body), samePageAsNoStartAt: ids(a.body).length > 0 && callHash(ids(a.body)) === callHash(ids(b.body)) };
  return out;
}

// Fact 4: a page of zero items.
async function zero() {
  return [
    await look('user', 'GET', `/rest/api/3/search?jql=${q(EVERY)}&maxResults=0`),
    await look('user', 'GET', `/rest/api/3/search/jql?jql=${q(EVERY)}&maxResults=0`),
    await look('user', 'GET', `/rest/api/3/search/jql?jql=${q(EVERY)}&maxResults=1`),
    await look('user', 'POST', '/rest/api/3/search/jql', { jql: EVERY, maxResults: 0 }),
    await look('user', 'GET', `${OLD}/backlog?maxResults=0&fields=id`),
    await look('user', 'GET', `${NEW}/backlog?maxResults=0&fields=id`),
  ];
}

// Fact 5: which query counts the same items as the "no epic" call? The ids are compared, not only the number.
async function epic({ board }) {
  const all = async (path) => { const list = []; let token = ''; let last; for (let i = 0; i < 4; i++) { const r = await ask('user', 'GET', path + (token && `&nextPageToken=${q(token)}`)); last = r.seen; if (r.seen.status !== 200) break; list.push(...ids(r.body)); token = r.body.nextPageToken ?? ''; if (!token || r.body.isLast) break; } return { list, last }; };
  const base = `/rest/software/1.0/board/${board}`; const old = `/rest/agile/1.0/board/${board}`;
  const first = await ask('user', 'GET', `${old}/epic/none/issue?fields=id&maxResults=5000`); const want = ids(first.body); const wantSet = new Set(want);
  const now = await all(`${base}/epic/none/issue?fields=id&maxResults=5000`);
  const out = { board, old: { ...first.seen, got: shape(first.body) }, newCall: { ...now.last, items: now.list.length, sameIds: want.length > 0 && callHash([...now.list].sort()) === callHash([...want].sort()) }, queries: {} };
  for (const jql of ['parent = null', 'parent is EMPTY', '"Epic Link" is EMPTY']) {
    const c = await look('user', 'GET', `${base}/issue/approximate-count?jql=${q(jql)}`);
    const l = await all(`${base}/issue?fields=id&maxResults=5000&jql=${q(jql)}`);
    out.queries[jql] = { count: c.got?.count, call: c, items: l.list.length, notInOld: l.list.filter((x) => !wantSet.has(x)).length, missing: want.length - l.list.filter((x) => wantSet.has(x)).length, equal: want.length > 0 && c.got?.count === want.length && l.list.length === want.length };
  }
  return out;
}

// Fact 6: Ed25519 in a Forge function, checked against test 2 of RFC 8032 and against a changed message.
async function signing() {
  const hex = (s) => Buffer.from(s, 'hex');
  const seed = hex('4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb'); const pub = hex('3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c');
  const want = '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00';
  const key = createPrivateKey({ key: Buffer.concat([hex('302e020100300506032b657004220420'), seed]), format: 'der', type: 'pkcs8' });
  const t = performance.now(); const sig = sign(null, hex('72'), key); const signMs = performance.now() - t;
  const open = createPublicKey({ key: Buffer.concat([hex('302a300506032b6570032100'), pub]), format: 'der', type: 'spki' });
  const pair = generateKeyPairSync('ed25519'); const made = sign(null, Buffer.from('a receipt'), pair.privateKey);
  const web = await webcrypto.subtle.importKey('raw', pub, 'Ed25519', true, ['verify']);
  return { node: process.version, openssl: process.versions.openssl, matchesRfc8032: sig.toString('hex') === want, signatureBytes: sig.length, signMs: Number(signMs.toFixed(3)),
    verifies: verify(null, hex('72'), open, sig), changedMessageVerifies: verify(null, hex('73'), open, sig), newKeyVerifies: verify(null, Buffer.from('a receipt'), pair.publicKey, made),
    webCryptoVerifies: await webcrypto.subtle.verify('Ed25519', web, sig, hex('72')), webCryptoChangedMessage: await webcrypto.subtle.verify('Ed25519', web, sig, hex('73')) };
}

// Fact 8: the biggest page, ids only.
async function big({ list = 'backlog', size = 5000 } = {}) {
  const r = await ask('user', 'GET', `${NEW}/${list}?fields=id&maxResults=${size}`);
  return { ...r.seen, got: shape(r.body), order: callHash(ids(r.body)) };
}

// Fact 9: the same page three times, old call and new call, first page and second page.
async function order() {
  const read3 = async (path) => { const r = []; for (let i = 0; i < 3; i++) r.push(await ask('user', 'GET', path)); return { path: path.replace(/nextPageToken=.*/, 'nextPageToken=...'), reads: r.map((x) => ({ status: x.seen.status, at: x.seen.at, ms: x.seen.ms, items: ids(x.body).length, hash: callHash(ids(x.body)), headers: x.seen.headers })), ...sameOrder(r.map((x) => ids(x.body))), first: r[0] }; };
  const a = await read3(`${OLD}/backlog?fields=id&maxResults=50`); const b = await read3(`${NEW}/backlog?fields=id&maxResults=50`);
  const c = await read3(`${OLD}/backlog?fields=id&maxResults=50&startAt=50`); const d = await read3(`${NEW}/backlog?fields=id&maxResults=50&nextPageToken=${q(b.first.body?.nextPageToken ?? '')}`);
  const same = (x, y) => sameOrder([ids(x.first.body), ids(y.first.body)]);
  const out = { oldPage1: a, newPage1: b, oldPage2: c, newPage2: d, page1OldAgainstNew: same(a, b), page2OldAgainstNew: same(c, d), page1AgainstPage2: same(a, c) };
  for (const k of ['oldPage1', 'newPage1', 'oldPage2', 'newPage2']) delete out[k].first;
  return out;
}

// Fact 10: the shutdown headers on each retiring call we can reach, and their absence on the new one.
async function sunset() {
  const out = [];
  for (const path of [`${OLD}/backlog?maxResults=1&fields=id`, `${OLD}/issue?maxResults=1&fields=id`, `${OLD}/epic/none/issue?maxResults=1&fields=id`, '/rest/agile/1.0/epic/none/issue?maxResults=1&fields=id', `${NEW}/backlog?maxResults=1&fields=id`]) {
    // A call our permissions do not cover throws. Write that down and go on to the next one.
    try { out.push((await ask('user', 'GET', path)).seen); } catch (e) { out.push({ path, error: String(e?.message ?? e) }); }
  }
  return out;
}

// Fact 12: is the whole answer the same, apart from the names the new call has lost? The old call is read twice, as a control.
async function whole() {
  const out = [];
  for (const path of [`board/${BACKLOG_BOARD}/backlog`, `board/${SECOND_BOARD}/backlog`, `sprint/${SPRINT}/issue`]) for (const size of ['', '?maxResults=1', '?maxResults=0']) {
    const [a, b, again] = [await ask('user', 'GET', `/rest/agile/1.0/${path}${size}`), await ask('user', 'GET', `/rest/software/1.0/${path}${size}`), await ask('user', 'GET', `/rest/agile/1.0/${path}${size}`)];
    const [x, y, z] = [a, b, again].map((r) => r.body ?? {});
    const texts = (j) => (j.issues ?? []).map((i) => JSON.stringify(i));
    out.push({ path: path + size, at: a.seen.at, status: [a.seen.status, b.seen.status, again.seen.status], items: [ids(x).length, ids(y).length], expand: [x.expand, y.expand], sameExpand: x.expand === y.expand,
      namesOld: Object.keys(x), namesNew: Object.keys(y), sameOrder: sameOrder([ids(x), ids(y)]), differs: differences(x, y), itemsWithTheSameText: texts(x).filter((t, i) => t === texts(y)[i]).length,
      oldAgainstItself: differences(x, z), selfStartsWith: String(x.issues?.[0]?.self).replace(/[0-9a-f-]{36}/, '(site id)').replace(/\/\/[^/]+\.atlassian\.net/, '//(site)').replace(/\d+$/, '(item)') });
  }
  return out;
}

// Fact 13: does workflow search answer with our read permissions? The second address needs only read:workflow:jira, so it is the control.
async function workflows() {
  const out = [];
  for (const as of ['user', 'app']) for (const path of ['/rest/api/3/workflow/search?maxResults=1', '/rest/api/3/workflows/search?maxResults=1']) {
    try { const r = await ask(as, 'GET', path); out.push({ ...r.seen, total: r.body?.total, rows: r.body?.values?.length }); } catch (e) { out.push({ who: as, path, at: new Date().toISOString(), error: String(e?.message ?? e) }); }
  }
  return out;
}

const boxed = (o) => runBoxOnce(o);
export const FACTS = { who, count, spend, cost, post, zero, epic, signing, big, order, sunset, whole, workflows, box: boxed };
export const BOARDS = EPIC_BOARDS;
