/** A day the way the app writes it, such as 30 January 2027. A receipt holds a moment, and its day is the day in UTC. */
export function longDay(time: number | string) {
  return new Date(time).toLocaleDateString('en-GB', { dateStyle: 'long', timeZone: 'UTC' });
}

/** A date in Atlassian's own words. When they name only a month, it stays a month: no day is made up. */
export function noticeDay(date: string) {
  return /^\d{4}-\d{2}$/.test(date)
    ? new Date(date + '-01T00:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    : longDay(date);
}
