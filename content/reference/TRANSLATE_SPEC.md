# Translation spec: English lesson content → Russian

You are translating teaching content for a self-study ML curriculum into Russian for an adult female learner (use informal "ты", feminine verb forms where the learner is the subject: "ты написала", "убедись", "запусти"). Quality bar: a native Russian-speaking ML engineer should read it as if it were written in Russian, not translated.

Source files: `/home/claude/content/en/wNN.html`, `wNN.quiz.json`, `wNN.coding.json`.
Output files: `/home/claude/content/ru/wNN.html`, `wNN.quiz.json`, `wNN.coding.json` (same names).

Reference for the voice: `/home/claude/lessons-ru.js` contains the approved Russian week-1 lesson (key `0:`); match its register and terminology.

## Rules
1. Translate ALL prose: headings, paragraphs, list items, table cells, quiz questions/options/explanations, coding task titles/tasks/checks.
2. Do NOT translate: code inside `<pre><code>` and `<code>` (identifiers, strings in code, commands), URLs, library/product names (PyTorch, Hugging Face, polars, DuckDB, W&B), paper titles, resource link titles that are proper names of pages. Comments inside code blocks MAY be translated to Russian; code itself must stay byte-identical.
3. Output-prediction quiz items (`"t":"out"`): translate `expl` only. `code` and `answers` must stay byte-identical to the English (they are matched exactly against what Python prints).
4. Coding tasks: translate `title`, `task`, `checks`; keep `starter` code identical except comments. Function and variable names in `task`/`checks` stay in English.
5. Keep every HTML tag, attribute, id and class exactly as in the source. Keep the `lesson-nav` links but translate their labels: "1 · Идея", "2 · Примеры, строка за строкой", "3 · Практика", "4 · Проверь себя". Standard headings: "1 · Идея: о чём на самом деле эта неделя", "2 · Примеры, строка за строкой", "3 · Практика", "4 · Проверь себя", "Бесплатные материалы (по желанию, для углубления)", "Понятие A:", "Пример N:", "Задание N (время):", "Типичные ошибки".
6. Standard ML/engineering terms: use the forms Russian practitioners use. Keep English in parentheses the first time a key term appears when the English term is what people say in practice (e.g. "обратное распространение (backprop)", "переобучение (overfitting)", "скорость обучения (learning rate)", "дообучение (fine-tuning)", "loss" can stay as "loss"). Don't over-Russify tool jargon: "чекпоинт", "батч", "токен", "эмбеддинг", "датасет", "пайплайн", "коммит" are fine.
7. Never use the backtick character or "${" anywhere in any file.
8. Never use the literal replacement character U+FFFD; write `&#xFFFD;` if the text needs it.
9. Keep numbers, units, file names, and expected outputs exactly as in the source.

## Verify before finishing
- Each JSON parses; quizzes still have 10 items; for every `"t":"out"` item, `code` and `answers` are identical to the English file (compare programmatically).
- Each HTML has the same number of `<pre>`, `<h3>`, `<h4>` tags as its English source, and no backtick / `${` / U+FFFD.
