export interface PrTiming {
  openedAt: string;
  updatedAt: string;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function formatAge(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(ms)) throw new Error(`invalid timestamp: ${iso}`);
  if (ms < MINUTE) return 'just now';
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)}m ago`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)}h ago`;
  return `${Math.floor(ms / DAY)}d ago`;
}

export function isStale(pr: PrTiming, maxIdleDays = 14): boolean {
  return Date.now() - new Date(pr.updatedAt).getTime() > maxIdleDays * DAY;
}
