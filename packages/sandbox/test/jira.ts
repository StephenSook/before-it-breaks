import ts from 'typescript';
import type { CallRole, SourceFile } from '@bib/contracts';
import { describeNothing, type Describe } from '../src/index.ts';

// Small helpers for tests that run real app code on the pretend Jira.

/** Our engine takes the types out before the box sees a file. Until it is here, the TypeScript compiler does it. */
export function withoutTypes(files: SourceFile[]): SourceFile[] {
  const compilerOptions = { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: false };
  return files
    .filter(({ path }) => /\.(ts|tsx|js|jsx)$/.test(path))
    .map(({ path, text }) => ({ path, text: ts.transpileModule(text, { fileName: path, compilerOptions }).outputText }));
}

function roleOf(path: string): CallRole {
  const place = path.split('?')[0] ?? '';
  if (place.endsWith('/approximate-count')) return 'count-call';
  if (place.startsWith('/rest/software/1.0/') || place === '/rest/api/3/search/jql' || place === '/rest/api/3/workflows/search') return 'new-call';
  if (/^\/rest\/agile\/1\.0\/.*\/(issue|backlog)$/.test(place) || place === '/rest/api/3/search' || place === '/rest/api/3/workflow/search') return 'old-call';
  return 'other';
}

export const describeRoles = (): Describe => (request, answer) => ({ ...describeNothing(request, answer), role: roleOf(request.path) });
