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

/** Stable order for output: by course, then errors first, then file, rule and location. */
export function sortFindings(findings: readonly Finding[]): Finding[] {
  const key = (f: Finding) =>
    [f.course ?? "", levelOrder[f.level], f.file ?? "", f.rule, f.at ?? "", f.message] as const;
  return [...findings].sort((a, b) => {
    const [ka, kb] = [key(a), key(b)];
    for (let i = 0; i < ka.length; i += 1) {
      const [x, y] = [ka[i]!, kb[i]!];
      if (x !== y) return x < y ? -1 : 1;
    }
    return 0;
  });
}
