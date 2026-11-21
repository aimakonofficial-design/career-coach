# AI Career Platform Build Spec

Nov 19, 2026 · @Mira

This is the specification to hand to Claude Code to build a sellable coaching platform: a learner answers a short questionnaire, gets a personal path into AI engineering or data science, studies in a two-pane lesson interface with instant checking, and is coached through to interviews. The 62-course Frontier Track we already wrote becomes the first content library; your own path stays private to you.

## 1. Who it is for and what it must do

The platform takes a person from "I want to move into AI but don't know where to start" to a signed offer, with every step inside one product. Three personas drive the design:

| Persona | Starting point | Goal | What they need from the product |
| --- | --- | --- | --- |
| Career changer | Non-technical or adjacent job (analyst, marketing, finance, ops); little or no Python | First job in data or AI within 9–18 months | A diagnosis of where they are, a realistic path with dates, hand-holding in the first weeks, a portfolio by the end, interview coaching |
| Working developer | Software engineer or data analyst; writes code daily | Switch to an ML / AI engineering role | Test out of basics fast, depth on ML and LLM systems, projects that prove it, a sharp interview plan |
| Ambitious specialist | Already in applied ML or strong CS; wants a frontier lab | Research engineer at OpenAI, Anthropic, xAI, Meta, Microsoft AI | The full Frontier Track (our 62 courses), rigorous checking, systems depth, referrals strategy |

The journey every learner goes through, in order:

1. **Diagnose**: a 10-minute questionnaire plus optional skill checks produce a profile (background, time per week, target role, deadline, strengths).
2. **Plan**: the engine assembles a personal path: which track, which courses to skip (test-out), weekly schedule with dates, the first project.
3. **Learn**: courses made of short two-pane lessons with an editor and instant checking; a guided project and a quiz close each course.
4. **Build**: portfolio projects that are public from the start (GitHub, Hugging Face), tracked inside the platform.
5. **Coach**: weekly check-ins, a mentor inbox, mock interviews, CV and outreach review.
6. **Land**: application tracker, interview-loop debriefs, offer comparison and negotiation guidance.

Non-goals for version 1: live video classes, a mobile native app, enterprise/team accounts. These can come later and must not shape the first build.

## 2. Tracks and the onboarding questionnaire

Four tracks share one foundation, so a learner can change direction without starting over. Each track is a sequence of courses; a course is one week of 10–15 hours.

| Track | Target roles | Length | Courses it is built from |
| --- | --- | --- | --- |
| Foundations | (prerequisite for all) | 2–4 weeks | Course 0 (Python from zero, terminal, Git basics), SQL from zero, data literacy |
| Data Analyst / Scientist | Data analyst, data scientist, analytics engineer | 20–26 weeks | pandas/SQL/statistics (reuse Frontier weeks 3, 10, 17), visualization, classical ML, experimentation, dashboards, 3 portfolio projects |
| AI / LLM Engineer | AI engineer, applied ML engineer | 24–30 weeks | Frontier weeks 1–14, then RAG, vector search, agents, serving with FastAPI and Docker, evals, cost and latency, 3 portfolio projects |
| Frontier Research Engineer | Research engineer at a frontier lab | 62 weeks | The full Frontier Track as written |

The questionnaire asks, in this order, about 12 questions total:

1. Background: current job, years of experience, education, languages spoken.
2. Coding: self-rated Python (0–10) and SQL, confirmed by two optional 5-minute checks (a short Python exercise, a short SQL query) graded automatically. Self-ratings are unreliable; the checks calibrate them.
3. Math comfort: can you read a formula with a sum and a derivative? One sample question.
4. Goal: the role they want, and why (money, interest, remote work, specific company).
5. Constraints: hours per week, target date, budget for cloud GPUs (0 / 50 / 200 USD per month), hardware they own.
6. Location and work authorization, because it changes which roles are realistic.

The path engine then produces, deterministically from rules (no model call needed, so it is instant and explainable):

- **Track**: from goal plus background. A rule table maps combinations to a track and flags unrealistic combinations (for example, "frontier lab in 6 months with Python 2/10") with an honest alternative.
- **Skips**: every course a check or self-rating clears is marked "test out available"; the learner can still take it.
- **Schedule**: courses placed on a calendar from hours per week; each course shows a start and end date; the plan recomputes when the learner falls behind, rather than silently piling up.
- **Milestones**: when the first portfolio project will be public, when to start applying, when interview prep begins.
- **Reality check**: a one-paragraph written assessment, generated by a model from the profile, saying what is achievable by the target date and what would have to change. People told me they want this honesty; most products avoid it.

The learner sees the whole path as a timeline before paying. That page is the sales page.

## 3. The learning experience

The lesson screen is the product. Everything else exists to get people to it and keep them there.

**Lesson (one idea, one exercise).** Two panes. Left: the explanation in two or three short paragraphs, one worked example with a bullet per line, then numbered instructions. Right: a code editor with the starter code, a Run button, and a console. Bottom bar: Previous, lesson dots, Next. Every lesson has its own URL. This is the layout already built in the Frontier Track app and it should be ported as is.

**Running code.** Python runs in the browser with Pyodide (WebAssembly), so there is no server cost per run and no latency: the learner presses Run and sees real output in under a second. Each exercise ships hidden tests (plain asserts); passing them marks the lesson done. This is the one thing the current claude.ai version cannot do and the real platform must. numpy, pandas, scikit-learn and matplotlib all run in Pyodide; PyTorch does not, so PyTorch lessons check shapes and logic through a small pure-numpy shim plus a server-side runner for the few that need torch (see architecture).

**AI feedback on top of tests.** After the tests run, a "Explain my result" button sends the code, the test output and the reference solution to a model and returns: what is wrong and why in plain words, one hint, and a comment on code quality. Hints get stronger with each attempt; the full solution appears after three attempts. This is the part learners say is better than a red/green light, and it is a paid-tier feature because it costs money per call.

**Course page.** The ordered list of lessons, then the guided project, then the quiz. Each is a step with a checkmark. Progress bar at the top.

**Guided project.** The real deliverable of the week: a checklist of public artifacts (a repo, a model card, a write-up) with links the learner pastes in. A reviewer (model, or a human mentor on the premium plan) checks the links against a rubric and leaves comments.

**Quiz.** 10 questions, pass mark 7: six multiple-choice and four "what does this code print" with a text box. Passing unlocks the next course. Test-out: any course can be passed by quiz alone.

**Lesson-level rules for authors** (these are what make lessons good, and the content tool must enforce them): the concept text of a lesson is under 250 words, counted as the visible words of the \`concept\` HTML with tags stripped, excluding the example code, the example's per-line bullets, and the exercise instructions (this is the one definition the validator uses); exactly one new concept; the example must run; every exercise reuses something built on the previous screen; instructions numbered, each a single action; expected output shown; the whole course ends in something public.

## 4. What makes it better than Dataquest

Dataquest teaches well but stops at the lesson. These are the differences a buyer should feel in the first week, in order of how much they matter:

| Feature | What it does | Why it sells |
| --- | --- | --- |
| Personal path with dates | The questionnaire produces a calendar, not a catalog; the plan reschedules itself when life interferes | The question people actually ask is "where do I start and how long will it take" |
| Honest reality check | A written assessment of what the target is realistic by the target date | Trust; nobody else says it |
| Tutor feedback, not pass/fail | Explains the mistake, gives a graded hint, comments on code quality | Learners stop being stuck alone |
| Public portfolio from week 1 | Every course ends in something on GitHub or Hugging Face, tracked in the platform with a rubric review | A portfolio is what gets interviews; Dataquest projects stay private |
| Career layer | Application tracker, outreach templates, mock interviews, debrief log, offer comparison | Learning is half the job; this is the other half |
| Mentor inbox (premium) | Async questions answered by a human within 48 h, plus a model-drafted first answer | The reason people pay for coaching |
| Spaced review | Quiz questions from past courses resurface on a schedule; a 5-minute daily review | Retention; nobody else does it for coding |
| Reading-free fast lane | Working developers can test out of any course by quiz | Saves them weeks; they tell their friends |
| Weekly report | Every Monday: what was done, what slipped, what this week needs, one line of encouragement, by email and in-app | Keeps people on the plan; churn killer |
| Three languages | English, Russian and Uzbek from day one, with the same grading in all three | Russian content already exists; Uzbek opens a market with almost no serious AI education in the language |

Two things to deliberately not copy from Dataquest: their gamification (streak badges feel childish to career changers; use the weekly report instead) and their endless catalog (fewer, better courses in a path beat 150 courses in a menu).

## 5. Career coaching: from path to offer

Coaching is a set of structured tools, not a chat window. Each one has a page, a data record and a weekly rhythm.

| Tool | When it opens | What it holds |
| --- | --- | --- |
| Weekly check-in | Every week from day 1 | Three questions (what got done, what blocked you, hours spent); feeds the weekly report and the plan reschedule |
| Portfolio | After the first project | Each project: links, rubric score, reviewer comments, a one-paragraph description written for a CV |
| CV builder | Month 3 | Generates bullets from completed projects in the "what, scale, measured result, link" form; exports PDF; reviewer comments |
| Target list | Two months before applying | Companies and roles chosen by track and location; for each, why it fits, who to contact, what they test |
| Outreach | With the target list | Message templates filled from the learner's projects; a log of who was contacted and when; follow-up reminders |
| Application tracker | When applying | Company, role, stage, dates, contact, next action; funnel view; stale-application alerts |
| Mock interviews | Month before applying | Coding round in the lesson editor with a timer; ML-discussion round as a recorded voice or text answer graded against a rubric; systems round with the memory and bandwidth arithmetic checked |
| Debrief log | After each real interview | Questions asked, what went well, what to fix; the platform maps each gap to a lesson to redo |
| Offer workbench | On an offer | Base, bonus, equity, vesting, location cost; side-by-side comparison; a negotiation script with real numbers |

The content for all of this already exists in Frontier Track courses 57–62 (coding drills, research discussion, systems round, outreach, interview loops, offer or iterate) and should be adapted per track rather than rewritten.

A human mentor is optional and priced separately. The platform's job is to make one mentor efficient: every learner question arrives with their profile, their current lesson and a model-drafted answer the mentor can edit and send.

## 6. Content model and the existing library

Content lives in the repo as files, not in the database, so it is versioned with Git, reviewable in pull requests, and the same files power the lesson screen, the quiz and the AI grader. The database stores only learner state.

The folder layout, one folder per course, one file per piece:

```markdown
content/
  tracks/frontier.json            # phases, each with its ordered course ids; test-out rules
  tracks/ai-engineer.json         # a course may appear in several tracks, in different phases
  courses/w01-python-that-runs-unattended/
    course.json                   # id, title, goal, hours, prerequisites, deliverables, home_track (informational)
    screens.en.json               # the lessons: concept, example, exercise, tests, solution
    screens.ru.json
    quiz.en.json / quiz.ru.json   # 10 items: 6 multiple choice + 4 output prediction
    practice.en.json / .ru.json   # extra coding tasks
    lesson.en.html / lesson.ru.html  # the long reference text
```

Phases belong to tracks, not to courses: a track file lists its phases and each phase lists its course ids in order. The same course can sit in Phase 1 of one track and in a Foundations phase of another. `course.json` carries `home_track` and `home_track_phase` only as information for authors; the validator checks phases against the track files alone. The validator treats duplicate JSON keys as an error.

The screen format is what we already use, with one addition, the hidden tests that Pyodide runs:

```json
{
  "title": "Generators: one item at a time",
  "concept": "<p>...two or three short paragraphs...</p>",
  "example": {"code": "...", "explain": ["...per line..."], "output": "0\n1\n[2]"},
  "exercise": {
    "instructions": ["Write countdown(n) that yields n..1", "It must use yield"],
    "starter": "def countdown(n):\n    ...",
    "solution": "def countdown(n):\n    while n > 0:\n        yield n\n        n -= 1",
    "tests": "assert list(countdown(5)) == [5,4,3,2,1]\nassert list(countdown(0)) == []\nimport inspect; assert 'yield' in inspect.getsource(countdown)",
    "checks": "plain-language description for the AI tutor"
  }
}
```

What already exists and drops straight in: 62 courses with lesson text, quizzes (all 248 output-prediction snippets executed and verified) and practice tasks, in English and Russian; Course 1 as 11 screens. What has to be written: screens for courses 2–62 (about 600), Course 0 for beginners, and the Data Scientist and AI Engineer track courses that are not in the Frontier Track (roughly 25 new courses). All of it is produced with the same pipeline used so far: a writing spec, parallel writers, every snippet executed, then translation with byte-identical code.

The quiz format, which the validator enforces as a JSON schema (`content/schemas/quiz.schema.json`): an array of exactly 10 items, 6 multiple-choice arrays and 4 output-prediction objects, in any order.

```json
[
  ["Why add exponential backoff to API retries?",
   ["To make requests faster", "To avoid hammering a struggling server", "Because Python requires it", "To reduce memory use"],
   1,
   "Backoff spaces retries out so transient failures resolve."],
  {"t": "out",
   "code": "base = 0.5\nfor i in range(3):\n    print(base * 2 ** i)",
   "answers": ["0.5\n1.0\n2.0"],
   "expl": "2 ** i is 1, 2, 4; times 0.5 gives 0.5, 1.0, 2.0."}
]
```

Rules the schema and validator enforce: a multiple-choice item is `[question: string, options: string[4], correctIndex: 0..3, explanation: string]`; an output item has `t` equal to `"out"`, `code` of at most 12 lines that runs with the standard library (numpy or torch only when the course is about them), `answers` as a non-empty list of accepted stdout strings compared after trimming each line and collapsing whitespace, and `expl`. Across the 6 multiple-choice items at least three different correct positions must appear. The validator executes every `code` and requires its stdout to equal `answers[0]`. Pass mark is `ceil(10 * 2 / 3) = 7`. Localized files must have identical `code`, `answers` and `correctIndex` to the English file; only the text differs.

An authoring CLI in the repo validates a course: JSON parses, 10 quiz items, every example and test runs green against the solution, no lesson over 250 words, every URL responds and is free. Content cannot be published to the site unless the validator passes.

Where code runs, and the rule that never changes: the validator and build execute course code from the repository in a Node-hosted Pyodide pool that prevents accidents but is not a security sandbox; it runs only content that passed review in a pull request. Code written by a learner runs in exactly two places: Pyodide inside the learner's own browser, and the isolated container runner for torch exercises. Learner code never runs in the validator, the build, or any server process of the web app.

Course access is by enrolment: a signed-in user can open a course only if enrolled in a track that contains it, or with role admin; everyone else gets the same 404 as for a course that does not exist. Enrolments are created by the path engine (Phase 3) and, for internal tracks, by an owner-run command that records who granted what and when.

## 7. Architecture and stack

&#91;embedded content: system architecture · browser, server, four services, content repo\]

The browser does the expensive part for free: Python and the hidden tests run in Pyodide on the learner's machine, so a thousand learners pressing Run cost nothing. The server stores state, calls the Claude API only for the paid feedback features, and sends a few lessons that need PyTorch to a sandbox container.

| Layer | Choice | Why |
| --- | --- | --- |
| Framework | Next.js 15 (App Router) with TypeScript, deployed on Vercel | One codebase for site, app and API; Claude Code is strongest here |
| Database | Postgres (Neon or Supabase) with Prisma | Relational state, cheap, managed backups |
| Auth | Auth.js with email magic link and Google; GitHub OAuth for the portfolio | No passwords to support |
| Code execution | Pyodide in the browser; a Docker runner on Fly.io for torch lessons | Zero marginal cost for 95% of exercises |
| Editor | CodeMirror 6 with Python mode | Light, accessible, mobile-tolerant |
| AI | Anthropic API (Claude) through one server module with per-user metering and caching | Tutor feedback, project review, reality check, mentor drafts |
| Payments | Stripe Checkout and Customer Portal; webhooks update the plan | Standard, handles tax and invoices |
| Email | Resend with React Email templates | Weekly report, reminders, receipts |
| Content | JSON and HTML in the repo; a build step compiles them to static files; a validator runs in CI | Versioned, reviewable, fast |
| Analytics | PostHog | Funnels and lesson-level drop-off |
| Languages | next-intl with en, ru and uz (Uzbek in Latin script, Cyrillic as a display option later); locale in the URL; every content file has a .uz variant | English and Russian content exist; Uzbek is produced by the translator agent from the English with a reviewed glossary, since no Uzbek ML terminology standard exists yet |

## 8. Data model

Content is not in the database. These tables hold who the learner is, what they planned, what they did, and what they paid for.

| Table | Key fields | Notes |
| --- | --- | --- |
| users | id, email, name, locale (en/ru), role (learner, mentor, admin), created\_at | Auth.js standard tables alongside |
| profiles | user\_id, answers (JSON), python\_level, sql\_level, math\_level, target\_role, hours\_per\_week, target\_date, gpu\_budget, location, work\_auth, reality\_check\_text | One row per questionnaire run; keep history |
| paths | id, user\_id, track\_id, created\_at, status | A generated plan; a learner may regenerate |
| path\_courses | path\_id, course\_id, position, start\_date, end\_date, status (planned, active, done, skipped, tested\_out) | The calendar; rescheduling rewrites dates |
| lesson\_progress | user\_id, course\_id, screen\_index, status, attempts, last\_code, completed\_at | One row per lesson per learner |
| quiz\_attempts | user\_id, course\_id, answers (JSON), score, passed, taken\_at | Keep every attempt for the spaced-review pool |
| review\_items | user\_id, question\_ref, due\_at, interval\_days, ease | Spaced repetition queue |
| projects | user\_id, course\_id, links (JSON), rubric\_scores (JSON), reviewer\_id, review\_text, status | Public artifacts and their review |
| checkins | user\_id, week\_start, done\_text, blocked\_text, hours | Weekly check-in; feeds the report |
| messages | id, user\_id, mentor\_id, body, draft\_body, status | Mentor inbox |
| applications | user\_id, company, role, stage, applied\_at, contact, next\_action, next\_action\_at | Tracker |
| interviews | application\_id, round, date, questions (JSON), debrief\_text, gaps (course\_ids) | Debrief log |
| offers | user\_id, company, base, bonus, equity\_value, vesting, location, notes | Offer workbench |
| subscriptions | user\_id, stripe\_customer\_id, plan, status, current\_period\_end | Mirrors Stripe via webhooks |
| ai\_usage | user\_id, feature, tokens, cost\_cents, created\_at | Per-plan metering and monthly caps |

Two rules that save pain later: every table has created\_at and updated\_at; and anything a learner can see about themselves is exportable as JSON from day one (GDPR, and it makes support easy).

## 9. Commerce and admin

Three plans. The free tier is the questionnaire plus the first two courses of any track, so the personal path (the sales page) is free and the first week of real lessons is free.

| Plan | Price (suggested, adjust to market) | Includes | AI budget |
| --- | --- | --- | --- |
| Free | 0 | Questionnaire, personal path, courses 1–2 of any track, quizzes | 20 feedback calls total |
| Learner | 29–49 USD / month | All courses in all tracks, projects with AI review, career tools, weekly report, spaced review | 300 feedback calls / month |
| Coached | 149–249 USD / month | Everything, plus a human mentor: 48-hour inbox, monthly 45-minute call, CV and outreach review, two mock interviews per month | Unlimited within fair use |

Stripe Checkout for sign-up, the Customer Portal for cancel and card changes, webhooks for subscription.updated and invoice.paid. Regional pricing by country is a Stripe feature; turn it on for CIS and Central Asia from the start since that is a core market.

AI cost control: every model call goes through one server module that records tokens and cost per user and feature, enforces the plan's monthly cap, caches identical requests, and uses a small model for drafts and a large one only for final feedback. At current API prices a Learner using the full 300 calls costs roughly 2–4 USD per month; the plan remains profitable.

Admin app (role = admin): learner list with filters (track, plan, last active, stuck more than 7 days), a learner page showing profile, path, progress, attempts and messages; revenue and churn dashboard from Stripe data; content preview that renders any course from the current repo branch. Mentor app (role = mentor): assigned learners, inbox with model-drafted replies, project review queue with the rubric, mock-interview scheduling.

Legal and operational minimums before the first sale: terms and privacy pages, cookie consent, data export and deletion, a refund policy (14 days), and an email address that a human answers.

## 10. Your private path

Your own Frontier Track stays separate: a path with `visibility = private` owned by your admin user, on a track flagged `internal` so it never appears in the catalog or the questionnaire's options. It uses the same lesson engine, so every improvement to the product improves your study, and your progress data is yours alone (not visible to mentors). Your sister's Russian copy becomes a second private path on the same track, in Russian. Both are migrated from the current claude.ai pages by importing the saved progress JSON.

## 11. Build plan and the prompts for Claude Code

Six phases, each ending in something you can click. Do them in order; each prompt assumes the previous phase is merged. Put this whole document in the repo as `docs/SPEC.md` before the first prompt, and keep a `CLAUDE.md` at the root (prompt 0 writes it). Expect phases 1–3 to take a few days each of Claude Code time with your review; 4–6 about a week each.

| Phase | You can click | Depends on |
| --- | --- | --- |
| 0. Repo and conventions | A running empty app with auth, DB, CI | nothing |
| 1. Content pipeline | Course 1 renders from the repo; validator runs in CI | 0 |
| 2. Lesson engine | Lessons with Pyodide, tests, quiz, project, course and path pages | 1 |
| 3. Onboarding and path engine | Questionnaire, generated personal path with dates, reality check | 2 |
| 4. AI feedback and payments | Tutor feedback, project review, Stripe plans, metering | 3 |
| 5. Coaching tools | Check-ins, weekly report, portfolio, tracker, mocks, mentor inbox | 4 |
| 6. Admin, i18n, launch | Admin app, Russian, analytics, legal pages, your private path imported | 5 |

**Prompt 0: repository and conventions.** Paste into Claude Code in an empty folder.

```markdown
Read docs/SPEC.md fully before doing anything. We are building the platform it describes.
Phase 0 only. Create a Next.js 15 app (App Router, TypeScript strict, Tailwind, shadcn/ui), Prisma with Postgres (use the DATABASE_URL in .env; add a docker-compose.yml with Postgres for local dev), Auth.js with email magic link and Google, next-intl with en and ru, Vitest and Playwright, ESLint and Prettier, GitHub Actions running typecheck, lint, unit and e2e tests on every PR.
Write CLAUDE.md at the root (under 150 lines) with the conventions in SPEC section 14. Create the six engineering agents from section 14 as files in .claude/agents/, and the content, growth and business agents from section 15 under .claude/agents/content/, .claude/agents/growth/ and .claude/agents/business/, with docs/content-spec.md built from the two spec files in content/reference/, docs/glossary.md started with the ML terms in English, Russian and Uzbek, and docs/business/ for the project manager, designer, accountant and lawyer outputs. Configure next-intl for en, ru and uz from the start (architect, implementer, reviewer, qa, security, content-validator), each with its role, what it must and must not do, and the tools it may use. Set up the CI quality gates from section 14: typecheck, lint, unit coverage threshold, Playwright on desktop and mobile, Lighthouse, gitleaks, dependency audit, migrations on a fresh database. Add Sentry, a staging environment config, nightly backup and restore scripts, and docs/runbook.md and docs/decisions/. From now on every phase starts with the architect writing docs/plans/phase-N.md for my approval, and every PR is reviewed by the reviewer and qa agents before I merge it.
Implement the users and subscriptions tables from SPEC section 8 and a sign-in page. Stop when `pnpm dev` shows a signed-in home page and CI is green. Do not start Phase 1.
```

**Prompt 1: content pipeline.** First copy the content package (section 12) into `content/`.

```markdown
Phase 1. Read docs/SPEC.md section 6 and the files in content/courses/w01-*.
Build: (a) TypeScript types for course.json, screens.*.json, quiz.*.json, practice.*.json; (b) a build step `pnpm content:build` that validates every course and compiles content/ into a server-only `.content/` folder (gitignored, read through a server module; nothing with solutions, tests, answers or the internal track may be served from public/); (c) a validator `pnpm content:validate` that fails on: invalid JSON, a quiz without exactly 10 items, any example or exercise test that does not pass when run against the solution with Pyodide in Node (use pyodide npm package), a lesson concept over 250 words, a non-free or dead URL; (d) run the validator in CI.
Then render Course 1 read-only at /courses/w01-python-unattended with the course page (list of lessons, project, quiz) and each lesson at /courses/<id>/lessons/<n> using the two-pane layout in SPEC section 3. No interactivity yet beyond navigation. Stop when all 62 courses pass the validator and Course 1 renders in both locales.
```

**Prompt 2: lesson engine.**

```markdown
Phase 2. Make lessons interactive per SPEC section 3. In the right pane: CodeMirror 6 editor with Python mode, a Run button that executes the code plus the exercise's hidden tests in Pyodide in a Web Worker with a 10-second timeout, and a console showing stdout, stderr and test results. Passing marks the lesson complete (lesson_progress table). Save the learner's last code per lesson. Add the quiz page (6 multiple choice + 4 output prediction with whitespace-tolerant exact matching, pass mark 7, unlocks the next course, test-out allowed), the guided project page (deliverables checklist with link fields), the practice problems page, the path page (parts and course cards with progress and locks). Add spaced review: a daily /review page serving 5 past quiz questions due today (SM-2 intervals).
For exercises whose tests import torch, route execution to a stub runner module (src/server/runner.ts) that returns 'runner not configured' for now; Phase 4 implements it. Apply SPEC section 13 throughout: every lesson ends with the next lesson's title and hook and a single primary Next button; the app opens on the last lesson with a one-sentence context line; the editor state survives reloads; Ctrl+Enter runs and Ctrl+Right advances; the landing page loads a runnable exercise before any sign-up. Write Playwright tests that complete Course 1 end to end, including a wrong submission, a hint-free retry, and quiz pass, plus the friction-audit assertions from section 13 (current lesson one click from any page, no modal on load, phone portrait layout). Stop when they pass.
```

**Prompt 3: onboarding and path engine.**

```markdown
Phase 3. Implement SPEC section 2. Build the questionnaire as a multi-step form at /start (12 questions, with the optional Python and SQL checks run in Pyodide and graded automatically; the SQL check uses sql.js). Store a profiles row. Implement src/server/path-engine.ts as pure, deterministic rules: choose a track, mark test-out eligibility, place courses on a calendar from hours per week with a one-week buffer per phase, produce milestones, and return the plan. Write unit tests for at least 12 profile combinations including the unrealistic ones. Add a reschedule function that moves remaining courses when a check-in reports fewer hours. Render the path as a timeline at /path with dates, and a 'Reality check' paragraph generated through src/server/ai.ts (prompt in src/server/prompts/reality-check.ts; cache by profile hash). Add the free tier gate: courses 1–2 of the chosen track open, the rest show the plan but lock the lessons. Stop when a new user can go from /start to studying lesson 1 in under 10 minutes.
```

**Prompt 4: AI feedback, torch runner, payments.**

```markdown
Phase 4. (a) Tutor feedback: an 'Explain my result' button on every lesson that sends code, test output, instructions, checks and the reference solution to src/server/ai.ts and returns verdict, output, feedback, hint as JSON; stronger hints by attempt number; full solution revealed after 3 failed attempts. (b) Project review: on the project page, a 'Request review' button sends the links and a fetched README to the model with the course's rubric and returns scores and comments. (c) Metering: ai_usage rows per call, plan caps from SPEC section 9, a small model for drafts and a large one for final feedback, cache by input hash. (d) Torch runner: a Docker image with torch CPU, deployed on Fly.io, called by src/server/runner.ts with a 30-second timeout, no network, 1 GB memory; use it for exercises tagged runtime: 'torch'. (e) Stripe: products for Learner and Coached, Checkout, Customer Portal, webhooks updating subscriptions; a /pricing page; gates per plan. Test the webhook flow with Stripe CLI in CI. Stop when a free user can upgrade, get feedback on a wrong answer, and hit the cap.
```

**Prompt 5: coaching tools.**

```markdown
Phase 5. Implement SPEC section 5: weekly check-in form and the Monday weekly report (React Email via Resend, plus an in-app copy), portfolio page with rubric review, CV builder generating bullets from completed projects and exporting PDF, target list and outreach log with follow-up reminders, application tracker with funnel view and stale alerts, mock interviews (coding round in the lesson editor with a 25-minute timer; discussion round graded by rubric through ai.ts), interview debrief log mapping gaps to courses, offer workbench with side-by-side comparison. Mentor inbox: messages table, model-drafted reply the mentor edits. Each tool gets a page under /coach, a Prisma model from section 8, and a Playwright test. Also implement the return mechanics from section 13: the daily 5-minute review as the re-entry point, one-click rescheduling when a check-in reports fewer hours, forgiving streaks ("7 of the last 10 days"), and the admin dashboard tiles for time to first Run, time to first pass and lessons completed in session one. Stop when a learner can run a full week: check in, study, submit a project, get a report.
```

**Prompt 6: admin, Russian, launch.**

```markdown
Phase 6. Admin app at /admin (role = admin): learner list with filters, learner detail, revenue and churn from Stripe, content preview of any course from the repo. Mentor app at /mentor. Languages: every UI string through next-intl in en, ru and uz; content from content/*.{en,ru,uz}.json with a fallback to English for any course whose Uzbek file is not yet validated; locale switch; emails in all three; number, date and currency formatting per locale (UZS for Uzbekistan). PostHog with lesson-level events (lesson_started, run, pass, fail, hint, quiz_passed, project_submitted). Legal pages, cookie consent, data export and deletion. Create the internal Frontier Track with visibility private and import the two progress JSON files in content/private/ as the owner's and the second private user's paths. Lighthouse 90+ on the lesson page on mobile. Stop when a stranger can sign up, pay, study and cancel without help.
```

Working method with Claude Code: one phase per session; start each session with "read CLAUDE.md and docs/SPEC.md, then run the tests, then continue Phase N"; review each PR yourself before merging; never let it skip tests to go faster. When it proposes a change to the spec, make the change in docs/SPEC.md first, then let it build.

## 13. Engagement: hard to leave, easy to come back

The goal is momentum, not compulsion. Every mechanic below either shortens the time to the next small win or makes the next step the only visible thing. None of them guilt-trip, create fake urgency or make cancelling hard; those raise refunds and reviews that kill a paid product.

**The first five minutes (before any sign-up).**

1. The landing page is not a brochure. It opens with the first real lesson's exercise already loaded: "Write a function that returns the even numbers. Press Run." A visitor is coding within 10 seconds. Running works without an account; saving progress asks for an email.
2. The questionnaire comes second and ends with the personal path on screen with dates and a first milestone. Sign-up is the "Save my path" button.
3. Lesson 1 of the chosen track opens immediately after. The first green check must happen within 2 minutes of sign-up; the first course should be finishable in one sitting (that is why Course 0 and Course 1 lessons are deliberately short).
4. Measure it: time to first Run, time to first pass, lessons completed in session one. These three numbers are the product's health; put them on the admin dashboard from day one.

**Inside a session.**

- Every lesson ends with the next lesson's title and a one-line hook ("Next: make it 10x faster with asyncio"), and the Next button is the only primary button on screen. There is never a dead end.
- Micro-wins are visible: the lesson dot turns green with a short animation, the course bar moves, and the path page shows the date you are now ahead of or behind. Progress is shown in the learner's own terms ("3 of 11 lessons, 20 minutes"), never as points.
- No reading without doing: a lesson never has more than 250 words before an exercise. If a concept needs more, it becomes two lessons.
- Checking is instant (Pyodide, under a second) and specific (which assert failed, with the expected value). Waiting and vagueness are what make people close the tab.
- The editor remembers everything: unsaved code, cursor position, the last console output, across reloads and devices.
- A natural stopping point is offered every 25 minutes ("Good place to pause; you are 2 lessons from finishing this course"), which paradoxically keeps people going and leaves them with a clean return point.

**Coming back.**

- The app opens on the exact lesson the learner left, with one sentence of context ("You were building the retry function; the tests still fail on the last case"). No home page in the way.
- A daily 5-minute review (5 questions from past courses, spaced repetition) is the low-effort re-entry; finishing it shows the next lesson one click away.
- The Monday report is short, personal and honest: what you did, where you stand against your date, the single thing to do this week. It is the only recurring email. Two exceptions, both finite: the onboarding sequence (five emails in the first two weeks, each teaching one thing about using the platform, none selling) and one single re-entry note after 30 days of inactivity that shows the learner's exact resume point and offers a one-click reschedule, with no guilt and no discount. Reminders beyond these are opt-in and at most one per day.
- Rescheduling is one click when life interferes; a learner who falls behind sees a recomputed plan, not a wall of overdue items. Overdue is the fastest way to lose someone.
- Streaks are shown but never punished: a missed day shows "7 of the last 10 days" rather than resetting a counter to zero.

**Friction audit (Claude Code should enforce these in Playwright tests).** From any page, the current lesson is at most one click away. Nothing a learner does requires more than one confirmation. No modal on page load. Keyboard: Ctrl+Enter runs, Ctrl+Right goes to the next lesson. Works on a phone in portrait: the explanation pane above, the editor below, Run fixed at the bottom. Every page loads in under 1.5 seconds on 4G.

**What not to build.** Countdown timers, "only 3 spots left", badges for logging in, cancellation flows with more than one step, emails that say "we miss you", and leaderboards. They are easy to add later if the data ever argues for them; they are hard to remove once customers associate the brand with them.

## 14. Engineering process: how Claude Code builds it well

Claude Code writes code as well as the process around it. Left alone it optimizes for "the demo works." The setup below makes it work like a small professional team: a planner, implementers, and reviewers who did not write the code, with gates that no one can skip. Prompt 0 creates all of this before any feature is built.

**Agents** (files in `.claude/agents/`, each a role with its own instructions and tools):

| Agent | Role | Must do | Must not do |
| --- | --- | --- | --- |
| architect | Turns a phase into a written plan: files to change, data model changes, API shapes, test list, risks | Read SPEC and CLAUDE.md first; produce `docs/plans/phase-N.md`; stop for approval | Write application code |
| implementer | Builds one plan item at a time on a branch | Tests first for logic, small commits, run the full test suite before opening a PR | Change the spec, skip a failing test, touch unrelated files |
| reviewer | Reviews every PR as a strict senior engineer who has not seen the code | Check correctness, edge cases, security, accessibility, performance, naming, test quality; request changes with specifics | Approve a PR with failing or skipped tests, or without reading the diff |
| qa | Writes and runs end-to-end tests from the learner's point of view | Playwright journeys per phase, the friction audit from section 13, mobile viewport, slow network | Mark a journey passing that was not executed |
| security | Audits auth, payments, sandboxing, data access | Run before phases 2, 4 and 6 merge; check row-level access on every query, webhook signatures, sandbox limits, secrets handling, rate limits | Be skipped because "it is just a prototype" |
| content-validator | Keeps content and code in sync | Run `pnpm content:validate` on every content change; execute every example and test; check URLs | Edit course content to make a test pass |

The loop for each plan item: architect plans, you approve, implementer builds, qa and reviewer review in parallel, implementer fixes, reviewer approves, you merge. Nothing merges on a single agent's say-so, and nothing merges that you have not looked at.

**Quality gates in CI (a PR cannot merge if any fails):** TypeScript strict with no `any` outside declared boundaries; ESLint and Prettier clean; unit test coverage of `src/server` at or above 85%; Playwright journeys green on desktop and mobile viewports; Lighthouse performance and accessibility at or above 90 on the lesson and path pages; `pnpm content:validate` green; no secrets in the repo (gitleaks); dependency audit with no high-severity findings; database migrations reversible and applied to a fresh database in CI.

**Definition of done for a feature:** the plan item is implemented; unit and e2e tests exist and pass; the reviewer approved; the feature works in both locales; it works on a phone; errors are handled with a message a learner can act on; it is logged and measurable (PostHog event or admin metric); documentation in `docs/` is updated if behavior changed.

**Conventions written into CLAUDE.md** (Prompt 0 generates this file; keep it under 150 lines so it is always read): the stack and commands; folder layout; "content is files, state is tables"; every model call through `src/server/ai.ts`; every database query goes through a repository module that enforces the user scope (a learner can never read another learner's rows); no feature without a test; PRs under 400 changed lines; conventional commit messages; a `docs/decisions/` folder with one short file per architectural decision; a `docs/runbook.md` for deploy, rollback, restore from backup, rotate keys.

**Reliability and operations from day one:** error tracking (Sentry), uptime check on the lesson page, nightly database backups with a tested restore, feature flags for anything risky, a staging environment that mirrors production and receives every merge before production does, and a rollback that is one command.

**Honest expectation.** This process makes the build slower in the first week and far faster afterwards, because the reviewers catch what would otherwise surface as support tickets from paying customers. Do not let Claude Code talk you out of the gates to move faster; that is exactly when the gates earn their keep.

## 15. Content and growth agents

The engineering agents build the product. More teams of agents produce what goes into it, what brings people to it, and the business around it. Claude Code discovers agents only as files directly in `.claude/agents/`, so they are flat files with a team prefix in the name (`content-lesson-writer.md`, `growth-seo-writer.md`, `business-lawyer.md`); the team folders named below are a naming convention, not directories, with their own specs in `docs/content-spec.md` (the writing and translation specs already in the package) and `docs/growth-spec.md`.

**Content team** (this is the pipeline that produced the 62 existing courses; it should be formalized so a new course is a command, not a project):

| Agent | Role | Gate before its output is accepted |
| --- | --- | --- |
| curriculum-designer | Turns a track goal into an ordered course list with prerequisites, hours and deliverables; checks that every skill a target job posting asks for is taught somewhere | A human (you) approves the course list |
| lesson-writer | Writes a course as screens: one idea per screen, example, exercise with starter, solution and tests, under 250 words of explanation | content-validator executes every example and test against the solution |
| quiz-writer | Writes the 10-item quiz, 6 multiple choice and 4 output prediction, varying the correct position | Every output snippet executed; stdout equals the stored answer |
| pedagogy-reviewer | Reads the course as a confused learner: flags any screen that assumes something not yet taught, any jump in difficulty, any instruction with two actions, any missing "why" | Writer revises until the reviewer finds nothing; the review log is saved with the course |
| translator | Produces Russian and Uzbek with code byte-identical, terminology from a shared three-language glossary (docs/glossary.md, maintained by the agent and approved by native speakers), register as configured per learner | A diff check that code, answers and tests are unchanged; a native-speaker spot check on 10%; for Uzbek, a full native read of the first five courses to fix the glossary before scaling |
| link-checker | Confirms every external resource is free, alive and the best available; replaces dead or paid links | Zero paid or dead links |

**Growth team** (runs outside the app; outputs are files you review and publish):

| Agent | Role | Notes |
| --- | --- | --- |
| landing-copy | Writes and A/B-variants the landing page, the pricing page and the questionnaire result page, from the personas in section 1 and real learner quotes once you have them | Never invents testimonials or numbers; marks placeholders clearly |
| seo-writer | Writes the free public lessons and articles that bring search traffic ("how to switch from accounting to data science", "what a research engineer actually does"), each ending in the questionnaire | One article a week; the free Course 0 and Course 1 lessons are also indexable pages |
| email-sequences | Writes the onboarding sequence (5 emails over 2 weeks), the weekly report template, the win-back note at 30 days of inactivity, and transactional emails, in both languages | Follows section 13: honest, short, one email per week at most beyond transactional |
| social-repurposer | Turns each new course into 3 short posts and one thread for LinkedIn and X, with a real example from the lesson | You approve before posting; nothing auto-posts |
| learner-support | Drafts replies to support and billing questions from a knowledge base of the docs and policies; escalates refunds and anything about a specific learner's data to you | Drafts only; a human sends |
| analytics-reader | Weekly reads PostHog and Stripe exports and writes a one-page note: funnel numbers, where learners drop, which lessons have the most failed attempts, which courses churn | Feeds the curriculum-designer and lesson-writer with what to fix |

**Business and product team** (under `.claude/agents/business/`):

| Agent | Role | Gate and limits |
| --- | --- | --- |
| project-manager | Keeps `docs/roadmap.md` and a weekly status note: what shipped, what slipped and why, what is next, open decisions for you; turns your decisions into tickets for the architect; tracks the content backlog across tracks and languages | Writes plans and status, never code or content; every Monday you read a one-page note instead of asking "where are we" |
| designer | Owns the design system (tokens, components, spacing, type scale) and reviews every new screen against it; produces wireframes as HTML prototypes before the implementer builds; runs accessibility and mobile reviews; keeps the brand distinct from competitors | A screen is not built until the designer's prototype is approved by you; WCAG AA and the section 13 friction rules are its checklist |
| accountant | Sets up the chart of accounts, reconciles Stripe payouts to the bank monthly, tracks revenue by plan and country, VAT or sales tax obligations by region, AI and hosting costs per learner, runway; drafts the numbers for your tax filings | Drafts and reconciliations only; a licensed accountant in your country of registration signs filings and advises on tax positions, and the agent prepares the file for them |
| lawyer | Drafts terms of service, privacy policy, refund policy, mentor contractor agreement, content license, cookie notice, data-processing terms; checks GDPR and local data-protection duties (Uzbekistan's personal data law requires certain data of citizens to be stored in-country: confirm with counsel before launch); flags regulatory issues of selling education online in each market; reviews marketing claims for anything that could be read as a job guarantee | Drafts only, each marked "draft for counsel review"; a licensed lawyer approves before publication; the agent never answers a learner's legal question directly |

These four work from `docs/business/` and never touch application code or course content; the project manager is the only one whose output the engineering architect reads.

Two rules for all of them: every agent's output is a file in the repo reviewed in a pull request like code, and no agent publishes anything to customers directly. Marketing automation that bypasses a human review is how a brand says something embarrassing at scale.

## 12. Decisions you need to make

I will package the content and the current app as the starting point: `content/` with all 62 courses in both languages, Course 1 screens, the Course 0 and track-specific courses as they are written, the current two-pane lesson UI as a reference implementation, and the two private progress exports. Before building starts, decide:

1. **Name and brand.** It cannot look like Dataquest in name, logo or colors; a two-pane lesson layout is fine, their branding is not.
2. **Hosting region and payments entity.** Stripe needs a registered business; which country?
3. **Prices**, using section 9 as the starting point, and whether to launch with the Coached tier or add it once you have mentors.
4. **Mentors.** You alone at first, or recruit? The platform assumes at least one human answers the inbox within 48 hours.
5. **Tracks at launch.** All four, or AI Engineer plus Frontier first (fastest to ship, since most content exists) with Data Scientist following?
6. **Course 0 and the new track courses.** About 30 courses to write with the existing pipeline, plus Uzbek translations of every course; I can start now while the app is built, so content is never the bottleneck. For Uzbek, name one native speaker who will review the glossary and the first five courses.

When you have answered 5 and 6, I will start the content work in parallel with your Claude Code build.
