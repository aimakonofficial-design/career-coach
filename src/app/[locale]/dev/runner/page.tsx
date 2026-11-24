import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { getEnv, isLocalStage } from "@/server/env";
import { ProbeCheck } from "./probe-check";
import { RunnerCheck } from "./runner-check";

// Not a screen for learners: the runner is tried here before any lesson uses it. Decided
// on every request, never at build time: the same build is a 404 on staging and production.
export const dynamic = "force-dynamic";

export default async function DevRunnerPage({ params }: { params: Promise<{ locale: string }> }) {
  if (!isLocalStage(getEnv())) notFound();
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("devRunner");

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 py-6">
      <h1 className="text-xl font-semibold">{t("title")}</h1>
      <p className="text-muted-foreground">{t("intro")}</p>
      <RunnerCheck />
      <ProbeCheck />
    </main>
  );
}
