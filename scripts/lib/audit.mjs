// Decides which npm advisories are already known. An allowed package covers an
// advisory only when every way to the weak package goes through it.

/** Finds which installed copy of `name` the package at `from` would load. */
function resolve(packages, from, name) {
  for (let base = from; ; ) {
    const place = `${base ? `${base}/` : ''}node_modules/${name}`;
    const found = packages[place];
    if (found) return found.link ? found.resolved : place;
    if (!base) return undefined;
    const inner = base.lastIndexOf('/node_modules/');
    base = inner > 0 ? base.slice(0, inner) : '';
  }
}

const nameOf = (place) => place.slice(place.lastIndexOf('node_modules/') + 'node_modules/'.length);

/** Every installed copy that can be reached without passing an allowed package. */
function reachable(packages, allowed) {
  const own = Object.keys(packages).filter((place) => !place.includes('node_modules/'));
  const seen = new Set(own);
  const queue = [...own];
  while (queue.length) {
    const place = queue.pop();
    const entry = packages[place];
    const needs = { ...entry.dependencies, ...entry.optionalDependencies, ...entry.peerDependencies, ...(own.includes(place) ? entry.devDependencies : {}) };
    for (const name of Object.keys(needs)) {
      const next = resolve(packages, place, name);
      if (next === undefined || seen.has(next) || allowed.has(nameOf(next))) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return seen;
}

/**
 * Packages with an advisory of their own that the allow list does not cover.
 * The report also names every package above a weak one. Those follow from it,
 * and npm's list of them changes from hour to hour, so they are left out. An
 * advisory about an allowed package itself is always new.
 */
export function unallowed(report, lock, allow) {
  const open = reachable(lock.packages, new Set(allow));
  return Object.values(report.vulnerabilities)
    .filter((found) => found.via.some((cause) => typeof cause === 'object'))
    // A copy the lock file does not know can't be traced, so it is not covered.
    .filter((found) => allow.includes(found.name) || found.nodes.length === 0 || found.nodes.some((place) => open.has(place) || !lock.packages[place]))
    .map((found) => found.name)
    .sort();
}
