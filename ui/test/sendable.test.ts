import { describe, expect, it } from 'vitest';
import { KEY_REASON, NOT_CODE, missed, whyNotByName, whyNotByText } from '../src/sendable.ts';
import { counted } from '../src/words.ts';

// Each sample is put together here, so that no text shaped like a real key is ever written in this repo.
const letters = (n: number, from = 'aB3dE5gH7jK9mN1pQ2rS4tU6vW8xY0zA'): string => from.repeat(Math.ceil(n / from.length)).slice(0, n);
const SAMPLES: Record<string, string> = {
  'a private key block': `${'-'.repeat(5)}BEGIN RSA PRIVATE ${'KEY'}${'-'.repeat(5)}\n${letters(64)}\n`,
  'an OpenSSH private key block': `${'-'.repeat(5)}BEGIN OPENSSH PRIVATE ${'KEY'}${'-'.repeat(5)}`,
  'an AWS access key': `const id = "${'AK'}${'IA'}${letters(16, 'ABCD2345EFGH6789')}";`,
  'a GitHub token': `token: ${'gh'}${'p_'}${letters(36)}`,
  'a new GitHub token': `${'github'}${'_pat_'}${letters(40)}`,
  'an Atlassian API token': `const api = '${'AT'}${'ATT'}${letters(60)}';`,
  'a Slack token': `${'xo'}${'xb-'}${'1234567890-1234567890-'}${letters(24)}`,
  'a Google API key': `key=${'AI'}${'za'}${letters(35)}`,
  'a Stripe secret key': `${'sk'}${'_live_'}${letters(24)}`,
  'a signed web token': `${'ey'}${'J'}${letters(20)}.${'ey'}${'J'}${letters(30)}.${letters(40)}`,
  'a GitLab token': `${'gl'}${'pat-'}${letters(20)}`,
  'an npm token': `//registry.npmjs.org/:_authToken=${'np'}${'m_'}${letters(36)}`,
  'a key that starts with sk-': `const key = "${'s'}${'k-'}${letters(48)}";`,
  'a SendGrid key': `${'S'}${'G.'}${letters(22)}.${letters(43)}`,
  'a random text given to a secret': `const clientSecret = "${letters(32)}";`,
  'a random text given to a password': `  password: '${letters(24)}',`,
  'a random text given to an apiKey': `{ "apiKey": "${letters(40)}" }`,
  'a random text given to a token': `export const SLACK_TOKEN = \`${letters(28)}\`;`,
};

describe('what may leave the computer, by name', () => {
  it.each(['src/index.js', 'src/view.jsx', 'src/tool.mjs', 'src/old.cjs', 'src/index.ts', 'src/view.tsx', 'src/tool.mts', 'src/old.cts', 'manifest.yml', 'app/manifest.yaml', 'package.json', 'src/Paging.TS'])(
    '%s is sent',
    (path) => {
      expect(whyNotByName(path, 100)).toBeUndefined();
    },
  );

  it.each([
    'src/secret.ts', 'src/secrets.js', 'src/my-secret-store.tsx', 'src/SECRETS.mjs', 'src/credentials.ts', 'src/credential.js', 'src/aws-credentials.cjs',
    'src/service-account.js', 'src/service_account.ts', 'src/serviceAccount.ts', 'src/private-key.ts', 'src/private_key.js', 'src/privateKey.mts',
    'src/accessToken.ts', 'src/access-tokens.js', 'src/api-token.tsx', 'src/apiToken.ts', 'src/auth_token.js', 'src/authTokens.mjs', 'src/bearerToken.ts', 'src/refresh-token.ts',
    'src/sessionToken.cjs', 'src/bot_token.js', 'src/idToken.ts', 'src/id-token.ts', 'src/id_tokens.mts', 'src/userIdToken.ts',
    'secret/package.json', 'src/secret.config.ts', '.env.js', 'src/.env.local.ts', '.env.production.mjs', '.ENV.ts', 'id_rsa.js', 'src/id_ed25519.ts', 'id_ecdsa.pub.ts', 'id_dsa.cjs',
  ])('%s stays, because its name may mean a key', (path) => {
    expect(whyNotByName(path, 100)).toBe(KEY_REASON);
  });

  it.each([
    'src/.env', '.env.production', 'keys/deploy.pem', 'id_rsa', 'service-account.json', 'credentials.json', '.npmrc', 'README.md', 'src/data.json', 'src/index.py',
    'src/styles.css', 'tsconfig.json', 'package-lock.json', 'notes.txt', 'src/index.ts.bak', 'Dockerfile', 'src/secret', 'src/token.txt',
  ])('%s stays, because the engine does not read it', (path) => {
    expect(whyNotByName(path, 100)).toBeTruthy();
  });

  it.each(['node_modules/x/index.js', 'app/dist/index.js', 'build/main.js', '.next/server.js', 'src/app.min.js', 'src/vendor.bundle.js'])('%s stays, because it is not the maker\'s own code', (path) => {
    expect(whyNotByName(path, 100)).toBeTruthy();
  });

  it.each(['src/tokens.ts', 'src/token.js', 'src/design-tokens.tsx', 'src/design-tokens.ts', 'theme/tokens.mjs', 'src/gridTokens.ts', 'src/rapid-tokens.ts', 'src/valid-tokens.ts', 'src/tokenizer.ts', 'src/identity.ts', 'src/environment.ts', 'src/valid_rsa.ts'])(
    '%s is sent: the word alone is no key',
    (path) => {
      expect(whyNotByName(path, 100)).toBeUndefined();
    },
  );

  it('leaves a file over 200 KB behind', () => {
    expect(whyNotByName('src/big.ts', 200_001)).toBe('Over 200 KB');
    expect(whyNotByName('src/big.ts', 200_000)).toBeUndefined();
  });

  it('gives a plain reason for a key, and never anything from the file', () => {
    expect(KEY_REASON).toBe("May hold a key, so we didn't send it");
  });
});

describe('what may leave the computer, by what is in it', () => {
  it.each(Object.entries(SAMPLES))('a file with %s stays', (_, text) => {
    expect(whyNotByText(`export const x = 1;\n${text}\nexport const y = 2;\n`)).toBe(KEY_REASON);
  });

  it('a normal file that only uses the word token goes', () => {
    const code = [
      "import api, { route } from '@forge/api';",
      'export async function all(boardId) {',
      '  let nextPageToken;',
      '  const tokens = [];',
      '  do {',
      '    const page = await (await api.asUser().requestJira(route`/rest/api/3/search/jql?nextPageToken=${nextPageToken ?? ""}`)).json();',
      '    nextPageToken = page.nextPageToken;',
      '    tokens.push(page.issues.length);',
      '  } while (nextPageToken);',
      "  const secret = process.env.API_SECRET; // read at run time, not written here",
      '  return tokens;',
      '}',
    ].join('\n');
    expect(whyNotByText(code)).toBeUndefined();
    expect(whyNotByName('src/paging.ts', code.length)).toBeUndefined();
  });

  it('a tokens file with colours goes, and one with a real-looking key stays', () => {
    const colours = "export const tokens = { ink: '#111111', page: '#ffffff', space: [4, 8, 12, 16], radius: 0 };\n";
    expect(whyNotByName('src/tokens.ts', colours.length)).toBeUndefined();
    expect(whyNotByText(colours)).toBeUndefined();
    expect(whyNotByText(`${colours}export const api = '${SAMPLES['an Atlassian API token']}';\n`)).toBe(KEY_REASON);
  });

  it('does not take a short look-alike for a key', () => {
    expect(whyNotByText("const prefix = 'sk_live_';\nconst kind = 'ghp_';\nconst header = 'eyJ';\n")).toBeUndefined();
    expect(whyNotByText("const task = 'task-12345678901234567890abcdefgh';\nconst kind = 'sk-';\nconst lib = 'npm_';\n")).toBeUndefined();
  });

  it('does not take plain words given to a secret-like name for a key', () => {
    const plain = [
      "const tokenHeader = 'x-atlassian-token-header-name';",
      "const password = 'correct horse battery staple';",
      "const passwordHint = 'the-name-of-your-first-teacher';",
      'const apiKey = process.env.API_KEY;',
      "const secretName = 'my-app/production/database-url';",
      'const nextPageToken = page.nextPageToken;',
    ].join('\n');
    expect(whyNotByText(plain)).toBeUndefined();
  });
});

describe('the files that we count as skipped', () => {
  it('leaves out files that are not code, and keeps every file that held code we did not read', () => {
    const files = [
      { path: 'README.md', why: NOT_CODE },
      { path: 'LICENSE', why: NOT_CODE },
      { path: 'src/credentials.ts', why: KEY_REASON },
      { path: 'src/big.js', why: 'Over 200 KB' },
    ];
    expect(missed(files)).toBe(2);
    expect(missed(files.slice(0, 2))).toBe(0);
    expect(counted(6, missed(files.slice(0, 2)), 0)).toBe('6 files read.');
    expect(counted(6, missed(files), 0)).toBe('6 files read, 2 skipped.');
  });

  it('does not count package.json or the manifest, which we open for facts but never as code', () => {
    const files = [
      { path: 'package.json', why: 'X12: We read JavaScript and TypeScript only.' },
      { path: 'manifest.yml', why: 'X12: We read JavaScript and TypeScript only.' },
      { path: 'src/odd.js', why: 'X12: We read JavaScript and TypeScript only.' },
    ];
    expect(missed(files)).toBe(1);
  });
});
