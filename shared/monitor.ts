import { isIncident, rank, type Level, type State } from "./services";

/** What the bar remembers about one service. */
export interface Entry {
  /** What the front and back show: the latest check, or "unknown" when it failed. */
  readonly state: State;
  /** The last level a check answered with. Alerts compare against this, so a failed check never hides a change. */
  readonly last: Level | null;
  /** When `last` started, in ms. */
  readonly since: number;
}

/**
 * Folds one check into the entry. Returns the new entry and whether it is an alert: a change for the worse into a
 * degraded or outage state. The first answer a service gives is a baseline and never alerts, so an outage already
 * running when the bar starts shows without a chime. Maintenance is quiet: it never alerts.
 */
export function observe(
  prev: Entry | undefined,
  level: Level | null,
  now: number,
): { entry: Entry; alert: boolean; changed: boolean } {
  if (level === null) {
    const entry: Entry = prev
      ? { state: "unknown", last: prev.last, since: prev.since }
      : { state: "unknown", last: null, since: now };
    return { entry, alert: false, changed: false };
  }
  if (!prev || prev.last === null) {
    return { entry: { state: level, last: level, since: now }, alert: false, changed: true };
  }
  if (level === prev.last) {
    return { entry: { state: level, last: level, since: prev.since }, alert: false, changed: false };
  }
  const worse = rank(level) > rank(prev.last) && isIncident(level);
  return { entry: { state: level, last: level, since: now }, alert: worse, changed: true };
}

/** Short age for the back list: "<1m", "41m", "3h", "2d". */
export function formatAge(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}
