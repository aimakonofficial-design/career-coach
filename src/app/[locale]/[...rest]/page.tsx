import { notFound } from "next/navigation";

/** Any address under a locale that no page matches gets the localised not-found page. */
export default function UnmatchedPage() {
  notFound();
}
