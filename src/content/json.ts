/**
 * Finds object keys that appear twice in JSON text. JSON.parse keeps the last
 * value silently, so an author's earlier value would vanish without a trace.
 * The text must already be valid JSON (call this after JSON.parse succeeded).
 * Returns the JSON pointer of each repeated key once, in document order.
 * Recursive: text nested thousands of levels deep throws RangeError, which
 * the caller reports for that file.
 */
export function findDuplicateKeys(text: string): string[] {
  const duplicates: string[] = [];
  let i = 0;

  const skipSpace = () => {
    while (i < text.length && " \t\n\r".includes(text[i]!)) i += 1;
  };
  /** Reads a string token starting at the opening quote and returns its value. */
  const readString = (): string => {
    const start = i;
    i += 1;
    while (text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
    i += 1;
    return JSON.parse(text.slice(start, i)) as string;
  };
  const escape = (key: string) => key.replace(/~/g, "~0").replace(/\//g, "~1");

  const readValue = (pointer: string): void => {
    skipSpace();
    const ch = text[i];
    if (ch === "{") {
      i += 1;
      const seen = new Set<string>();
      for (skipSpace(); text[i] !== "}"; skipSpace()) {
        if (text[i] === ",") i += 1;
        skipSpace();
        const key = readString();
        const child = `${pointer}/${escape(key)}`;
        if (seen.has(key)) duplicates.push(child);
        seen.add(key);
        skipSpace();
        i += 1; // the colon
        readValue(child);
      }
      i += 1;
    } else if (ch === "[") {
      i += 1;
      let index = 0;
      for (skipSpace(); text[i] !== "]"; skipSpace()) {
        if (text[i] === ",") i += 1;
        readValue(`${pointer}/${index}`);
        index += 1;
      }
      i += 1;
    } else if (ch === '"') {
      readString();
    } else {
      // number, true, false, null: runs to the next structural character
      while (i < text.length && !",]} \t\n\r".includes(text[i]!)) i += 1;
    }
  };

  readValue("");
  return [...new Set(duplicates)];
}
