import { randomUUID } from 'node:crypto';
import type { Level } from '@bib/contracts';
import { repository } from '../input/refs.ts';
import { Plain } from '../plain.ts';
import { openScan } from '../proof/check.ts';
import { filesSha256, hashParts } from '../proof/hash.ts';
import { callIdIn, levelIn, scanIdIn } from '../resolvers/edge.ts';
import { put, take } from '../store/pack.ts';
import { who } from './history.ts';
import { patchFile } from './patch.ts';
import { invalid, just, PREVIEW_MS, revisionOf, type Delivery } from './work-item.ts';

type Site = Delivery & { installId: string };
type Input = { scanId: string; callId: string; level: Level; branch: string };
type Patch = ReturnType<typeof patchFile>;
type Sample = { repo: string; base: string; commit: string; files: string };
export type Target = { repo: string; base: string; commit: string; head: string; title: string; body: string };
export type Pull = { number: number; sha: string; closed: boolean };
type Draft = { input: Input; until: number; seal: string };
type Preview = Target & { patch: Patch; say: string; proposalId?: string; until?: number };

/** Test adapter only. stage creates a new ref, never updates one. open and close must reject a moved head. */
export interface GitHub {
  head(repo: string, branch: string): Promise<string | undefined>;
  file(repo: string, commit: string, path: string): Promise<string | undefined>;
  stage(target: Target, patch: Patch): Promise<string>;
  open(target: Target, expected: string): Promise<Pull>;
  /** Look up our exact branch. Return undefined only for confirmed absence. Throw on uncertainty. */
  find(target: Target): Promise<Pull | undefined>;
  close(target: Target, number: number, expected: string): Promise<void>;
}

type Slot = {
  target: Target;
  until: number;
  state: 'staging' | 'opening' | 'unknown' | 'open' | 'edited';
  sha?: string;
  number?: number;
};
const day = 86_400_000;
const moved = 'The code moved, scan again. Your patch file is ready.';
const unavailable = 'Could not check GitHub. Your patch file is ready.';
const marker = 'Add .before-it-breaks with this Jira site on one line, then scan again.';
const install = (env: Site) => hashParts(['install', env.installId]);
const seal = (env: Site, salt: string, until: number, target: Target, patch: Patch) =>
  hashParts(['pull', install(env), who(salt, env.person), env.version, String(until), JSON.stringify(target), patch.patchSha256]);

/**
 * One shared pretend service across installs. Keep it out of Forge entry points.
 * A live service needs a durable atomic reservation across sites. Per-install KVS cannot enforce the total.
 */
export class PullRequests {
  private readonly slots = new Map<string, Slot>();
  constructor(private readonly git: GitHub, private readonly sample: Sample, private readonly now: () => number) {}

  private limit(key: string) {
    if (this.slots.has(key)) return 'This install has a request. Try again when it closes. Your patch file is ready.';
    if (this.slots.size >= 20) return 'All 20 places are in use. Try again when one closes. Your patch file is ready.';
    return '';
  }

  private async build(env: Site, input: Input, id: string, salt: string) {
    const { tools, person } = env;
    const { files } = await openScan(tools, salt, person, input.scanId);
    const repair = tools.engine.repair(files, input.callId, input.level);
    if (repair.kind !== 'patched') throw new Plain(repair.message);
    const digest = filesSha256(files);
    const source = await revisionOf(env, input.scanId, digest);
    const base = input.branch;
    const url = source.url ?? 'https://github.com/' + this.sample.repo;
    const { host, project: repo } = repository(url, base);
    const sample = repo === this.sample.repo && host === 'github.com' && digest === this.sample.files && base === this.sample.base;
    const commit = source.url ? source.name.split(' ')[0]! : this.sample.commit;
    const eligible = host === 'github.com' && (source.url || sample) && /^[a-f0-9]{40}$/.test(commit);
    const patch = patchFile(files, repair, eligible ? { kind: 'branch', name: base } : source);
    const target: Target = {
      repo, base, commit, head: 'bib/' + id, title: 'Replace a retiring Jira call',
      body: patch.note + '\nShip this to each version your customers still use.',
    };
    return { target, patch, sample, eligible };
  }

  private async ready(env: Site, change: Awaited<ReturnType<PullRequests['build']>>) {
    const { target: { repo, base, commit }, eligible, sample } = change;
    if (!eligible) return 'Scan a GitHub branch first. Your patch file is ready.';
    const limit = this.limit(install(env));
    if (limit) return limit;
    try {
      if (await this.git.head(repo, base) !== commit) return moved;
      if (!sample) {
        const site = env.person.site;
        const line = await this.git.file(repo, commit, '.before-it-breaks');
        if (!site || ![site, site + '\n', site + '\r\n'].includes(line ?? '')) return marker;
      }
      return '';
    } catch { return unavailable; }
  }

  async preview(env: Site, raw: unknown): Promise<Preview> {
    const value = just(raw, ['scanId', 'callId', 'level', 'branch']);
    const { branch } = value;
    if (!env.installId || !env.person.site || typeof branch !== 'string' || !/^[\w][\w./-]{0,199}$/.test(branch) ||
        branch.startsWith('refs/') || branch === 'HEAD') throw invalid();
    const input = { scanId: scanIdIn(value), callId: callIdIn(value), level: levelIn(value), branch };
    const proposalId = randomUUID();
    const salt = await env.tools.store.salt();
    const change = await this.build(env, input, proposalId, salt);
    const { target, patch } = change;
    const say = await this.ready(env, change);
    if (say) return { ...target, patch, say };
    const now = this.now();
    const until = now + PREVIEW_MS;
    const draft: Draft = { input, until, seal: seal(env, salt, until, target, patch) };
    if (!await put(env.kv, 'pull:draft:' + proposalId, draft, { now, ttlMs: PREVIEW_MS, once: true })) throw invalid();
    return { ...target, patch, proposalId, until, say: 'Check the full patch and branch before you approve.' };
  }

  async approve(env: Site, raw: unknown) {
    const { proposalId, patchSha256 } = just(raw, ['proposalId', 'patchSha256']);
    if (typeof proposalId !== 'string' || !/^[a-f0-9-]{36}$/.test(proposalId)) throw invalid();
    const draft = await take(env.kv, 'pull:draft:' + proposalId, this.now()) as Draft | undefined;
    if (!draft) throw invalid();
    const salt = await env.tools.store.salt();
    const change = await this.build(env, draft.input, proposalId, salt);
    const { target, patch } = change;
    if (patchSha256 !== patch.patchSha256 || draft.seal !== seal(env, salt, draft.until, target, patch)) throw invalid();
    const say = await this.ready(env, change);
    const now = this.now();
    if (draft.until <= now || !await put(env.kv, 'pull:used:' + proposalId, true, { now, ttlMs: day, once: true })) throw invalid();
    const key = install(env);
    // No await between the last limit check and reservation.
    const full = say || this.limit(key);
    if (full) return { patch, say: full };
    if (this.now() >= draft.until) throw invalid();
    const slot: Slot = { target, state: 'staging', until: Math.min(draft.until, now + 60_000) };
    this.slots.set(key, slot);
    try {
      const sha = await this.git.stage(target, patch);
      const base = await this.git.head(target.repo, target.base);
      const head = await this.git.head(target.repo, target.head);
      if (base !== target.commit || head !== sha || !/^[a-f0-9]{40}$/.test(sha)) return { patch, say: moved };
      if (this.slots.get(key) !== slot || this.now() >= slot.until) return { patch, say: unavailable };
      slot.sha = sha;
      slot.state = 'opening';
      slot.until = this.now() + day;
      // A lost reply must not turn into a second create. Keep the place until reconciled.
      const pull = await this.git.open(target, sha).catch(() => this.git.find(target));
      if (!pull || pull.closed) return { patch, say: unavailable };
      if (pull.sha !== sha) {
        slot.state = 'edited';
        return { patch, say: moved };
      }
      slot.state = 'open';
      slot.number = pull.number;
      slot.until = this.now() + day;
      return { number: pull.number, patch, say: 'Opened pull request ' + pull.number + '.' };
    } catch {
      return { patch, say: unavailable };
    } finally {
      if (slot.state === 'opening') slot.state = 'unknown';
      if (slot.state === 'staging' && this.slots.get(key) === slot) this.slots.delete(key);
    }
  }

  /** Called with a controlled clock in tests. Never close an edited branch or release its place while open. */
  async sweep() {
    for (const [key, slot] of this.slots) {
      const { target, sha } = slot;
      if (slot.state === 'staging') {
        if (this.now() >= slot.until) this.slots.delete(key);
        continue;
      }
      if (slot.state === 'opening') continue;
      try {
        const pull = await this.git.find(target);
        if (this.slots.get(key) !== slot) continue;
        if (!pull) {
          if (slot.state === 'unknown') this.slots.delete(key);
          continue;
        }
        if (!pull.closed) {
          if (slot.state === 'edited' || !sha) continue;
          if (pull.sha !== sha || (slot.number && slot.number !== pull.number) ||
              await this.git.head(target.repo, target.head) !== sha) {
            slot.state = 'edited';
            continue;
          }
          slot.state = 'open';
          slot.number = pull.number;
          if (this.now() < slot.until) continue;
          await this.git.close(target, pull.number, sha);
          if (!(await this.git.find(target))?.closed) continue;
        }
        if (this.slots.get(key) === slot) this.slots.delete(key);
      } catch { /* Unknown state. Keep the place. */ }
    }
  }
}
