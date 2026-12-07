/**
 * A message read raw and split at one kind of tag, for a message whose only markup is that tag
 * (`<kbd>Tab</kbd> indents.`): plain and tagged text, in order. Through `t.rich` the first such
 * message on a page has the ICU parser compiled and run in one long task while it hydrates.
 */
export function tagParts(raw: string, tag: string): { text: string; tagged: boolean }[] {
  return raw
    .split(new RegExp(`<${tag}>(.*?)</${tag}>`))
    .map((text, index) => ({ text, tagged: index % 2 === 1 }));
}
