import { LIMITS, type Limits } from '@bib/contracts';

/** A caller can make a limit tighter, never looser. */
export function tighten(wanted: Partial<Limits> = {}): Limits {
  const limits = { ...LIMITS };
  for (const name of Object.keys(LIMITS) as (keyof Limits)[]) {
    const value = wanted[name];
    if (value === undefined) continue;
    if (!Number.isFinite(value) || value <= 0) throw new RangeError(`The limit ${name} must be a number above 0.`);
    limits[name] = Math.min(value, LIMITS[name]);
  }
  return limits;
}
