# 0009: The build-time HTML sanitiser is the `sanitize-html` library

Date: 2026-11-20. Status: accepted.

## Context

Course HTML (lesson reference pages and the short HTML fields of lesson screens) is written by
writer and translator agents and is treated as untrusted. Plan section 8.3 gives it two layers:
the validator rejects anything outside the allowlist (rules H1 and H2, built on the project's own
tokenizer in `src/content/html-scan.ts`), and the build then runs the `sanitize-html` library with
the same allowlist before anything is rendered.

The first version of the second layer (PR #19 as opened) did not follow the plan: it was written
by hand on the same tokenizer as the validator, and the change was not recorded. Review found two
defects in it. Its output was not balanced, so an unclosed `<a>` or a stray `</div>` in content
could wrap or leave the page around it. And it decoded entities with the word counter's 26-name
table, so an entity the validator accepts (`&eacute;`) would have been shown as raw text. Both are
things a real HTML parser and serialiser get right.

## Decision

`src/content/sanitize.ts` is a thin wrapper around `sanitize-html` (2.18.2, a dev dependency:
sanitising happens at build time, nothing is added to the app's runtime), as the plan says.

- The allowlist comes from the same `HtmlProfile` objects the validator uses, so the two layers
  cannot drift apart: tags, attributes per tag, and the allowed classes.
- The library parses with htmlparser2, which is independent of the validator's tokenizer. A
  disagreement between the two parsers can no longer let something through both layers.
- On top of the library: `href` survives only as an absolute http(s) address that `URL` can
  parse, or `#` followed by an id of the validator's shape; every external link gets
  `target="_blank" rel="noopener noreferrer"` and the source's `target`/`rel` are never copied;
  an `id` that does not match the validator's pattern is dropped.
- The output type is the branded `SanitizedHtml`, the only type the rendering component accepts.

## Consequences

- Output is balanced and re-serialised by the library. It is not byte-for-byte the source (plan
  section 11 said "allowed markup survives byte-for-byte"; that line is amended): `rel` gains
  `noreferrer`, `>` in text becomes `&gt;`, a bare `&` becomes `&amp;`, and character references
  are written as the character. On all 124 real lesson files nothing a reader can see changes;
  a test pins that.
- A tag that is not allowed is removed and its text kept; the content of `script`, `style`,
  `textarea`, `option` and `xmp` is removed with the tag.
- One more dependency to keep patched (`sanitize-html` and its tree: htmlparser2, postcss and
  others). `pnpm audit` covers it.
- htmlparser2 is not a full HTML5 tree builder. The sanitiser's guarantee is about its own
  output (only allowlisted tags and attributes, balanced, escaped), which a browser then parses;
  it does not depend on the two parsers agreeing about the input.
- Still open on the validator side (issue #9): entity names are matched case-insensitively,
  so the validator accepts `&NBSP;`, which the sanitiser, like a browser, leaves as literal
  text; and tag names are lowercased with full Unicode folding, so `<blocKquote>` written with
  the Kelvin sign is read as `blockquote` by both layers.
- Corrected 2026-11-20 after review: the library, like the validator, splits `class` on any
  whitespace including a no-break space, so such a class list is kept, not dropped.
- The sanitiser balances tags but does not know where a browser restructures content. Three
  cases were found in review where content the sanitiser leaves unchanged makes a browser
  close the elements around it: a table part outside its place (a table nested in a non-cell
  child of a table), a list item nested in another element inside a list item, and a heading
  nested inside another heading. The validator rejects all three (rule H1: a table holds
  rows, a row holds cells, text and other tags only inside cells; `<li>` only directly inside
  `<ul>` or `<ol>`; no heading inside a heading). These were found by fuzzing in a browser,
  not derived from the HTML parsing rules, so the list may not be complete: the build and
  the pages are each checked the same way before they merge. Containment therefore
  holds only for HTML the validator accepts: the build must never sanitise or emit a file
  that has an H1 error, in any locale, and the component that renders content must put it in
  a `div` with no `p`, `a` or `li` above it.
