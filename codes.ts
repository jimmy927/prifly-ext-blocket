/**
 * Blocket's filter codes, by the names its own filters show. `codes.json`
 * was taken from the `filters` lists of Blocket's search answers on
 * 2026-12-13 (counties, top categories, car makes, fuels, gearboxes, body
 * types, drive, colours, boat classes, motorcycle makes and types); the codes
 * also match the unofficial blocket_api library (0.5.4). A name is matched
 * without case or Swedish letters (vastra gotaland = Västra Götaland), and a
 * code itself is accepted too.
 */

import codes from "./codes.json";

export type Table = Record<string, string>;

export const LOCATIONS: Table = codes.locations;
export const CATEGORIES: Table = codes.categories;
export const CAR = codes.car;
export const BOAT = codes.boat;
export const MC = codes.mc;

/** Lower case, accents and å/ä/ö folded, punctuation as spaces. */
export function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** The code for `given` in `table`, or a one-line error naming what is known. */
export function lookup(table: Table, given: string, what: string): string {
  const want = fold(given);
  const trimmed = given.trim();
  for (const [name, code] of Object.entries(table)) {
    if (fold(name) === want || code === trimmed) return code;
  }
  throw new Error(`Unknown ${what} "${given}"; Blocket knows: ${Object.keys(table).join(", ")}.`);
}

/** One value or several, each looked up. */
export function lookupAll(
  table: Table,
  given: string | string[] | undefined,
  what: string,
): string[] {
  if (given === undefined) return [];
  return (Array.isArray(given) ? given : [given]).map((each) => lookup(table, each, what));
}
