/** What every unfinished part answers, so nobody can take its silence for a result. */
export interface NotBuilt {
  built: false;
  say: string;
}

export function notBuilt(part: string): NotBuilt {
  return { built: false, say: `${part} is not built yet. Nothing was done.` };
}
