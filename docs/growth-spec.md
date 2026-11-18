# Growth spec

This file records only what `docs/SPEC.md` sections 13 and 15 literally say about growth outputs, each with its section reference. Nothing here has been added beyond the SPEC. Unlike `docs/content-spec.md`, SPEC does not mention a growth spec in the content package, so there is no external source for this file. The output folders named in section 5 are a project convention, not from SPEC.

## 1. Rules for every growth agent (SPEC section 15)

- The growth team "runs outside the app; outputs are files you review and publish".
- Every agent's output is a file in the repo reviewed in a pull request like code.
- No agent publishes anything to customers directly.
- "Marketing automation that bypasses a human review is how a brand says something embarrassing at scale."

## 2. Per-agent rules (SPEC section 15)

| Agent                    | What it produces                                                                                                                                                            | Limits stated in SPEC                                                               |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| growth-landing-copy      | Writes and A/B-variants the landing page, the pricing page and the questionnaire result page, from the personas in section 1 and real learner quotes once they exist        | Never invents testimonials or numbers; marks placeholders clearly                   |
| growth-seo-writer        | Free public lessons and articles that bring search traffic, each ending in the questionnaire                                                                                | One article a week; the free Course 0 and Course 1 lessons are also indexable pages |
| growth-email-sequences   | Onboarding sequence (5 emails over 2 weeks), weekly report template, win-back note at 30 days of inactivity, transactional emails, "in both languages"                      | Follows section 13: honest, short, one email per week at most beyond transactional  |
| growth-social-repurposer | For each new course, 3 short posts and one thread for LinkedIn and X, with a real example from the lesson                                                                   | The owner approves before posting; nothing auto-posts                               |
| growth-learner-support   | Drafts replies to support and billing questions from a knowledge base of the docs and policies; escalates refunds and anything about a specific learner's data to the owner | Drafts only; a human sends                                                          |
| growth-analytics-reader  | Weekly reads PostHog and Stripe exports and writes a one-page note: funnel numbers, where learners drop, which lessons have the most failed attempts, which courses churn   | Feeds the content-curriculum-designer and content-lesson-writer with what to fix    |

## 3. Tone and email limits (SPEC section 13)

**Owner decision, 2026-11-18 (settles the earlier conflict between sections 13 and 15):** the Monday report is the only recurring email. There are exactly two finite exceptions: the 5-email onboarding sequence, and one single re-entry note at 30 days of inactivity. No other win-back emails. Emails are written in all three locales (en, ru, uz); Uzbek stays "draft, unreviewed" until a native speaker signs it off.

- "The goal is momentum, not compulsion." No mechanic may guilt-trip, create fake urgency or make cancelling hard.
- The Monday report is short, personal and honest: what you did, where you stand against your date, the single thing to do this week.
- The Monday report "is the only scheduled email".
- Reminders are opt-in and at most one per day.
- Section 15 adds, for growth-email-sequences: one email per week at most beyond transactional.

## 4. What not to build (SPEC section 13)

- Countdown timers.
- "Only 3 spots left".
- Badges for logging in.
- Cancellation flows with more than one step.
- Emails that say "we miss you".
- Leaderboards.

SPEC's reason: "They are easy to add later if the data ever argues for them; they are hard to remove once customers associate the brand with them."

## 5. Where outputs go (project convention, not from SPEC)

- `docs/growth/landing/`, `docs/growth/seo/`, `docs/growth/email/`, `docs/growth/social/`, `docs/growth/support/`, `docs/growth/analytics/`.

## 6. Open points found in SPEC (not resolved here; the owner decides)

- SPEC does not say where PostHog and Stripe exports are stored for the growth-analytics-reader, or where the growth-learner-support knowledge base lives beyond "the docs and policies".
