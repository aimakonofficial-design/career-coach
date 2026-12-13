import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";

const link =
  "inline-flex min-h-11 min-w-11 items-center justify-center px-1 underline-offset-4 hover:underline outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground aria-[current=page]:font-semibold";

/**
 * The shared top bar (plan section 7.0, item T2b): the brand mark to the path, Path, and
 * Course when the page already knows a course. Plain links, no script, no read of its own and
 * no language switch; H1 adds Continue. It takes plain data only (ruling on #160, R3).
 */
export async function TopBar({
  on,
  course,
}: {
  on: "path" | "course" | "project";
  course: string | null;
}) {
  const t = await getTranslations();
  const name = t("app.name");
  return (
    <header className="border-border flex min-h-14 flex-wrap items-center gap-x-3 border-b px-4">
      <Link
        href="/path"
        aria-label={t("nav.brand", { name })}
        className={`${link} gap-2 font-semibold`}
      >
        <span aria-hidden="true" className="bg-foreground size-3.5 rounded-[3px]" />
        <span className="hidden min-[720px]:inline">{name}</span>
      </Link>
      <nav aria-label={t("nav.label")} className="ml-auto flex flex-wrap gap-x-3 text-[0.9375rem]">
        <Link href="/path" aria-current={on === "path" ? "page" : undefined} className={link}>
          {t("nav.path")}
        </Link>
        {course ? (
          <Link
            href={`/courses/${course}`}
            aria-current={on === "course" ? "page" : undefined}
            className={link}
          >
            {t("nav.course")}
          </Link>
        ) : null}
      </nav>
    </header>
  );
}
