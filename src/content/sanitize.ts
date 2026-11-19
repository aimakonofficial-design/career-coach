/**
 * Second layer after the validator (which rejects anything outside the
 * allowlist): builds the HTML that pages render, from tokens, so that only
 * allowlisted tags and attributes can ever appear in it. Text and attribute
 * values are always escaped; a tag or attribute that is not allowed is left
 * out; every external link opens in a new tab without access to the opener.
 */
import type { HtmlProfile } from "./html-rules";
import { scanHtml } from "./html-scan";
import { decodeEntities } from "./words";

/** HTML produced by `sanitizeHtml`. The only type the rendering component accepts. */
export type SanitizedHtml = string & { readonly __sanitized: unique symbol };

const escapeText = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttribute = (text: string) => escapeText(text).replace(/"/g, "&quot;");
/** Entities are decoded and escaped again, so the output never depends on how the source spelled them. */
const reencode = (text: string) => escapeText(decodeEntities(text));

const isSafeHref = (href: string) => /^https?:\/\//i.test(href) || /^#[\w-]+$/.test(href);
const tokenLists = new Set(["class", "rel"]);

export function sanitizeHtml(html: string, profile: HtmlProfile): SanitizedHtml {
  let out = "";
  for (const token of scanHtml(html)) {
    if (token.type === "text") {
      out += reencode(token.text);
    } else if (token.type === "stray") {
      out += "&lt;";
    } else if (token.type === "tag") {
      const allowed = Object.hasOwn(profile.tags, token.name)
        ? profile.tags[token.name]
        : undefined;
      if (!allowed) continue;
      if (token.closing) {
        out += `</${token.name}>`;
        continue;
      }
      const attributes: [string, string][] = [];
      let external = false;
      for (const [name, raw] of token.attributes) {
        if (!allowed.includes(name) || name === "target" || name === "rel") continue;
        const value = decodeEntities(raw).trim();
        if (name === "href") {
          if (!isSafeHref(value)) continue;
          external = !value.startsWith("#");
        }
        const values = profile.values[`${token.name}.${name}`];
        const parts = tokenLists.has(name) ? value.split(/\s+/) : [value];
        if (values && parts.some((part) => !values.includes(part))) continue;
        attributes.push([name, value]);
      }
      if (token.name === "a" && external) {
        attributes.push(["target", "_blank"], ["rel", "noopener noreferrer"]);
      }
      const rendered = attributes.map(([name, value]) => ` ${name}="${escapeAttribute(value)}"`);
      out += `<${token.name}${rendered.join("")}>`;
    }
    // Comments are dropped.
  }
  return out as SanitizedHtml;
}
