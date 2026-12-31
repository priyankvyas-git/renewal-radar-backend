/** India is always 5 hours 30 minutes ahead of UTC, with no daylight saving. */
const OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** The calendar date, such as "2027-03-31", and the time, such as "09:30", in India at the given moment. */
export function indiaTime(now: Date): { date: string; time: string } {
  const local = new Date(now.getTime() + OFFSET_MS).toISOString();
  return { date: local.slice(0, 10), time: local.slice(11, 16) };
}
