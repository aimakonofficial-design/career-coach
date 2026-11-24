import { describe, expect, it } from "vitest";
import en from "../messages/en.json";
import ru from "../messages/ru.json";
import uz from "../messages/uz.json";
import { PROBE_SOURCE } from "../src/runner/probe-source";
import { PROBE_ATTEMPTS, PYODIDE_BASE } from "../src/runner/protocol";

// Each line of the check page's probe list says what the attempt is: these tie the labels in
// en, ru and uz to the probe's fixed list (src/runner/probe-source.ts), so a label cannot say
// "this site" or name a path for an attempt that goes elsewhere (qa on #93: WebSocket and
// EventSource were labelled as this site's while they open 127.0.0.1).

/** Each entry's address as written in the list, with BASE put in. */
const addresses = new Map(
  [...PROBE_SOURCE.matchAll(/^ {2}\["(\w+)", "\w+", ((?:BASE \+ )?"[^"]*"), /gm)].map((match) => [
    match[1] ?? "",
    (match[2] ?? "").replace(/^BASE \+ "/, PYODIDE_BASE).replace(/^"|"$/g, ""),
  ]),
);
const elsewhere = (address: string) => /^(https?|wss?):\/\/127\.0\.0\.1:/.test(address);

/** Words that say "another origin" and "this site", per language. */
const markers = {
  en: { other: /another origin/, here: /this site/ },
  ru: { other: /друго(го|му) источник/, here: /это(го|му) сайт/ },
  uz: { other: /[Bb]oshqa manba/, here: /[Ss]hu sayt/ },
} as const;
const labels = {
  en: en.devRunner.probe.attempts,
  ru: ru.devRunner.probe.attempts,
  uz: uz.devRunner.probe.attempts,
} as const;

describe("the probe's labels say what each attempt is", () => {
  it("every attempt has an address in the list and a label in each language", () => {
    expect([...addresses.keys()]).toEqual([...PROBE_ATTEMPTS]);
    for (const language of ["en", "ru", "uz"] as const) {
      expect(Object.keys(labels[language]), language).toEqual([...PROBE_ATTEMPTS]);
    }
  });

  it.each(["en", "ru", "uz"] as const)(
    "%s: another origin only for 127.0.0.1, this site only for this site, and a path only if the address has it",
    (language) => {
      const { other, here } = markers[language];
      for (const attempt of PROBE_ATTEMPTS) {
        const label = labels[language][attempt];
        const address = addresses.get(attempt) ?? "";
        const name = `${language} ${attempt}: "${label}" for ${address}`;
        expect(other.test(label), name).toBe(elsewhere(address));
        if (here.test(label)) expect(elsewhere(address), name).toBe(false);
        for (const path of label.match(/\/[\w./-]*/g) ?? []) {
          expect(elsewhere(address), name).toBe(false);
          // As a reader would read it: an encoded slash is a slash.
          expect(decodeURIComponent(address), name).toContain(path);
        }
      }
    },
  );

  it("notices the labels qa found (a same-site label on a 127.0.0.1 attempt)", () => {
    const wrong = { ...labels.en, webSocket: "WebSocket to this site" };
    const address = addresses.get("webSocket") ?? "";
    expect(elsewhere(address)).toBe(true);
    expect(markers.en.other.test(wrong.webSocket)).toBe(false);
    const path = "EventSource from /api/health".match(/\/[\w./-]*/g) ?? [];
    expect(path).toEqual(["/api/health"]);
    expect(elsewhere(addresses.get("eventSource") ?? "")).toBe(true);
  });
});
