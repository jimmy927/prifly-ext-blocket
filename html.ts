/**
 * Just enough HTML handling to read a Blocket ad page without a DOM: decode
 * entities, turn a fragment into plain text, find a tag's matching close.
 * Blocket's markup is machine-made and regular; when it changes, the parse in
 * `ad.ts` finds nothing and the tool says the page changed shape.
 */

const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name.startsWith("#x") || name.startsWith("#X")) {
      return String.fromCodePoint(Number.parseInt(name.slice(2), 16));
    }
    if (name.startsWith("#")) return String.fromCodePoint(Number.parseInt(name.slice(1), 10));
    return NAMED[name.toLowerCase()] ?? whole;
  });
}

/** A fragment as plain text: line breaks kept, tags dropped, entities decoded. */
export function htmlToText(fragment: string): string {
  const text = fragment
    .replace(/<(script|style|template)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<\/(p|div|li|ul|ol|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  return decodeEntities(text)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Text on one line: every run of whitespace one space. */
export function oneLine(fragment: string): string {
  return htmlToText(fragment).replace(/\s+/g, " ").trim();
}

/**
 * The inner HTML of the element whose opening tag starts at `open`, found by
 * counting nested tags of the same name. Null when the tag never closes.
 */
export function innerHtml(html: string, open: number): string | null {
  const head = /^<([a-z][a-z0-9-]*)\b[^>]*>/i.exec(html.slice(open));
  if (head === null) return null;
  const name = (head[1] ?? "").toLowerCase();
  const tags = new RegExp(`<(/?)${name}\\b[^>]*>`, "gi");
  tags.lastIndex = open + head[0].length;
  let depth = 1;
  for (let m = tags.exec(html); m !== null; m = tags.exec(html)) {
    depth += m[1] === "/" ? -1 : 1;
    if (depth === 0) return html.slice(open + head[0].length, m.index);
  }
  return null;
}

/** The bodies of `<script type="application/ld+json">` blocks that parse as JSON. */
export function jsonLdBlocks(html: string): unknown[] {
  const found: unknown[] = [];
  const blocks = /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi;
  for (let m = blocks.exec(html); m !== null; m = blocks.exec(html)) {
    try {
      found.push(JSON.parse(m[1] ?? ""));
    } catch {
      // A block that is not JSON is skipped; the parse falls back to the markup.
    }
  }
  return found;
}
