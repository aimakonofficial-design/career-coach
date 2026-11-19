/**
 * Assertion messages in an exercise's `tests`, and their translations.
 * `tests` is identical in every locale; a localized screens file may carry
 * `test_messages`, keyed by the exact English message. The lesson runner
 * (Phase 2) looks a failed assertion's message up here before showing it.
 */

/** True when `message` appears in `tests` as a quoted string, the way an assert writes it. */
export function isAssertionMessage(tests: string, message: string): boolean {
  const literal = message.replace(/\\/g, "\\\\");
  return [`'${literal.replace(/'/g, "\\'")}'`, `"${literal.replace(/"/g, '\\"')}"`].some((quoted) =>
    tests.includes(quoted),
  );
}

/** The message to show a learner: the translation when there is one, otherwise English. */
export function localizeTestMessage(
  message: string,
  translations: Readonly<Record<string, string>> | undefined,
): string {
  return (
    (translations && Object.hasOwn(translations, message) ? translations[message] : undefined) ??
    message
  );
}
