import "server-only";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import type {
  CompiledCourse,
  CompiledLanding,
  CompiledPractice,
  CompiledQuiz,
  CompiledScreen,
  CompiledScreens,
  CompiledTrack,
  ContentManifest,
} from "@/content/compiled";
import type { ContentLocale } from "@/content/types";
import { getEnv } from "./env";

/**
 * The only module that reads compiled content (`.content/`, written by
 * `pnpm content:build`). It runs on the server only: nothing under `public/`
 * holds content, so solutions, quiz answers and internal tracks cannot be
 * fetched by a browser.
 *
 * Ids come from URLs. They are never joined into a path until they have been
 * found in the manifest, so a crafted id cannot reach outside `.content/`.
 *
 * A build replaces `.content/` as a whole, and for an instant in between the
 * folder does not exist. A read that lands there is tried again; a file that is
 * simply not part of the content (a course without screens) is a normal miss.
 * What was read is kept until the manifest changes, so a rebuild during
 * `pnpm dev` is picked up and a running server never mixes two builds for long.
 */
export type ContentStore = {
  listCourses(locale: ContentLocale): CompiledCourse[];
  getCourse(locale: ContentLocale, id: string): CompiledCourse | null;
  getScreens(locale: ContentLocale, id: string): CompiledScreens | null;
  /** `n` is the 1-based lesson number from the URL; anything but a whole number in range gives null. */
  getScreen(
    locale: ContentLocale,
    id: string,
    n: string | number,
  ): { screen: CompiledScreen; total: number; sourceLocale: ContentLocale } | null;
  /** Server only: it holds the graders' notes and the tasks' fingerprints. */
  getPractice(locale: ContentLocale, id: string): CompiledPractice | null;
  /** Server only: it holds the answers and the questions' fingerprints. */
  getQuiz(locale: ContentLocale, id: string): CompiledQuiz | null;
  /**
   * A track by id. An `internal` track is for the team only: it is returned
   * only when the caller asks for it by passing `{ internal: true }`.
   */
  getTrack(id: string, options?: { internal?: boolean }): CompiledTrack | null;
  /**
   * The landing exercise (plan section 7.8): `<locale>/landing.json` and no other file, for a
   * locale of the manifest. Null when the content has none.
   */
  getLanding(locale: ContentLocale): CompiledLanding | null;
};

const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";

export function createContentStore(dir: string): ContentStore {
  const cache = new Map<string, unknown>();
  const manifestFile = path.join(dir, "manifest.json");
  let stamp = -1;

  /**
   * The manifest's modification time. Once this store has seen a build, a missing
   * manifest is waited for briefly: that is the instant in which a build swaps the
   * folder. A store that has never seen one fails at once.
   */
  const built = (): number => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return statSync(manifestFile).mtimeMs;
      } catch (error) {
        if (!missing(error) || stamp === -1 || attempt === 5) {
          throw new Error(`No compiled content in ${dir}. Run "pnpm content:build" first.`, {
            cause: error,
          });
        }
        pause(20);
      }
    }
  };
  const read = <T>(file: string): T | null => {
    const now = built();
    if (now !== stamp) cache.clear();
    stamp = now;
    if (cache.has(file)) return cache.get(file) as T | null;
    let value: T | null = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let text: string;
      try {
        text = readFileSync(path.join(dir, file), "utf8");
      } catch (error) {
        if (!missing(error)) throw error;
        // Not there. If a build finished meanwhile, start again with it. Otherwise look
        // once more (the folder may have been away for an instant) before taking the
        // file as not part of this build; only then is the miss remembered.
        if (built() !== now) return read<T>(file);
        continue;
      }
      try {
        value = JSON.parse(text) as T;
      } catch (error) {
        throw new Error(`Compiled content file ${file} in ${dir} is not valid JSON`, {
          cause: error,
        });
      }
      break;
    }
    cache.set(file, value);
    return value;
  };
  const manifest = (): ContentManifest => {
    const found = read<ContentManifest>("manifest.json");
    if (!found) throw new Error(`No compiled content in ${dir}. Run "pnpm content:build" first.`);
    return found;
  };
  const known = (locale: ContentLocale, id: string) =>
    manifest().locales.includes(locale) && manifest().courses.includes(id);

  const getCourse: ContentStore["getCourse"] = (locale, id) =>
    known(locale, id) ? read<CompiledCourse>(`${locale}/courses/${id}/course.json`) : null;
  const getScreens: ContentStore["getScreens"] = (locale, id) =>
    known(locale, id) ? read<CompiledScreens>(`${locale}/courses/${id}/screens.json`) : null;

  return {
    getCourse,
    getScreens,
    getPractice: (locale, id) =>
      known(locale, id) ? read<CompiledPractice>(`${locale}/courses/${id}/practice.json`) : null,
    getQuiz: (locale, id) =>
      known(locale, id) ? read<CompiledQuiz>(`${locale}/courses/${id}/quiz.json`) : null,
    listCourses: (locale) =>
      manifest().courses.flatMap((id) => {
        const course = getCourse(locale, id);
        return course ? [course] : [];
      }),
    getScreen(locale, id, n) {
      const text = typeof n === "string" && /^[1-9][0-9]{0,3}$/.test(n);
      const number = typeof n === "number" ? n : text ? Number(n) : NaN;
      const compiled = getScreens(locale, id);
      const screen = Number.isInteger(number) ? compiled?.screens[number - 1] : undefined;
      if (!compiled || !screen) return null;
      return { screen, total: compiled.screens.length, sourceLocale: compiled.sourceLocale };
    },
    getLanding: (locale) =>
      manifest().locales.includes(locale) ? read<CompiledLanding>(`${locale}/landing.json`) : null,
    getTrack(id, options) {
      const track = manifest().tracks.includes(id)
        ? read<CompiledTrack>(`tracks/${id}.json`)
        : null;
      return track && (track.visibility === "public" || options?.internal) ? track : null;
    },
  };
}

let store: ContentStore | undefined;

/**
 * The store for this deployment's compiled content: `.content/`, or the folder CONTENT_DIR
 * names, which env.ts allows only on development and test (the fixture server, plan item
 * FX1) and only as the name of a `.content-<name>` folder in the project. Chosen once, from
 * the environment, at the first read; never from a request.
 */
export function content(): ContentStore {
  if (!store) {
    const other = getEnv().CONTENT_DIR;
    // `.content` stays a literal: the build's file trace follows it, and that is how a
    // deployed server gets its content. The other folder is joined from a value the trace
    // cannot follow, and next.config.ts excludes `.content-*` from the trace as well.
    store = createContentStore(
      other ? path.join(process.cwd(), other) : path.join(process.cwd(), ".content"),
    );
  }
  return store;
}
