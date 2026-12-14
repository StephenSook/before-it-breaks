import quiet from '../data/quiet.json' with { type: 'json' };

export const quietNotices = quiet;

// A string literal can contain a whole query. Keep quoted field names only in field position.
function affected(jql: string) {
  const query = jql.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, (s, offset) => {
    const after = jql.slice(offset + s.length);
    return /^\s*(?:[!~=<>[]|(?:is|in|not)\b)/i.test(after) ? s.slice(1, -1) : ' ? ';
  });
  return {
    // WAS and CHANGED come after a field. After AND, OR, NOT or ORDER BY the same word is a field with that name.
    history: /\bupdatedby\s*\(|(?:[\w\]]|\?)(?<!\b(?:and|or|not|by))\s+(?:was|changed)\b/i.test(query),
    limits: /\b(?:linkedIssues|linkedWorkItems|issuesWithRemoteLinksByGlobalId|workItemsWithRemoteLinksByGlobalId)\s*\(|\b(?:(?:issue|workItem)Link(?:Type)?|worklog(?:Author|Date|Comment))\s*(?:[!~=<>[]|(?:is|in|not)\b)/i.test(query),
  };
}

/** Matches are zero-based input positions. No query text is stored or sent to the watch. */
export function quietChanges(jqlTexts: readonly string[]) {
  const hits = jqlTexts.map(affected);
  return quiet.map(notice => ({
    ...notice,
    matches: hits.flatMap((hit, i) => (notice.id === 'CHANGE-3652' ? hit.history : hit.limits) ? [i] : []),
  })).filter(warning => warning.matches.length);
}
