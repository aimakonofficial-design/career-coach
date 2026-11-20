/**
 * Second layer after the validator (which rejects anything outside the
 * allowlist): the build passes every piece of content HTML through the
 * `sanitize-html` library with the same allowlist (plan section 8.3). The
 * library has its own parser (htmlparser2), independent of the validator's
 * tokenizer, and writes the HTML out again itself: tags are balanced, text and
 * attribute values are escaped, and only allowlisted tags and attributes can
 * appear. A tag that is not allowed is removed and its text kept, except
 * `script`, `style`, `textarea`, `option` and `xmp`, whose content is removed too.
 *
 * On top of the allowlist: a link keeps its `href` only when it is an absolute
 * http(s) address or an in-page `#id`; every external link opens in a new tab
 * without access to the opener, whatever the source said; an `id` must have
 * the shape the validator requires.
 */
import sanitize from "sanitize-html";
import { idPattern, type HtmlProfile } from "./html-rules";

/** HTML produced by `sanitizeHtml`. The only type the rendering component accepts. */
export type SanitizedHtml = string & { readonly __sanitized: unique symbol };

/** Without C0 controls and space at either end: what a browser strips from a URL, and nothing more. */
function trimUrl(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && text.charCodeAt(start) <= 0x20) start += 1;
  while (end > start && text.charCodeAt(end - 1) <= 0x20) end -= 1;
  return text.slice(start, end);
}

function safeHref(raw: string | undefined): { href: string; external: boolean } | null {
  const href = trimUrl(raw ?? "");
  if (href.startsWith("#")) {
    return idPattern.test(href.slice(1)) ? { href, external: false } : null;
  }
  if (!/^https?:\/\//i.test(href)) return null;
  try {
    const url = new URL(href);
    const web = url.protocol === "http:" || url.protocol === "https:";
    return web && url.hostname !== "" ? { href, external: true } : null;
  } catch {
    return null;
  }
}

const options = new Map<HtmlProfile, sanitize.IOptions>();

function optionsFor(profile: HtmlProfile): sanitize.IOptions {
  const known = options.get(profile);
  if (known) return known;
  const tags = Object.keys(profile.tags);
  const classes: Record<string, string[]> = {};
  for (const [key, values] of Object.entries(profile.values)) {
    const [tag, attribute] = key.split(".");
    if (tag && attribute === "class") classes[tag] = [...values];
  }
  const withId = tags.filter((tag) => profile.tags[tag]!.includes("id"));
  const built: sanitize.IOptions = {
    allowedTags: tags,
    // `class` is governed by allowedClasses; listing it here would allow every class.
    allowedAttributes: Object.fromEntries(
      tags.map((tag) => [tag, profile.tags[tag]!.filter((name) => name !== "class")]),
    ),
    allowedClasses: classes,
    allowedSchemes: ["http", "https"],
    allowedSchemesAppliedToAttributes: ["href"],
    allowProtocolRelative: false,
    disallowedTagsMode: "discard",
    transformTags: {
      a: (tagName, attribs): sanitize.Tag => {
        const link = safeHref(attribs.href);
        if (!link) return { tagName, attribs: {} };
        const opens: sanitize.Attributes = link.external
          ? { target: "_blank", rel: "noopener noreferrer" }
          : {};
        return { tagName, attribs: { href: link.href, ...opens } };
      },
      ...Object.fromEntries(
        withId.map((tag) => [
          tag,
          (tagName: string, attribs: sanitize.Attributes): sanitize.Tag => {
            const { id, ...rest } = attribs;
            return { tagName, attribs: id !== undefined && idPattern.test(id) ? attribs : rest };
          },
        ]),
      ),
    },
  };
  options.set(profile, built);
  return built;
}

export function sanitizeHtml(html: string, profile: HtmlProfile): SanitizedHtml {
  return sanitize(html, optionsFor(profile)) as SanitizedHtml;
}
