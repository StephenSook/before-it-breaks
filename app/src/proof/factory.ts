import { FACTORY_VERSION, type EntryPoint } from '@bib/contracts';
import { Plain } from '../plain.ts';

/** Both scans and proofs keep the finder's decision, sometimes across builds. */
export function requireCurrentFactory(entry: EntryPoint) {
  if (entry.factory && entry.factoryVersion !== FACTORY_VERSION) {
    throw new Plain('The rules for checking this factory have changed. Scan the app again.');
  }
}
