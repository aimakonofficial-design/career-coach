/** What the content validator reports. Pure data, shared by every rule. */
export type FindingLevel = "error" | "warning" | "info";

export type Finding = {
  level: FindingLevel;
  /** Rule id from docs/plans/phase-1.md section 5, e.g. "F2", "Q3". */
  rule: string;
  /** Course folder name, or null for findings about tracks or the tree itself. */
  course: string | null;
  /** Path relative to the content root. */
  file: string | null;
  /** Where in the file: a JSON pointer, an item number, a line. */
  at?: string;
  message: string;
};

export type FindingCounts = Record<FindingLevel, number>;

export function countFindings(findings: readonly Finding[]): FindingCounts {
  const counts: FindingCounts = { error: 0, warning: 0, info: 0 };
  for (const finding of findings) counts[finding.level] += 1;
  return counts;
}

const levelOrder: Record<FindingLevel, number> = { error: 0, warning: 1, info: 2 };

/**
 * Stable order for output: by course, then errors first, then file, rule and
 * location. Numbers inside text sort by value, so "/2" comes before "/10".
 */
export function sortFindings(findings: readonly Finding[]): Finding[] {
  const key = (f: Finding) => [f.course ?? "", f.file ?? "", f.rule, f.at ?? "", f.message];
  return [...findings].sort((a, b) => {
    const [ka, kb] = [key(a), key(b)];
    const byCourse = ka[0]!.localeCompare(kb[0]!, "en", { numeric: true });
    if (byCourse !== 0) return byCourse;
    if (a.level !== b.level) return levelOrder[a.level] - levelOrder[b.level];
    for (let i = 1; i < ka.length; i += 1) {
      const order = ka[i]!.localeCompare(kb[i]!, "en", { numeric: true });
      if (order !== 0) return order;
    }
    return 0;
  });
}
