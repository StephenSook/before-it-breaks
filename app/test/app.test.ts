import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import type { Driven } from './help/drive.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const app = fileURLToPath(new URL('../', import.meta.url));

interface Module {
  key: string;
  function?: string;
  resource?: string;
  resolver?: { function: string };
  handler?: string;
  tools?: string[];
  prompt?: string;
  actionVerb?: string;
  name?: string;
  title?: string;
  runtime?: { memoryMB: number };
}
interface Manifest {
  modules: Record<string, Module[]>;
  resources: { key: string; path: string }[];
  permissions: { scopes: string[]; external: { fetch: { backend: { address: string }[] } } };
  app: { rovo: { tag: string; description: string; keywords: string[] } };
}

const manifestText = readFileSync(`${app}manifest.yml`, 'utf8');
const manifest = parse(manifestText) as Manifest;
const modules = (kind: string): Module[] => manifest.modules[kind] ?? [];

/** Starts the built files the way Forge does: a new Node process in the app's own folder. */
function inForgeFolder(code: string): unknown {
  const script = `import(${JSON.stringify(new URL('../src/dist/index.js', import.meta.url).href)}).then(async (app) => {
    const out = await (async () => { ${code} })();
    process.stdout.write(JSON.stringify(out));
  });`;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: app, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
}

/** The same folder, with pretend versions of what Forge puts around us: Jira and storage. Runs one whole check. */
async function inForge(plan: object = {}) {
  const { stdout } = await promisify(execFile)(process.execPath, [`${app}test/help/forge.child.ts`, `${app}src/dist/index.js`, JSON.stringify(plan)], { cwd: app, maxBuffer: 1e7 });
  return JSON.parse(stdout) as Driven & { name?: string; message?: string; stack?: string; printed: string[]; asked: string[]; keys: string[] };
}

beforeAll(() => {
  execFileSync(process.execPath, ['scripts/build-app.mjs'], { cwd: root, stdio: 'pipe' });
}, 600_000);

describe('the built app', () => {
  it('names the missing raw field in every built tool that needs an input', () => {
    const answers = inForgeFolder(`return {
      'check-calls': await app.checkCalls({}), 'get-repair': await app.getRepair({}), 'check-repair': await app.checkRepair({}),
      'get-proof': await app.getProof({}), 'propose-work': await app.proposeWork({}) }`) as Record<string, unknown>;
    expect(Object.keys(answers)).toHaveLength(5);
    expect(inForgeFolder('return app.nextBreaks({})')).toMatchObject({ tool: 'next-breaks', known: false, complete: false });
    for (const [tool, answer] of Object.entries(answers)) {
      expect(answer).toMatchObject({ tool, known: false, complete: false, say: expect.stringMatching(/_json|proof_id/) });
    }
  });

  it('answers every call in PageCalls: the finished ones want a person first, the others say "not built yet"', () => {
    const contracts = readFileSync(`${root}packages/contracts/src/index.ts`, 'utf8');
    const planned = /export interface PageCalls \{\n([\s\S]*?)\n\}/.exec(contracts)?.[1] ?? '';
    const names = [...planned.matchAll(/^ {2}(\w+)\(input/gm)].map((found) => found[1] ?? '');
    expect(names.length).toBeGreaterThanOrEqual(12);
    const answers = inForgeFolder(`const out = {}; console.log = () => {};
      for (const functionKey of ${JSON.stringify([...names, 'practiceSpaces', 'noSuchCall'])}) {
        out[functionKey] = await app.page({ call: { functionKey, payload: {} }, context: {} }).then((answer) => JSON.stringify(answer), (error) => error.message);
      }
      return out;`) as Record<string, string>;
    const built = [
      'listRepositories', 'scanRepository',
      'startScan', 'getRepair', 'bestInput', 'startProof', 'runStep', 'walkStep', 'finishProof',
      'listSpaces', 'pendingWork', 'reviewWork', 'proposeWork', 'approveWork', 'rejectWork',
      'checkShipped', 'closeWork', 'makePractice', 'removePractice',
    ];
    expect(names).toEqual(expect.arrayContaining(built));
    for (const name of names) expect(answers[name]).toBe(built.includes(name) ? 'Sign in to Jira first. We ask Jira as you.' : `${name} is not built yet. Nothing was done.`);
    expect(answers['practiceSpaces']).toBe('Sign in to Jira first. We ask Jira as you.');
    expect(answers['noSuchCall']).toContain('no definition');
  });

  it('logs a warning when the daily watch has no site', () => {
    const said = inForgeFolder(`const said = []; console.warn = (line) => said.push(line); await app.watch({}); return said;`);
    expect(said).toEqual(['The daily watch is not built yet. Nothing was done.']);
  });

  it('builds a page that Jira can open: no script inside the HTML, and only addresses beside it', () => {
    const html = readFileSync(`${app}static/page/index.html`, 'utf8');
    const links = [...html.matchAll(/(?:src|href)="([^"]*)"/g)].map((link) => link[1]);
    expect(links.length).toBeGreaterThan(1);
    expect(links.filter((link) => !link?.startsWith('./'))).toEqual([]);
    const blocked = /<script(?![^>]*\ssrc=)[^>]*>|<style|\sstyle=|\son\w+=/i;
    for (const bad of ['<script>go()</script>', '<style>', '<p style="x">', '<p onclick="x">']) expect(bad).toMatch(blocked);
    expect(html).not.toMatch(blocked);
  });

  it('has every file and every function the manifest names', () => {
    const names = inForgeFolder(`return Object.keys(app)`) as string[];
    const functions = modules('function');
    expect(functions.length).toBeGreaterThan(0);
    expect(functions.map((f) => f.handler).sort()).toEqual(names.map((name) => `dist/index.${name}`).sort());
    for (const { path } of manifest.resources) expect(existsSync(app + path), path).toBe(true);
    expect(existsSync(`${app}static/page/index.html`)).toBe(true);
  });
});

describe('the built app, started the way Forge starts it', () => {
  it('finds the call in our sample, picks the board, and runs the whole check', async () => {
    const { lines, ended, printed, asked, message } = await inForge();
    expect(message).toBeUndefined();
    expect(ended).toBe('SAME / DIFFERENT');
    expect(lines.map(({ step, shown }) => (shown === undefined ? step : `${step}: ${shown}`))).toEqual([
      'scan', 'repair', 'board', 'start',
      'old: 4641', 'swap: null', 'new: 4641', 'new, one item hidden: 4641', 'new, count one lower: 4640', 'old2: 4641',
      'our own count: 4641', 'old3: 4641', 'swap2: null', 'finish',
      'control: 4641', 'control, one item hidden: 4641', 'control, count one lower: 4640',
    ]);
    expect(lines[2]).toMatchObject({ items: 4641, note: 'board 1' });
    expect(asked).toEqual(['user manual']);
    // One line for each step, and no person in any of them.
    expect(printed).toHaveLength(12);
    for (const line of printed) expect(Object.keys(JSON.parse(line) as object)).toContain('step');
    expect(printed.join('')).not.toMatch(/anna|DEMO|Item|example/);
  }, 120_000);

  it('gives the request for access to the page as Forge threw it', async () => {
    const { name, message, keys } = await inForge({ deny: true });
    expect([name, message]).toEqual(['NEEDS_AUTHENTICATION_ERR', 'Authentication Required']);
    expect(keys.filter((key) => key.startsWith('proof:'))).toEqual([]);
  }, 60_000);

  it('says it in one plain sentence when something breaks, without a word about our code', async () => {
    const { name, message, stack, printed } = await inForge({ jira: { accountType: 'app' } });
    expect([name, message, stack]).toEqual(['Error', 'We could not see who is signed in, so we can not ask as you. Reload the page.', message]);
    expect(printed.join('')).not.toContain('could not see');
  }, 60_000);
});

describe('what one use costs', () => {
  const page = `${root}docs/cost.md`;
  const run = (...more: string[]) => spawnSync(process.execPath, [`${root}scripts/cost.mjs`, '--check', ...more], { encoding: 'utf8' });

  it('the page says what a run of the built app gives', () => {
    const { status, stdout, stderr } = run();
    expect(stdout, stderr).toContain('docs/cost.md says what a run gives.');
    expect(status).toBe(0);
    const words = readFileSync(page, 'utf8').replace(/<!--.*?-->/g, '').split(/\s+/).filter((word) => /[A-Za-z0-9]/.test(word));
    expect(words.length).toBeLessThan(350);
  }, 120_000);

  it('keeps both cost files when a required input is missing or empty', () => {
    // Run a private copy against the built app. All document reads and writes stay in the copy.
    const folder = mkdtempSync(join(root, '.cost-'));
    try {
      for (const name of ['scripts', 'docs/numbers', 'docs/runs', 'dates']) mkdirSync(join(folder, name), { recursive: true });
      const script = join(folder, 'scripts/cost.mjs');
      const source = readFileSync(join(root, 'scripts/cost.mjs'), 'utf8').replaceAll('../app/', '../../app/');
      const times = join(folder, 'docs/numbers/cost.json');
      const copy = join(folder, 'docs/cost.md');
      const proof = 'docs/runs/2026-12-14.json';
      writeFileSync(join(folder, 'docs/numbers/c.json'), readFileSync(join(root, 'docs/numbers/c.json')));
      writeFileSync(times, 'previous times');
      for (const [problem, message] of [
        ['missing run', 'ENOENT'], ['empty run', 'needs times'], ['empty page', 'no place'], ['empty package', 'source files'],
      ] as const) {
        const table = problem === 'empty page' ? '' : readFileSync(page, 'utf8');
        writeFileSync(copy, table);
        if (problem !== 'missing run') {
          writeFileSync(join(folder, proof), problem === 'empty run' ? '{"proofs":[]}' : readFileSync(join(root, proof), 'utf8'));
        }
        writeFileSync(script, source.replace('../node_modules/date-fns/', problem === 'empty package' ? '../dates/' : '../../node_modules/date-fns/'));
        const { status, stderr } = spawnSync(process.execPath, [script, '--write'], { encoding: 'utf8' });
        expect(status, problem + stderr).toBe(1);
        expect(stderr).toContain(message);
        expect(readFileSync(times, 'utf8')).toBe('previous times');
        expect(readFileSync(copy, 'utf8')).toBe(table);
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }, 120_000);

  it('a page with one wrong number fails, for a count and for a size', () => {
    const good = readFileSync(page, 'utf8');
    const folder = mkdtempSync(join(tmpdir(), 'cost-'));
    try {
      for (const [was, is] of [['4,964 | 14 |', '4,964 | 15 |'], ['20 KB', '30 KB'], ['A daily read with no news', 'A weekly read with no news']] as const) {
        expect(good).toContain(was);
        writeFileSync(join(folder, 'cost.md'), good.replace(was, is));
        const { status, stdout } = run('--page', join(folder, 'cost.md'));
        expect([status, stdout.includes('is not what a run gives')], is).toEqual([1, true]);
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }, 120_000);
});

describe('the manifest', () => {
  it('requires a SAME receipt with one expression as the person who closes the item', () => {
    expect(modules('jira:workflowValidator')).toEqual([{
      key: 'same-receipt-gate',
      name: 'Needs a SAME ANSWER receipt',
      description: 'Check the receipt on this work item before it can close.',
      projectTypes: ['company-managed', 'team-managed'],
      expression: "issue.properties['before-it-breaks-receipt']?.result == 'SAME'",
      errorMessage: 'This work item needs a SAME ANSWER receipt from Before It Breaks before it can close.',
    }]);
  });

  it('points only at functions, resources and tools that exist', () => {
    const functions = new Set(modules('function').map((f) => f.key));
    const resources = new Set(manifest.resources.map((r) => r.key));
    const used = new Set<string>();
    for (const [kind, list] of Object.entries(manifest.modules)) {
      if (kind === 'function') continue;
      for (const module of list) {
        const key = module.function ?? module.resolver?.function;
        if (key !== undefined) used.add(key);
        if (module.resource !== undefined) expect(resources, `${kind} ${module.key}`).toContain(module.resource);
      }
    }
    expect([...used].sort()).toEqual([...functions].sort());
    expect(modules('action').map((a) => a.key)).toEqual(modules('rovo:mcp')[0]?.tools);
  });

  it('connects the receipt agent to Jira with only the asking person\'s token', () => {
    expect(modules('rovo:agentConnector')).toEqual([{
      key: 'before-it-breaks-agent', name: 'Before It Breaks Receipts', icon: 'resource:icons;icon.svg',
      description: expect.stringContaining('receipt'), productContexts: ['jira'],
      protocols: { agent2Agent: { version: '1.0', jsonRpcTransport: { endpoint: 'receipt-agent-rpc' } } },
    }]);
    expect(modules('endpoint')).toEqual([
      { key: 'receipt-agent-rpc', remote: 'receipt-agent', route: { path: '/a2a/json-rpc' },
        auth: { appUserToken: { enabled: true } } },
      { key: 'receipt-agent-installed', remote: 'receipt-agent', route: { path: '/atlassian/installed' } },
    ]);
    expect(modules('trigger')).toEqual([{
      key: 'receipt-agent-install', endpoint: 'receipt-agent-installed', events: ['avi:forge:installed:app'],
    }]);
    expect(manifest).toMatchObject({
      remotes: [{ key: 'receipt-agent', baseUrl: 'https://beforeitbreaks.vercel.app', operations: ['compute'] }],
    });
    expect(manifest.permissions.scopes).toContain('read:jira-work');
    expect(manifest.permissions.scopes.filter(name => name.endsWith('-token'))).toEqual(['read:app-user-token']);
  });

  it('shares the sample check with the Jira agent, its skill and MCP', () => {
    expect(Object.keys(manifest.modules).sort()).toEqual(
      ['action', 'function', 'global:fullPage', 'graph:smartLink', 'jira:globalPage', 'jira:issuePanel', 'jira:workflowValidator',
        'rovo:mcp', 'rovo:agent', 'rovo:skill', 'scheduledTrigger', 'rovo:agentConnector', 'trigger', 'endpoint'].sort(),
    );
    expect(modules('rovo:mcp')[0]?.tools).toEqual(['check-calls', 'get-repair', 'check-repair', 'get-proof', 'propose-work', 'next-breaks', 'run-check', 'check-receipt']);
    const tools = ['next-breaks', 'get-proof', 'run-check', 'check-receipt'];
    expect(modules('action').find(a => a.key === 'check-receipt')).toMatchObject({
      name: 'Check a work item receipt', function: 'mcp-check-receipt', actionVerb: 'GET',
      inputs: { issue_key: { type: 'string', required: true } },
    });
    expect(modules('function').find(f => f.key === 'mcp-check-receipt')).toMatchObject({ handler: 'dist/index.checkReceipt' });
    expect(modules('action').find(a => a.key === 'run-check')).toMatchObject({
      name: 'Run the sample check', function: 'mcp-run-check', actionVerb: 'GET',
      inputs: { boardId: { type: 'string', required: false } },
    });
    expect(modules('rovo:agent')).toMatchObject([{ key: 'calls-agent', name: 'Before It Breaks', actions: tools,
      prompt: expect.stringContaining('run-check'), conversationStarters: ['What breaks next in my app?'], skills: ['retiring-calls'] }]);
    const dir = 'skills/retiring-calls';
    expect(modules('rovo:skill')).toMatchObject([{ key: 'retiring-calls', source: { dir }, dependencies: { tools } }]);
    const skill = readFileSync(app + dir + '/SKILL.md', 'utf8');
    expect(skill).toContain('allowed-tools: ' + tools.join(' '));
    expect(skill).toBe(readFileSync(root + dir + '/SKILL.md', 'utf8'));
    for (const instructions of [modules('rovo:agent')[0]?.prompt, skill]) {
      expect(instructions).toContain('When asked to propose or create a work item, do not call a tool.');
      expect(instructions).toContain('After a check on the Before It Breaks page in Jira');
      expect(instructions).toContain('choose "Show the receipt", then "Hand it over"');
      expect(instructions).toContain('Under "Where should this go?" choose "Make a Jira work item"');
      expect(instructions).toContain('MCP tool propose-work');
      expect(instructions).toContain('a person must approve on the Jira page');
      expect(instructions).not.toMatch(/open Before It Breaks in Jira/i);
    }
    const guide = readFileSync(root + 'skills/before-it-breaks/SKILL.md', 'utf8');
    expect(guide).toContain('next-breaks');
    expect(guide).toContain('run-check');
    expect(guide).toContain('Expose tools to MCP-compatible apps');
    const permissions = readFileSync(root + 'docs/permissions.md', 'utf8');
    expect(permissions).toContain('90 days');
    expect(permissions).toContain('10 Rovo credits');
  });

  it('is for Jira only and asks for no unsafe permission', () => {
    expect(manifestText).not.toMatch(/confluence|unsafe/i);
    const asked = [...Object.keys(manifest.modules), ...manifest.permissions.scopes];
    expect(asked).toContain('jira:globalPage');
    expect(asked.filter((name) => /bitbucket|compass|manage:|admin/i.test(name))).toEqual([]);
  });

  it('gives only the two functions that run proofs 1,024 MB', () => {
    const own = modules('function').filter((f) => f.runtime !== undefined);
    expect(own.map((f) => [f.key, f.runtime?.memoryMB])).toEqual([['page', 1024], ['mcp-run-check', 1024]]);
  });

  it('asks for no permission that nothing in the plan uses', () => {
    expect(manifest.permissions.scopes.filter((scope) => scope.includes('workflow'))).toEqual([]);
  });

  it('names every outside address we will need', () => {
    expect(manifest.permissions.external.fetch.backend.map((b) => b.address).sort()).toEqual([
      'api.github.com',
      'bitbucket.org',
      'codeload.github.com',
      'dac-changelogs.services.atlassian.com',
      'developer.atlassian.com',
      'github.com',
    ]);
  });

  it('keeps inside the limits for agent tools', () => {
    const { tag, description, keywords } = manifest.app.rovo;
    expect(tag.length).toBeLessThanOrEqual(8);
    expect(description.length).toBeLessThanOrEqual(100);
    expect(keywords.join('').length).toBeLessThanOrEqual(50);
    expect(modules('rovo:mcp')).toHaveLength(1);
    for (const { key, actionVerb } of modules('action')) {
      expect(key.length).toBeLessThan(64);
      expect(actionVerb).toBe(key === 'propose-work' ? 'CREATE' : 'GET');
    }
    for (const name of [modules('rovo:mcp')[0]?.name ?? '']) expect(name.length).toBeLessThanOrEqual(30);
  });

  it('explains who can open a pull request and who must merge it', () => {
    const guide = readFileSync(root + 'docs/pull-requests.md', 'utf8');
    expect(guide).toContain('Anyone who can use the app on the Jira site named in `.before-it-breaks`');
    expect(guide).toContain('A person must always merge it on GitHub.');
  });

  it('explains what comparing two receipts reveals', () => {
    const guide = readFileSync(root + 'docs/permissions.md', 'utf8');
    expect(guide).toContain('whether two receipts came from the same Jira site');
    expect(guide).toContain('whether the same person ran both checks');
    expect(guide).toContain('These codes do not identify the site or the person.');
  });

  it('asks for exactly the permissions that docs/permissions.md explains', () => {
    const explained = [...readFileSync(`${root}docs/permissions.md`, 'utf8').matchAll(/^\| `([^`]+)` \| [^|\n]{10,} \|$/gm)].map((row) => row[1]);
    const asked = [...manifest.permissions.scopes, ...manifest.permissions.external.fetch.backend.map((b) => b.address)];
    expect(asked.length).toBeGreaterThan(10);
    expect(explained.sort()).toEqual(asked.sort());
  });
});
