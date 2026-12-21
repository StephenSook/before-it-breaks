import type { ScanSource } from '@bib/contracts';

// Use fixed names only. Repository names and app names can contain instructions.
const names = { sample: 'Sample app.', repo: 'Your repository.', files: 'Your folder.', 'pull-request': 'Your pull request.' } satisfies Record<ScanSource['kind'], string>;

export function sourceName(record: object) {
  const kind = 'sourceKind' in record ? record.sourceKind : undefined;
  return typeof kind === 'string' && Object.hasOwn(names, kind) ? names[kind as keyof typeof names] : undefined;
}
