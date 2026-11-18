# docs/business

Working folder for the business and product team of agents defined in SPEC section 15 (agent files `.claude/agents/business-*.md`). Everything here is a draft produced for a human to review in a pull request.

| Agent                    | Writes here                                                                          | Limit (SPEC section 15)                                                                                                   |
| ------------------------ | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| business-project-manager | `status/` (weekly one-page note), `tickets/`; also `docs/roadmap.md`                 | Writes plans and status, never code or content                                                                            |
| designer                 | `design/` (design system, HTML prototypes, reviews)                                  | A screen is not built until the owner approves the prototype; WCAG AA and the section 13 friction rules are the checklist |
| accountant               | `accounting/` (chart of accounts, reconciliations, reports, file for the accountant) | Drafts and reconciliations only                                                                                           |
| lawyer                   | `legal/` (document drafts, issues for counsel, claims reviews)                       | Drafts only, each marked "draft for counsel review"                                                                       |

Rules:

- **Drafts only.** Nothing in this folder is final, filed, published or sent to customers by an agent.
- **Licensed sign-off is required.** A licensed accountant in the country of registration signs filings and advises on tax positions. A licensed lawyer approves every legal document before publication. The lawyer agent never answers a learner's legal question directly.
- These four agents never touch application code or course content.
- The business-project-manager's output is the only one the engineering architect reads.
- Do not commit customers' personal data here; use aggregates.

The subfolder names are a project convention; SPEC only names `docs/business/` and `docs/roadmap.md`.
