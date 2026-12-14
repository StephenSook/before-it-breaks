/* global document */
import { invoke } from '@forge/bridge';

const state = document.getElementById('state'); const out = document.getElementById('out');
const fact = async (name, options, tag) => {
  state.textContent = `reading ${name}`; const t = performance.now(); let r;
  try { r = await invoke('fact', { name, options, tag }); } catch (e) { r = { error: String(e?.message ?? e) }; }
  const wallMs = Math.round(performance.now() - t);
  out.textContent += `${name}${tag ?? ''} ${wallMs} ms ${r?.error ? 'ERROR ' + r.error.slice(0, 200) : 'ok'}\n`;
  return { name, tag, wallMs, value: r, error: r?.error };
};
const button = (id, run) => { document.getElementById(id).onclick = async () => { out.textContent = ''; const times = await run(); await invoke('note', { id, times: times.map(({ name, tag, wallMs, error }) => ({ name, tag, wallMs, error })) }); state.textContent = `${id} DONE`; }; };

button('facts', async () => {
  const done = [];
  for (const name of ['who', 'sunset', 'count', 'post', 'zero', 'signing', 'order', 'whole', 'workflows']) done.push(await fact(name));
  for (const board of await invoke('boards')) done.push(await fact('epic', { board }, `-${board}`));
  for (const i of [1, 2, 3]) done.push(await fact('big', {}, `-${i}`));
  done.push(await fact('big', { size: 5001 }, '-5001')); done.push(await fact('big', { list: 'issue' }, '-issue'));
  return done;
});
button('cost', async () => {
  const done = [];
  for (let i = 1; i <= 12; i++) {
    const r = await fact('spend', {}, `-${i}`); done.push(r);
    const last = Array.isArray(r.value) ? r.value.at(-1) : null; const left = last?.quota?.left;
    if (!last || last.status !== 200 || !last.quota || (left !== null && left < 17001)) break;
  }
  done.push(await fact('cost')); return done;
});
button('box', async () => {
  const done = [];
  for (const round of [1, 2]) { done.push(...await Promise.all(Array.from({ length: 6 }, (_, i) => fact('box', {}, `-${round}.${i}`)))); }
  for (let i = 0; i < 5; i++) done.push(await fact('box', {}, `-3.${i}`));
  return done;
});
state.textContent = 'READY';
