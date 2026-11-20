/**
 * The HTML that content may contain (plan section 8.3). Content HTML is written
 * by writer and translator agents, so it is treated as untrusted: anything
 * outside the allowlist is reported, never silently removed.
 */
import { scanHtml } from "./html-scan";
import { decodeEntities } from "./words";

export type HtmlProfile = {
  /** tag -> the attributes it may carry */
  tags: Readonly<Record<string, readonly string[]>>;
  /** "tag.attribute" -> the only values allowed. `class` and `rel` are lists of tokens; any other attribute must equal one value exactly. */
  values: Readonly<Record<string, readonly string[]>>;
};

const link = ["href", "target", "rel"] as const;
const linkValues = { "a.target": ["_blank"], "a.rel": ["noopener", "noreferrer"] } as const;

/** Screen text: `concept`, `explain` bullets, `instructions`. */
export const screenProfile: HtmlProfile = {
  tags: { p: [], code: [], em: [], strong: [], ol: [], ul: [], li: [], a: link },
  values: linkValues,
};

/** The long reference lesson, `lesson.<locale>.html`. */
export const lessonProfile: HtmlProfile = {
  tags: {
    ...screenProfile.tags,
    pre: [],
    h3: ["id"],
    h4: ["id"],
    div: ["class"],
    blockquote: [],
    table: [],
    tr: [],
    th: ["class"],
    td: ["class"],
    sub: [],
    sup: [],
  },
  values: {
    ...linkValues,
    "div.class": ["lesson-nav"],
    "th.class": ["num"],
    "td.class": ["num"],
  },
};

const headings = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);

/** What an `id` may be: also the only shape an in-page link can point at. */
export const idPattern = /^[a-z][a-z0-9-]*$/;

const tokenLists = new Set(["class", "rel"]);

/**
 * Where a browser would restructure the content, which can close the elements around it.
 * A misplaced table part is moved out of the table, so: a table holds rows, a row holds
 * cells, and rows and cells appear nowhere else (a table inside a cell is fine). A list
 * item closes an open list item further up, so: `<li>` only directly inside a list. A
 * heading's end tag closes whichever heading is open, so: no heading inside a heading.
 */
function placementProblem(name: string, open: readonly string[]): string | null {
  const parent = open.at(-1);
  if (headings.has(name) && open.some((above) => headings.has(above))) {
    return `<${name}> may not be inside another heading`;
  }
  const cell = name === "td" || name === "th";
  if (parent === "table" && name !== "tr") return `<table> may contain only <tr>, not <${name}>`;
  if (parent === "tr" && !cell) return `<tr> may contain only <td> and <th>, not <${name}>`;
  if (name === "tr" && parent !== "table") return "<tr> must be directly inside <table>";
  if (cell && parent !== "tr") return `<${name}> must be directly inside <tr>`;
  if (name === "li" && parent !== "ul" && parent !== "ol") {
    return "<li> must be directly inside <ul> or <ol>";
  }
  return null;
}

/** H1: every problem in the fragment, as author-readable text. An empty list means allowed. */
export function checkHtml(html: string, profile: HtmlProfile): string[] {
  const problems = new Set<string>();
  const open: string[] = [];

  for (const token of scanHtml(html)) {
    if (token.type === "text" || token.type === "stray") {
      const parent = open.at(-1);
      const text = token.type === "stray" || /[^ \t\n\f\r]/.test(token.text);
      if (text && (parent === "table" || parent === "tr")) {
        problems.add(`text directly inside <${parent}> must be inside a <td> or <th>`);
      }
    } else if (token.type === "comment") {
      problems.add(
        token.closed
          ? "HTML comments are not allowed"
          : "an HTML comment is opened and never closed",
      );
    } else if (token.type === "tag") {
      const allowed = profile.tags[token.name];
      if (!allowed || !Object.hasOwn(profile.tags, token.name)) {
        // The usual cause in lessons about code: "a<b" or "<class 'int'>" written as text.
        problems.add(
          `<${token.name}> is not an allowed tag (if this "<" is meant as text, write &lt;)`,
        );
        continue;
      }
      if (token.closing) {
        if (open.at(-1) === token.name) open.pop();
        else
          problems.add(
            `</${token.name}> does not close the tag that is open (${open.at(-1) ? `<${open.at(-1)}>` : "none"})`,
          );
        continue;
      }
      const misplaced = placementProblem(token.name, open);
      if (misplaced) problems.add(misplaced);
      open.push(token.name);
      for (const [attribute, value] of token.attributes) {
        if (!allowed.includes(attribute)) {
          problems.add(`<${token.name}> may not have the attribute "${attribute}"`);
          continue;
        }
        if (attribute === "id" && !idPattern.test(value)) {
          problems.add(
            `<${token.name} id="${value}">: an id is lowercase letters, digits and hyphens, starting with a letter`,
          );
          continue;
        }
        const values = profile.values[`${token.name}.${attribute}`];
        const parts = tokenLists.has(attribute) ? value.split(/\s+/) : [value];
        if (values && parts.some((part) => !values.includes(part))) {
          problems.add(
            `<${token.name} ${attribute}="${value}">: only ${values.join(", ")} allowed`,
          );
        }
      }
    }
  }
  if (open.length > 0) problems.add(`<${open.at(-1)}> is never closed`);
  return [...problems];
}

/** How many times each tag opens, for comparing a translation with its source. */
export function tagCounts(html: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const token of scanHtml(html)) {
    if (token.type === "tag" && !token.closing)
      counts.set(token.name, (counts.get(token.name) ?? 0) + 1);
  }
  return counts;
}

/** The text of each <pre> block, entities decoded, in document order. */
export function preBlocks(html: string): string[] {
  const blocks: string[] = [];
  let current: string | null = null;
  for (const token of scanHtml(html)) {
    if (token.type === "tag" && token.name === "pre") {
      if (token.closing && current !== null) {
        blocks.push(decodeEntities(current));
        current = null;
      } else if (!token.closing) current = "";
    } else if (current !== null) {
      if (token.type === "text") current += token.text;
      else if (token.type === "stray") current += "<";
    }
  }
  return blocks;
}

/** Characters that broke the original single-file app and are still banned (content-spec, section 2). */
export function bannedCharacters(html: string): string[] {
  const found: string[] = [];
  if (html.includes("`")) found.push("a backtick");
  if (html.includes("${")) found.push("the sequence ${");
  if (html.includes("\uFFFD"))
    found.push("the replacement character U+FFFD (write &#xFFFD; if the text needs it)");
  return found;
}
