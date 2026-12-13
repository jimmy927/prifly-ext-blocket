/**
 * The four searches and their arguments: Torget (everything that is not a
 * vehicle), cars, boats and motorcycles. Each turns the tool's arguments into
 * the query string of Blocket's own search endpoint (the one its web pages
 * call, as blocket_api 0.5.4 uses it). Parameter names follow the `filters`
 * list in Blocket's live answers of 2026-12-13 where they differ from the
 * library (`mileage_from`, not blocket_api's `milage_from`; `price_from`,
 * `price_to` and `dealer_segment` on Torget, which the library lacks). A
 * search asks for exactly one page; nothing here pages on by itself.
 */

import { z } from "zod";
import { BOAT, CAR, CATEGORIES, LOCATIONS, lookup, lookupAll, MC, type Table } from "./codes";

export type Vertical = "general" | "car" | "boat" | "mc";

export const SEARCH_PATH: Record<Vertical, string> = {
  general: "/recommerce/forsale/search/api/search/SEARCH_ID_BAP_COMMON",
  car: "/mobility/search/api/search/SEARCH_ID_CAR_USED",
  boat: "/mobility/search/api/search/SEARCH_ID_BOAT_USED",
  mc: "/mobility/search/api/search/SEARCH_ID_MC_USED",
};

const BASE_SORTS = {
  relevance: "RELEVANCE",
  newest: "PUBLISHED_DESC",
  oldest: "PUBLISHED_ASC",
  price_asc: "PRICE_ASC",
  price_desc: "PRICE_DESC",
};
const YEAR_SORTS = { year_desc: "YEAR_DESC", year_asc: "YEAR_ASC" };

export const SORTS = {
  general: BASE_SORTS,
  car: { ...BASE_SORTS, ...YEAR_SORTS, mileage_asc: "MILEAGE_ASC", mileage_desc: "MILEAGE_DESC" },
  boat: { ...BASE_SORTS, ...YEAR_SORTS, length_desc: "LENGTH_DESC", length_asc: "LENGTH_ASC" },
  // Blocket's own spelling for motorcycles, as blocket_api has it.
  mc: { ...BASE_SORTS, ...YEAR_SORTS, mileage_asc: "MILAGE_ASC", mileage_desc: "MILAGE_DESC" },
} satisfies Record<Vertical, Record<string, string>>;

/** `dealer_segment` codes differ per search (read from each search's filters). */
const SELLER: Record<Vertical, Record<"private" | "company", string>> = {
  general: { private: "1", company: "3" },
  car: { private: "3", company: "2" },
  boat: { private: "1", company: "0" },
  mc: { private: "1", company: "0" },
};

const Amount = z.coerce.number().int().nonnegative();
const OneOrMore = z.union([
  z.string().trim().min(1),
  z.array(z.string().trim().min(1)).min(1).max(25),
]);

function sortArg<V extends Vertical>(vertical: V) {
  const names = Object.keys(SORTS[vertical]) as [string, ...string[]];
  return z
    .enum(names)
    .default("relevance")
    .describe(
      `Order of results; relevance (default), newest, oldest, price_asc, price_desc${
        vertical === "general" ? "" : ", or the vehicle orders in the list"
      }.`,
    );
}

const common = {
  query: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .optional()
    .describe("Free text, as typed in Blocket's search box."),
  location: OneOrMore.optional().describe(
    `County (län), one or a list: ${Object.keys(LOCATIONS).join(", ")}. Leave out for all of Sweden.`,
  ),
  priceMin: Amount.optional().describe("Lowest price in kr."),
  priceMax: Amount.optional().describe("Highest price in kr."),
  sellerType: z
    .enum(["private", "company"])
    .optional()
    .describe("Only private sellers, or only companies."),
  page: z.coerce
    .number()
    .int()
    .min(1)
    .max(10)
    .default(1)
    .describe(
      "Which result page (default 1). Ask for a later page only when the reader asks for more; never page through in a loop.",
    ),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(50)
    .default(20)
    .describe("Show at most this many of the page's ads (default 20)."),
};

const yearRange = {
  yearMin: Amount.optional().describe("Earliest model year."),
  yearMax: Amount.optional().describe("Latest model year."),
};
const mileageRange = {
  mileageMin: Amount.optional().describe("Lowest mileage in Swedish mil (10 km)."),
  mileageMax: Amount.optional().describe("Highest mileage in Swedish mil (10 km)."),
};

export const GeneralArgs = z.object({
  ...common,
  category: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(`Top category: ${Object.keys(CATEGORIES).join(", ")}.`),
  subCategory: z
    .string()
    .regex(/^1\.\d+\.\d+$/, "a code like 1.69.3963")
    .optional()
    .describe(
      "A sub-category code as in a Blocket search link's sub_category= (e.g. 1.69.3963); instead of category.",
    ),
  sort: sortArg("general"),
});

export const CarArgs = z.object({
  ...common,
  make: OneOrMore.optional().describe("Make(s), e.g. Volvo, Volkswagen, Tesla."),
  ...yearRange,
  ...mileageRange,
  fuel: OneOrMore.optional().describe(`Fuel(s): ${Object.keys(CAR.fuels).join(", ")}.`),
  transmission: OneOrMore.optional().describe(
    `Gearbox: ${Object.keys(CAR.transmissions).join(", ")}.`,
  ),
  bodyType: OneOrMore.optional().describe(
    `Body type(s): ${Object.keys(CAR.bodyTypes).join(", ")}.`,
  ),
  horsepowerMin: Amount.optional().describe("Lowest engine power in hp."),
  horsepowerMax: Amount.optional().describe("Highest engine power in hp."),
  sort: sortArg("car"),
});

export const BoatArgs = z.object({
  ...common,
  boatType: OneOrMore.optional().describe(`Boat type(s): ${Object.keys(BOAT.classes).join(", ")}.`),
  lengthMin: Amount.optional().describe("Shortest length in feet."),
  lengthMax: Amount.optional().describe("Longest length in feet."),
  sort: sortArg("boat"),
});

export const McArgs = z.object({
  ...common,
  make: OneOrMore.optional().describe("Make(s), e.g. Yamaha, Honda, Harley-Davidson."),
  mcType: OneOrMore.optional().describe(`Type(s): ${Object.keys(MC.types).join(", ")}.`),
  ...yearRange,
  ...mileageRange,
  engineVolumeMin: Amount.optional().describe("Smallest engine in cc."),
  engineVolumeMax: Amount.optional().describe("Largest engine in cc."),
  sort: sortArg("mc"),
});

type Common = z.infer<z.ZodObject<typeof common>> & { sort: string };

export type SearchRequest = {
  vertical: Vertical;
  /** Path and query string on www.blocket.se. */
  path: string;
  /** What was asked, in words, for the answer's first line. */
  asked: string[];
  sort: string;
  /** The order as Blocket names it (PRICE_ASC). */
  sortCode: string;
  limit: number;
};

class Params {
  readonly list: [string, string][] = [];
  readonly asked: string[] = [];

  add(name: string, values: string[], said?: string): void {
    for (const value of values) this.list.push([name, value]);
    if (values.length > 0 && said !== undefined) this.asked.push(said);
  }

  range(name: string, min: number | undefined, max: number | undefined, unit: string): void {
    if (min !== undefined) this.list.push([`${name}_from`, String(min)]);
    if (max !== undefined) this.list.push([`${name}_to`, String(max)]);
    if (min === undefined && max === undefined) return;
    this.asked.push(`${min ?? ""}–${max ?? ""} ${unit}`.trim());
  }

  pick(name: string, table: Table, given: string | string[] | undefined, what: string): void {
    const codes = lookupAll(table, given, what);
    this.add(name, codes, given === undefined ? undefined : [given].flat().join(" or "));
  }
}

function sortCode(vertical: Vertical, sort: string): string {
  const table: Record<string, string> = SORTS[vertical];
  return table[sort] ?? "RELEVANCE";
}

function commonParams(vertical: Vertical, a: Common): Params {
  const p = new Params();
  if (a.query !== undefined) p.add("q", [a.query], `"${a.query}"`);
  p.add("page", [String(a.page)]);
  p.add("sort", [sortCode(vertical, a.sort)]);
  p.pick("location", LOCATIONS, a.location, "county");
  p.range("price", a.priceMin, a.priceMax, "kr");
  if (a.sellerType !== undefined) {
    p.add("dealer_segment", [SELLER[vertical][a.sellerType]], `${a.sellerType} sellers`);
  }
  return p;
}

function request(vertical: Vertical, p: Params, a: Common): SearchRequest {
  const query = new URLSearchParams(p.list).toString();
  return {
    vertical,
    path: `${SEARCH_PATH[vertical]}?${query}`,
    asked: p.asked,
    sort: a.sort,
    sortCode: sortCode(vertical, a.sort),
    limit: a.limit,
  };
}

export function generalRequest(a: z.infer<typeof GeneralArgs>): SearchRequest {
  if (a.query === undefined && a.category === undefined && a.subCategory === undefined) {
    throw new Error(
      "Give a query, a category or a subCategory: a search of all of Blocket is not allowed.",
    );
  }
  if (a.category !== undefined && a.subCategory !== undefined) {
    throw new Error("Give category or subCategory, not both.");
  }
  const p = commonParams("general", a);
  if (a.category !== undefined)
    p.add("category", [lookup(CATEGORIES, a.category, "category")], a.category);
  if (a.subCategory !== undefined)
    p.add("sub_category", [a.subCategory], `sub-category ${a.subCategory}`);
  return request("general", p, a);
}

export function carRequest(a: z.infer<typeof CarArgs>): SearchRequest {
  const p = commonParams("car", a);
  p.pick("make", CAR.makes, a.make, "car make");
  p.range("year", a.yearMin, a.yearMax, "model year");
  p.range("mileage", a.mileageMin, a.mileageMax, "mil");
  p.pick("fuel", CAR.fuels, a.fuel, "fuel");
  p.pick("transmission", CAR.transmissions, a.transmission, "gearbox");
  p.pick("body_type", CAR.bodyTypes, a.bodyType, "body type");
  p.range("engine_effect", a.horsepowerMin, a.horsepowerMax, "hp");
  return request("car", p, a);
}

export function boatRequest(a: z.infer<typeof BoatArgs>): SearchRequest {
  const p = commonParams("boat", a);
  p.pick("class", BOAT.classes, a.boatType, "boat type");
  p.range("length_feet", a.lengthMin, a.lengthMax, "ft");
  return request("boat", p, a);
}

export function mcRequest(a: z.infer<typeof McArgs>): SearchRequest {
  const p = commonParams("mc", a);
  p.pick("make", MC.makes, a.make, "motorcycle make");
  p.pick("type", MC.types, a.mcType, "motorcycle type");
  p.range("year", a.yearMin, a.yearMax, "model year");
  p.range("mileage", a.mileageMin, a.mileageMax, "mil");
  p.range("engine_volume", a.engineVolumeMin, a.engineVolumeMax, "cc");
  return request("mc", p, a);
}
