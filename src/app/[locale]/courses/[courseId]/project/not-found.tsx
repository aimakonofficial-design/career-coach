import { getTranslations } from "next-intl/server";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

/** The site's not-found page with the general sentence (decision 0027, P6; item J1b-1). */
export default async function ProjectNotFound() {
  const t = await getTranslations("notFound");
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-3 px-4">
      <h1 className="text-xl font-semibold">{t("title")}</h1>
      <p className="text-muted-foreground">{t("general")}</p>
      <Link href="/" className={cn(buttonVariants({ size: "lg" }), "min-h-11 self-start px-4")}>
        {t("back")}
      </Link>
    </main>
  );
}
