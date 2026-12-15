/**
 * Blocket's message dates have no zone suffix and are UTC; the reader reads
 * them as Stockholm time (`2026-12-15 19:36`).
 */

const STOCKHOLM = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Stockholm",
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

/** Milliseconds since the epoch for `2026-12-13T18:37:09.840268` (UTC when no zone is given), or null. */
export function parseUtc(text: string | null | undefined): number | null {
  if (text === null || text === undefined) return null;
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})?$/.exec(
    text.trim(),
  );
  if (m === null) return null;
  const millis = (m[2] ?? "").slice(0, 3).padEnd(3, "0");
  const at = Date.parse(`${m[1]}.${millis}${m[3] ?? "Z"}`);
  return Number.isNaN(at) ? null : at;
}

/** `2026-12-15 19:36` in Europe/Stockholm. */
export function stockholm(at: number): string {
  const part = new Map(STOCKHOLM.formatToParts(at).map((p) => [p.type, p.value]));
  return `${part.get("year")}-${part.get("month")}-${part.get("day")} ${part.get("hour")}:${part.get("minute")}`;
}

/** A Blocket date as the reader reads it, or "no time" when it cannot be read. */
export function when(text: string | null | undefined): string {
  const at = parseUtc(text);
  return at === null ? "no time" : stockholm(at);
}
