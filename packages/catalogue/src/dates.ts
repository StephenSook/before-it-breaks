const months = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');

/** Accept full calendar days only. Date.parse silently moves 30 February into March. */
export function calendarDay(text: string): string | null {
  const iso = /^\d{4}-\d\d-\d\d$/.test(text);
  const parts = /^(\d{1,2}) ([a-z]+) (\d{4})$/i.exec(text);
  const us = /^([a-z]+) (\d{1,2}),? (\d{4})$/i.exec(text);
  const month = months.indexOf((parts?.[2] ?? us?.[1] ?? '').slice(0, 3).toLowerCase()) + 1;
  const day = (parts?.[1] ?? us?.[2] ?? '').padStart(2, '0');
  const value = iso ? text : [parts?.[3] ?? us?.[3], String(month).padStart(2, '0'), day].join('-');
  const ms = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value ? value : null;
}

export function headerDates(headers: Record<string, string>) {
  const fields = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const httpDay = (s = '') => calendarDay(s.match(/\b\d{1,2} [a-z]{3} \d{4}\b/i)?.[0] ?? s);
  const warning = fields.warning?.match(/\b(?:removed|sunset|retired) on (.*)/i)?.[1];
  const start = fields.deprecation ?? '';
  return {
    sunset: httpDay(fields.sunset) ?? httpDay(warning),
    deprecation: /^@\d{1,10}$/.test(start)
      ? new Date(Number(start.slice(1)) * 1000).toISOString().slice(0, 10)
      : httpDay(start),
  };
}
