import "server-only";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type {
  CompiledCourse,
  CompiledScreen,
  CompiledScreens,
  CompiledTrack,
  ContentManifest,
} from "@/content/compiled";
import type { ContentLocale } from "@/content/types";

/**
 * The only module that reads compiled content (`.content/`, written by
 * `pnpm content:build`). It runs on the server only: nothing under `public/`
 * holds content, so solutions, quiz answers and internal tracks cannot be
 * fetched by a browser.
 *
 * Ids come from URLs. They are never joined into a path until they have been
 * found in the manifest, so a crafted id cannot reach outside `.content/`.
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
  getTrack(id: string): CompiledTrack | null;
};

export function createContentStore(dir: string): ContentStore {
  const cache = new Map<string, unknown>();
  const read = <T>(file: string): T | null => {
    if (cache.has(file)) return cache.get(file) as T | null;
    const target = path.join(dir, file);
    const value = existsSync(target) ? (JSON.parse(readFileSync(target, "utf8")) as T) : null;
    cache.set(file, value);
    return value;
  };
  const manifest = (): ContentManifest => {
    const found = read<ContentManifest>("manifest.json");
    if (!found) {
      throw new Error(`No compiled content in ${dir}. Run "pnpm content:build" first.`);
    }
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
    listCourses: (locale) =>
      manifest().courses.flatMap((id) => {
        const course = getCourse(locale, id);
        return course ? [course] : [];
      }),
    getScreen(locale, id, n) {
      const number = typeof n === "number" ? n : /^[1-9][0-9]{0,3}$/.test(n) ? Number(n) : NaN;
      const compiled = getScreens(locale, id);
      const screen = Number.isInteger(number) ? compiled?.screens[number - 1] : undefined;
      if (!compiled || !screen) return null;
      return { screen, total: compiled.screens.length, sourceLocale: compiled.sourceLocale };
    },
    getTrack: (id) =>
      manifest().tracks.includes(id) ? read<CompiledTrack>(`tracks/${id}.json`) : null,
  };
}

let store: ContentStore | undefined;

/** The store for this deployment's compiled content. */
export function content(): ContentStore {
  store ??= createContentStore(path.join(process.cwd(), ".content"));
  return store;
}
