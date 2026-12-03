// Lighthouse's default audits, and one more that records the <title> of the audited page's
// main document (plan item LH0): the report has the page's address but not its title, and
// scripts/ci/lighthouse-lesson.ts checks both. Its category is its own, so no other score moves.
class DocumentTitleText {
  static get meta() {
    return {
      id: "lesson-document-title",
      title: "The main document has a <title>",
      failureTitle: "The main document has no <title>",
      description: "The text of the first <title> the server sent, unescaped by the check.",
      requiredArtifacts: ["MainDocumentContent"],
    };
  }

  static audit({ MainDocumentContent }) {
    const found = /<title(?:\s[^>]*)?>([^<]*)<\/title>/i.exec(MainDocumentContent);
    return { score: found ? 1 : 0, details: { type: "debugdata", title: found ? found[1] : null } };
  }
}

const config = {
  extends: "lighthouse:default",
  audits: [{ implementation: DocumentTitleText }],
  // Lighthouse drops an audit that is in no category; this one is alone in its own.
  categories: {
    "lesson-page": {
      title: "Lesson page",
      auditRefs: [{ id: "lesson-document-title", weight: 1 }],
    },
  },
};

export default config;
