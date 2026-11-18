# Lesson writing spec (Frontier Track)

You are writing one week's teaching content for a self-study curriculum that takes a learner from "Python 5/10, strong SQL" to a research-engineer interview at a frontier AI lab. The learner is an adult, smart, motivated, but NOT yet fluent in ML. Lessons are the textbook; external links are optional extras.

Read these three files first, they are the approved standard you must match:
- `/home/claude/content/EXEMPLAR_week1_en.html` — the lesson format (structure, depth, tone, line-by-line code explanation)
- `/home/claude/content/EXEMPLAR_week1_quiz.js` — the quiz format (10 items: 6 multiple choice + 4 "predict the output")
- `/home/claude/content/EXEMPLAR_week1_coding.js` — the live-coding task format
- `/home/claude/content/curriculum.json` — every week's title, goal, checklist items and resource links. Your lesson must teach exactly what that week's items cover, so the learner can then do the items.

## Output: three files per week, into `/home/claude/content/en/`

`wNN.html` (NN = two-digit week number, e.g. w02), `wNN.quiz.json`, `wNN.coding.json`.

### wNN.html — the lesson
HTML fragment (no <html>/<body>), same structure as the exemplar, in this order:
1. `<div class="lesson-nav">` with four anchor links (ids: idea, examples, practice, check).
2. `<h3 id="idea">1 · The idea: ...</h3>` — plain-language explanation FIRST. For each concept: the problem it solves, the idea in simple words, an everyday analogy, then the precise statement. Use `<h4>Concept A: ...</h4>` subsections. No code here except tiny inline mentions. Do not oversimplify (keep the real terms and the real mechanism), but never assume knowledge the learner hasn't been given in earlier weeks.
3. `<h3 id="examples">2 · Examples, explained line by line</h3>` — 5–8 short, runnable code examples under `<h4>Example N: ...</h4>`. After EVERY code block, a `<ul>` with one bullet per line or per logical line explaining what it does and WHY it is there. State the expected output or behavior. Code must be correct, modern (Python 3.11+, current PyTorch/HF APIs), and small enough to type.
4. `<h3 id="practice">3 · Practice</h3>` — 4–5 tasks under `<h4>Task N (time estimate): ...</h4>`, increasing difficulty, each with a hint and the expected result so the learner knows when it's right. The last big task is the week's main deliverable from curriculum.json.
5. `<h3 id="check">4 · Check yourself</h3>` — 5 questions to answer in own words.
6. `<h3>Free resources (optional, for going deeper)</h3>` — ONLY free resources (official docs, arXiv, free books, YouTube, free courses). NEVER a paid book, course or site. Use the week's resources from curriculum.json where they are free; drop any that aren't.
Length: 2,500–4,000 words. Use `<code>`, `<pre><code>`, `<table>` as in the exemplar. Escape `<` and `>` inside code as `&lt;` `&gt;`. Do NOT use the backtick character anywhere in the file (it breaks the JS embedding); write "backtick" if you must mention it. Do not use `${`.

### wNN.quiz.json — the quiz
A JSON array of exactly 10 items. 6 multiple-choice items as arrays `[question, [4 options], correctIndex, explanation]` and 4 output-prediction items as objects `{"t":"out","code":"...python...","answers":["exact expected stdout"],"expl":"why"}`. Output-prediction code must be short (≤12 lines), deterministic, runnable with only the standard library (or numpy/torch ONLY if the week is about them, and then the output must still be deterministic, e.g. shapes, dtypes, integer results — never floats that depend on random init). Questions must test understanding of THIS week's lesson, including things covered in the examples. Write the correct option in varying positions. Explanations one or two sentences.

### wNN.coding.json — live coding tasks
A JSON array of 3–4 objects `{"title":"...","task":"precise instructions, 2–4 sentences","starter":"python skeleton with ... placeholders","checks":"the concrete inputs and expected outputs a grader uses, plus constraints like 'must use yield'"}`. Tasks should be small functions (10–40 lines) that exercise the week's skills and are checkable by reading the code. For GPU/ML weeks, design tasks that are checkable without a GPU (shapes, pure-Python logic, small tensors on CPU, implementing a formula).

## Tone and style
- Address the reader as "you". Direct, warm, concrete. Short sentences. No filler, no "in this section we will".
- Every claim about how something works must be correct. If a detail is version-dependent, say so.
- Explain WHY before HOW. Then show. Then make them do it.
- Avoid: em-dash asides, "it's worth noting", "simply", "just", marketing language.

## Verify before finishing
- Open each JSON file with a JSON parser (python -c "import json; json.load(open(...))") and fix any error.
- Mentally run every output-prediction snippet and confirm the answer string is exactly what Python prints.
- grep each .html for a backtick and for "${" and remove them.
