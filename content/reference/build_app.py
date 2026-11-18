"""Build the Dataquest-style app page for a language. Usage: python3 build_app.py en|ru
Inputs: scratch data_<lang>.js (PHASES/W/CODING), lessons-<lang>.js, screens-<lang>.js
Output: frontier-track[-ru].html + data-<lang>.js
"""
import sys, re, json
LANG = sys.argv[1]
SP = "/tmp/claude-0/-home-claude/9f226c36-aa44-58fd-8d0a-ce53ca9c5498/scratchpad/"
data = open(SP + f"data_{LANG}.js", encoding="utf-8").read()
open(f"data-{LANG}.js", "w", encoding="utf-8").write(data)

S = {
"en": dict(title="Frontier Track", lang="en", path="Learning path", parts="Parts", course="Course", courses="courses", screens="lessons", screen="Lesson",
  project="Guided project", quiz="Quiz", practice="Practice problems", reference="Full lesson text", progress="Progress", weeks="weeks",
  start="Start", cont="Continue", review="Review", locked="Locked", locked_msg="Finish the previous course and pass its quiz to unlock this one.",
  prev="Previous", next="Next", submit="Submit answer", checking="Checking your code…", correct="Correct", incorrect="Not yet", error="Did not run",
  output="Output of the checks", hint="Hint", show_sol="Show solution", hide_sol="Hide solution", solution="One correct solution", attempt="Attempt",
  mark_done="Mark as read and continue", done="Completed", instructions="Instructions", example="Example", expected="Expected output",
  console_empty="Submit your code to see the result here.", na="Code checking works when this page is opened on claude.ai while signed in. You can still solve the exercise locally and continue.",
  denied="Code checking was not allowed for this page. You can enable it from the page's permissions menu.", rate="Too many checks in a short time; wait a minute and try again.", fail="Couldn't check right now; try again in a moment.",
  deliverables="Deliverables", project_intro="The week's real work. Check each item off when it is done and public.", quiz_intro="questions. Pass mark", unlocks="Passing unlocks the next course.",
  take_quiz="Take the quiz", retake="Retake quiz", submit_quiz="Submit answers", cancel="Cancel", passed="Passed", notyet="Not yet", again="Try again", reshuffle="Re-read the explanations, then retake. Questions reshuffle.",
  outq="What does this code print?", type_out="Type the exact output", your="Your answer", quiz_locked="Finish every lesson and the guided project first.",
  test_out="Already know this course? Take the quiz to test out.", testout_note="Passing marks every lesson and deliverable in this course as done.",
  sync_local="Progress saved in this browser", sync_ok="Progress synced to your account", sync_fail="Saved in this browser (sync failed)",
  home="Path", screens_pending="The step-by-step lessons for this course are being prepared. Use the full lesson text below in the meantime.", lesson_of="of",
  rhythm=["10–15 hours a week", "Build · read · publish", "GPU budget $100–300 / month", "Ship something public every month"],
  prompt="You are a strict but kind Python tutor checking a learner's solution to one small exercise. Mentally execute the code against the checks. Compare with the reference solution for intent, but accept any correct approach. Do not reveal the reference solution. Reply with only JSON: {\"verdict\":\"correct\"|\"incorrect\"|\"error\", \"output\":\"what the checks would show when run (returned values or the exception), as short text\", \"feedback\":\"2-4 sentences in simple words: what is right, what is wrong and why; if correct, one sentence on code quality\", \"hint\":\"one concrete hint toward fixing it without giving the solution; empty string if correct\"}. Use 'error' only if the code would not run at all. Answer in English.",
  cprompt="You are a strict but kind Python tutor checking a learner's solution. Mentally execute the code against the checks. Do not reveal a full solution. Reply with only JSON: {\"verdict\":\"correct\"|\"incorrect\"|\"error\", \"output\":\"what the checks would show when run, as short text\", \"feedback\":\"2-4 sentences: what is right, what is wrong and why, in simple words\", \"hint\":\"one concrete hint toward fixing it without giving the solution; empty string if correct\"}. Use 'error' only if the code would not even run. Answer in English.",
  footer="Dates assume a Monday start on 26 Oct 2026 and 10–15 hours a week; they are targets, not deadlines. All linked resources are free.",
  weeks_label="Week", desc="Week-by-week path from Python basics to a research-engineer interview at a frontier AI lab."),
"ru": dict(title="Frontier Track", lang="ru", path="Учебный путь", parts="Части", course="Курс", courses="курсов", screens="уроков", screen="Урок",
  project="Проект недели", quiz="Тест", practice="Задачи для практики", reference="Полный текст урока", progress="Прогресс", weeks="недель",
  start="Начать", cont="Продолжить", review="Повторить", locked="Закрыто", locked_msg="Заверши предыдущий курс и сдай его тест, чтобы открыть этот.",
  prev="Назад", next="Дальше", submit="Отправить ответ", checking="Проверяю твой код…", correct="Верно", incorrect="Пока нет", error="Не запустилось",
  output="Вывод проверок", hint="Подсказка", show_sol="Показать решение", hide_sol="Скрыть решение", solution="Одно из верных решений", attempt="Попытка",
  mark_done="Прочитано, продолжить", done="Готово", instructions="Инструкции", example="Пример", expected="Ожидаемый вывод",
  console_empty="Отправь код, чтобы увидеть результат здесь.", na="Проверка кода работает, когда страница открыта на claude.ai с входом в аккаунт. Ты всё равно можешь решить задачу локально и продолжить.",
  denied="Проверка кода не разрешена для этой страницы. Включить можно в меню разрешений страницы.", rate="Слишком много проверок за короткое время; подожди минуту.", fail="Не удалось проверить сейчас; попробуй через минуту.",
  deliverables="Результаты", project_intro="Настоящая работа недели. Отмечай каждый пункт, когда он сделан и опубликован.", quiz_intro="вопросов. Проходной балл", unlocks="Сдача открывает следующий курс.",
  take_quiz="Сдать тест", retake="Пересдать тест", submit_quiz="Отправить ответы", cancel="Отмена", passed="Сдано", notyet="Пока нет", again="Попробовать ещё", reshuffle="Перечитай пояснения и пересдай. Вопросы перемешиваются.",
  outq="Что напечатает этот код?", type_out="Напиши точный вывод", your="Твой ответ", quiz_locked="Сначала пройди все уроки и проект недели.",
  test_out="Уже знаешь этот курс? Сдай тест досрочно.", testout_note="Сдача отмечает все уроки и результаты этого курса как выполненные.",
  sync_local="Прогресс сохраняется в этом браузере", sync_ok="Прогресс синхронизирован с аккаунтом", sync_fail="Сохранено в браузере (синхронизация не удалась)",
  home="Путь", screens_pending="Пошаговые уроки этого курса готовятся. Пока используй полный текст урока ниже.", lesson_of="из",
  rhythm=["10–15 часов в неделю", "Делать · читать · публиковать", "Бюджет GPU $100–300 / месяц", "Публиковать что-то каждый месяц"],
  prompt="Ты строгий, но доброжелательный репетитор по Python, проверяющий решение ученицы на одно небольшое упражнение. Мысленно выполни код на проверках. Сравни с эталонным решением по смыслу, но принимай любой верный подход. Не раскрывай эталонное решение. Ответь только JSON: {\"verdict\":\"correct\"|\"incorrect\"|\"error\", \"output\":\"что покажут проверки при запуске (возвращённые значения или исключение), коротким текстом\", \"feedback\":\"2-4 предложения простыми словами: что верно, что неверно и почему; если верно, одно предложение о качестве кода\", \"hint\":\"одна конкретная подсказка к исправлению без раскрытия решения; пустая строка, если верно\"}. 'error' только если код вообще не запустится. Отвечай по-русски.",
  cprompt="Ты строгий, но доброжелательный репетитор по Python, проверяющий решение ученицы. Мысленно выполни код на проверках. Не раскрывай полное решение. Ответь только JSON: {\"verdict\":\"correct\"|\"incorrect\"|\"error\", \"output\":\"что покажут проверки при запуске, коротким текстом\", \"feedback\":\"2-4 предложения: что верно, что неверно и почему, простыми словами\", \"hint\":\"одна конкретная подсказка без раскрытия решения; пустая строка, если верно\"}. 'error' только если код вообще не запустится. Отвечай по-русски.",
  footer="Даты рассчитаны от понедельника 26 октября 2026 при 10–15 часах в неделю; это ориентиры, а не дедлайны. Все ссылки ведут на бесплатные материалы.",
  weeks_label="Неделя", desc="Понедельный путь от основ Python до собеседования на research engineer во frontier-лаборатории."),
}[LANG]

STATE_KEY = "frontier-track-v1" if LANG == "en" else "frontier-track-ru-v1"
suffix = "" if LANG == "en" else "-ru"
page_title = "Frontier Track" if LANG == "en" else "Frontier Track RU"

html = r'''<title>__TITLE__</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Source+Sans+3:wght@400;600;700&family=JetBrains+Mono:wght@400;500&display=swap">
<style>
/* Layout: a learning app. Path → course → lesson. Lesson = two panes: instruction left, editor + console right. Calm white, one green accent. */
:root{
  --bg:#f7f8f8; --panel:#ffffff; --fg:#1f2428; --muted:#5f6b72; --line:#e3e7ea; --line2:#cfd6da;
  --accent:#0f8a5f; --accent-ink:#ffffff; --accent-soft:#e6f4ee; --ok:#0f8a5f; --ok-bg:#e6f4ee; --warn:#b4541a; --warn-bg:#fbeee4; --lock:#9aa5ab;
  --editor:#f3f5f6; --console:#1f2428; --console-fg:#e8edf0;
  --body:"Source Sans 3",system-ui,-apple-system,"Segoe UI",sans-serif; --mono:"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace;
}
@media (prefers-color-scheme: dark){ :root:not([data-theme="light"]){
  --bg:#121618; --panel:#1a2024; --fg:#e8edf0; --muted:#98a4ab; --line:#2a3338; --line2:#36424a;
  --accent:#3fbf8f; --accent-ink:#0f1a15; --accent-soft:#17302a; --ok:#3fbf8f; --ok-bg:#17302a; --warn:#f0a06a; --warn-bg:#3a2415; --lock:#5c6a72;
  --editor:#141a1d; --console:#0d1113; --console-fg:#dfe6ea; color-scheme:dark } }
:root[data-theme="dark"]{
  --bg:#121618; --panel:#1a2024; --fg:#e8edf0; --muted:#98a4ab; --line:#2a3338; --line2:#36424a;
  --accent:#3fbf8f; --accent-ink:#0f1a15; --accent-soft:#17302a; --ok:#3fbf8f; --ok-bg:#17302a; --warn:#f0a06a; --warn-bg:#3a2415; --lock:#5c6a72;
  --editor:#141a1d; --console:#0d1113; --console-fg:#dfe6ea; color-scheme:dark }
*{box-sizing:border-box}
html,body{height:100%}
body{background:var(--bg);color:var(--fg);font-family:var(--body);font-size:16px;line-height:1.55;margin:0}
a{color:var(--accent)} a:hover{text-decoration:underline}
button{font:inherit;cursor:pointer}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
h1,h2,h3,h4{margin:0;font-weight:700;letter-spacing:-.01em;text-wrap:balance}
code{font-family:var(--mono);font-size:.9em;background:color-mix(in srgb,var(--fg) 7%,transparent);padding:1px 5px;border-radius:4px}
pre{background:var(--editor);border:1px solid var(--line);border-radius:8px;padding:12px 14px;overflow-x:auto;font-family:var(--mono);font-size:13.5px;line-height:1.55;margin:10px 0}
pre code{background:none;padding:0;font-size:inherit}
.mono{font-family:var(--mono);font-variant-numeric:tabular-nums}
.eyebrow{font-family:var(--mono);font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.topbar{position:sticky;top:env(safe-area-inset-top,0px);z-index:5;background:var(--panel);border-bottom:1px solid var(--line);padding-block:10px;padding-left:max(16px,env(safe-area-inset-left,0px));padding-right:max(16px,env(safe-area-inset-right,0px))}
body::before{content:"";position:fixed;inset:0 0 auto;height:env(safe-area-inset-top,0px);z-index:10;background:var(--panel)}
.topin{max-width:1240px;margin:0 auto;display:flex;align-items:center;gap:14px;flex-wrap:wrap}
.brand{font-weight:700;font-size:17px;text-decoration:none;color:var(--fg);display:flex;align-items:center;gap:8px}
.brand i{display:inline-block;width:10px;height:10px;border-radius:2px;background:var(--accent)}
.crumbs{display:flex;gap:6px;align-items:center;color:var(--muted);font-size:14px;flex-wrap:wrap;min-width:0}
.crumbs a{color:var(--muted);text-decoration:none} .crumbs a:hover{color:var(--fg)}
.crumbs b{color:var(--fg);font-weight:600}
.topright{margin-left:auto;display:flex;align-items:center;gap:12px;font-size:13px;color:var(--muted)}
.pbar{width:140px;height:6px;background:var(--line);border-radius:3px;overflow:hidden}
.pbar i{display:block;height:100%;background:var(--accent);width:0;transition:width .3s}
.wrap{max-width:1240px;margin:0 auto;padding-block:22px 56px;padding-left:max(16px,env(safe-area-inset-left,0px));padding-right:max(16px,env(safe-area-inset-right,0px))}
.narrow{max-width:860px}
.btn{padding:9px 16px;border-radius:6px;border:1px solid var(--line2);background:var(--panel);color:var(--fg);font-weight:600;font-size:14.5px;text-decoration:none;display:inline-flex;align-items:center;gap:6px}
.btn.primary{background:var(--accent);color:var(--accent-ink);border-color:transparent}
.btn.ghost{border-color:transparent;color:var(--muted)}
.btn:disabled{opacity:.45;cursor:not-allowed}
.hint{font-size:13.5px;color:var(--muted)}

/* ---- path ---- */
.hero{padding:10px 0 26px}
.hero h1{font-size:34px;margin-bottom:6px}
.hero p{color:var(--muted);margin:0;max-width:62ch}
.stats{display:flex;gap:18px;flex-wrap:wrap;margin-top:14px;font-size:14px;color:var(--muted)}
.stats b{color:var(--fg);font-size:18px;display:block;font-variant-numeric:tabular-nums}
.part{margin-top:28px}
.part-h{display:flex;justify-content:space-between;align-items:baseline;gap:12px;flex-wrap:wrap;padding-bottom:10px;border-bottom:1px solid var(--line);margin-bottom:12px}
.part-h h2{font-size:20px} .part-h .meta{font-size:13px;color:var(--muted)}
.part p.blurb{color:var(--muted);margin:0 0 14px;max-width:70ch}
.courses{display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:12px}
.ccard{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:14px 16px;text-decoration:none;color:var(--fg);display:flex;flex-direction:column;gap:8px;min-width:0}
.ccard:hover{border-color:var(--line2);text-decoration:none}
.ccard.locked{opacity:.6}
.ccard .n{font-family:var(--mono);font-size:11px;color:var(--muted)}
.ccard h3{font-size:16px;font-weight:600}
.ccard .g{font-size:13.5px;color:var(--muted);overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.ccard .foot{display:flex;justify-content:space-between;align-items:center;font-size:12.5px;color:var(--muted);margin-top:auto}
.ccard .pbar{width:90px}
.chip{display:inline-block;font-family:var(--mono);font-size:11px;padding:2px 8px;border-radius:999px;border:1px solid var(--line);color:var(--muted)}
.chip.ok{color:var(--ok);background:var(--ok-bg);border-color:transparent}
.chip.acc{color:var(--accent);border-color:var(--accent)}
.chip.proj{color:var(--accent)}

/* ---- course ---- */
.chead{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;align-items:flex-start;margin-bottom:18px}
.chead h1{font-size:28px}
.chead .dates{font-family:var(--mono);font-size:12px;color:var(--muted);margin-top:4px}
.chead p{color:var(--muted);margin:10px 0 0;max-width:68ch}
.steps{display:flex;flex-direction:column;gap:6px;margin-top:8px}
.step{display:grid;grid-template-columns:34px 1fr auto;gap:12px;align-items:center;padding:12px 14px;border:1px solid var(--line);border-radius:8px;background:var(--panel);text-decoration:none;color:var(--fg)}
.step:hover{border-color:var(--line2)}
.step .num{width:28px;height:28px;border-radius:50%;border:1px solid var(--line2);display:grid;place-items:center;font-family:var(--mono);font-size:12px;color:var(--muted)}
.step.done .num{background:var(--ok-bg);border-color:transparent;color:var(--ok)}
.step .t{font-weight:600;font-size:15.5px}
.step .k{font-size:12.5px;color:var(--muted)}
.step .st{font-size:12.5px;color:var(--muted);font-family:var(--mono)}
.step.done .st{color:var(--ok)}
.sect{margin-top:28px}
.sect h2{font-size:17px;margin-bottom:8px;display:flex;align-items:center;gap:10px}
.rhythm{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px;margin-top:14px}
.rhythm div{padding:8px 10px;border:1px solid var(--line);border-radius:6px;font-size:13px;color:var(--muted);background:var(--panel)}

/* ---- lesson (two panes) ---- */
.lesson-wrap{max-width:1400px;margin:0 auto;padding-block:0 0;padding-left:max(0px,env(safe-area-inset-left,0px));padding-right:max(0px,env(safe-area-inset-right,0px))}
.panes{display:grid;grid-template-columns:minmax(0,46fr) minmax(0,54fr);min-height:calc(100vh - 120px)}
@media (max-width:900px){.panes{grid-template-columns:1fr;min-height:0}}
.pane{min-width:0;padding:24px max(16px,env(safe-area-inset-left,0px)) 28px max(16px,env(safe-area-inset-left,0px))}
.pane.left{background:var(--panel);border-right:1px solid var(--line)}
@media (max-width:900px){.pane.left{border-right:0;border-bottom:1px solid var(--line)}}
.pane.left h1{font-size:24px;margin-bottom:12px}
.pane.left p,.pane.left li{max-width:60ch;font-size:16px}
.pane.left ol,.pane.left ul{padding-left:22px}
.pane.left li{margin:4px 0}
.inst{border-left:3px solid var(--accent);padding:4px 0 4px 14px;margin-top:22px}
.inst .eyebrow{color:var(--accent);margin-bottom:4px}
.inst ol{margin:6px 0 0}
.inst li{font-size:15.5px}
.pane.right{background:var(--bg)}
.editor-h{display:flex;justify-content:space-between;align-items:center;font-family:var(--mono);font-size:12px;color:var(--muted);margin-bottom:6px}
.codebox{width:100%;font-family:var(--mono);font-size:13.5px;line-height:1.55;padding:12px 14px;border:1px solid var(--line2);border-radius:8px;background:var(--editor);color:var(--fg);resize:vertical;min-height:300px;tab-size:4}
.runbar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:10px 0}
.console{background:var(--console);color:var(--console-fg);border-radius:8px;padding:12px 14px;font-family:var(--mono);font-size:13px;line-height:1.55;min-height:110px;white-space:pre-wrap;overflow-x:auto}
.console .lbl{color:#8fb7a6;font-size:11px;letter-spacing:.08em;text-transform:uppercase}
.console .ok{color:#6fe3b2} .console .bad{color:#ffb38a} .console .dim{color:#9fb0b8}
.feedback{margin-top:12px;padding:12px 14px;border-radius:8px;border:1px solid var(--line);background:var(--panel);font-size:15px}
.feedback.pass{border-color:var(--ok);background:var(--ok-bg)} .feedback.fail{border-color:var(--warn)}
.feedback b.v{display:block;margin-bottom:4px}
.feedback .h{margin-top:8px;padding-top:8px;border-top:1px dashed var(--line);color:var(--muted);font-size:14.5px}
.reading{padding:18px;border:1px dashed var(--line2);border-radius:8px;color:var(--muted);font-size:15px;background:var(--panel)}
.botbar{position:sticky;bottom:0;background:var(--panel);border-top:1px solid var(--line);padding-block:10px;padding-left:max(16px,env(safe-area-inset-left,0px));padding-right:max(16px,env(safe-area-inset-right,0px))}
.botin{max-width:1400px;margin:0 auto;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}
.dots{display:flex;gap:4px;flex-wrap:wrap}
.dot{width:22px;height:22px;border-radius:50%;border:1px solid var(--line2);background:none;color:var(--muted);font-family:var(--mono);font-size:10px;display:grid;place-items:center;padding:0;text-decoration:none}
.dot.on{border-color:var(--accent);color:var(--accent);font-weight:600}
.dot.done{background:var(--ok-bg);border-color:transparent;color:var(--ok)}

/* ---- quiz / project ---- */
.q{margin-top:18px;padding:14px 16px;border:1px solid var(--line);border-radius:8px;background:var(--panel)}
.q .qt{font-weight:600;margin-bottom:8px}
.opts{display:flex;flex-direction:column;gap:6px}
.opt{display:flex;gap:10px;align-items:flex-start;padding:9px 12px;border:1px solid var(--line);border-radius:6px;background:none;color:var(--fg);text-align:left;width:100%}
.opt:hover{border-color:var(--accent)}
.opt.sel{border-color:var(--accent);background:var(--accent-soft)}
.opt.right{border-color:var(--ok);background:var(--ok-bg)} .opt.wrong{border-color:var(--warn);background:var(--warn-bg)}
.opt .k{font-family:var(--mono);font-size:12px;color:var(--muted);min-width:14px}
.expl{font-size:14.5px;color:var(--muted);margin-top:8px;padding-left:10px;border-left:2px solid var(--line)}
.outbox{width:100%;font-family:var(--mono);font-size:13.5px;line-height:1.5;padding:10px 12px;border:1px solid var(--line2);border-radius:6px;background:var(--editor);color:var(--fg);resize:vertical}
.outbox.right{border-color:var(--ok);background:var(--ok-bg)} .outbox.wrong{border-color:var(--warn);background:var(--warn-bg)}
.result{margin-top:14px;padding:12px 14px;border-radius:8px;font-weight:600}
.result.pass{background:var(--ok-bg);color:var(--ok)} .result.fail{background:var(--warn-bg);color:var(--warn)}
.items{list-style:none;padding:0;margin:12px 0 0;display:flex;flex-direction:column;gap:8px}
.item{display:grid;grid-template-columns:22px minmax(0,1fr);gap:12px;align-items:start;padding:12px 14px;border:1px solid var(--line);border-radius:8px;background:var(--panel)}
.item.checked{background:var(--ok-bg);border-color:transparent}
.item input{width:18px;height:18px;margin:3px 0 0;accent-color:var(--ok)}
.item .ttl{font-weight:600} .item .note{color:var(--muted);font-size:14.5px;margin-top:2px;max-width:70ch}
.item .res{font-size:13.5px;margin-top:4px;display:flex;flex-wrap:wrap;gap:6px 14px}
.kind{font-family:var(--mono);font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin-right:6px}
.tabs{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}
.tab{font-size:12px;font-family:var(--mono);padding:4px 10px;border-radius:999px;border:1px solid var(--line);background:none;color:var(--muted)}
.tab.on{border-color:var(--accent);color:var(--accent)}
.lesson-ref{margin-top:10px}
.lesson-ref h3{font-size:16px;font-weight:600;margin:20px 0 8px}
.lesson-ref h4{font-size:15px;font-weight:600;margin:16px 0 6px}
.lesson-ref p,.lesson-ref li{max-width:72ch}
.lesson-ref table{border-collapse:collapse;font-size:14px;margin:10px 0;display:block;overflow-x:auto;max-width:100%}
.lesson-ref th,.lesson-ref td{border:1px solid var(--line);padding:6px 10px;text-align:left;vertical-align:top}
.lesson-ref .lesson-nav{display:none}
footer{margin-top:28px;font-size:12.5px;color:var(--muted);max-width:70ch}
@media (prefers-reduced-motion:reduce){.pbar i{transition:none}}
</style>

<div class="topbar"><div class="topin">
  <a class="brand" href="#path"><i></i>__TITLE__</a>
  <div class="crumbs" id="crumbs"></div>
  <div class="topright"><span id="progTxt" class="mono"></span><div class="pbar"><i id="progBar"></i></div></div>
</div></div>
<div id="app"></div>

<script src="data-__LANG__.js"></script>
<script src="lessons-__LANG__.js"></script>
<script src="screens-__LANG__.js"></script>
<script>
const T=__STRINGS__;
const KEY="__KEY__";
let state={done:{},passed:{},scores:{},screens:{}};
let dbDoc=null,saveTimer=null,sampleFn=null;
function ls(k){try{return localStorage.getItem(k)}catch(e){return null}} function lss(k,v){try{localStorage.setItem(k,v)}catch(e){}}
(function(){const raw=ls(KEY); if(raw){try{const s=JSON.parse(raw); if(s&&s.done) state=Object.assign(state,s)}catch(e){}}})();
function persist(){ lss(KEY,JSON.stringify(state)); if(dbDoc){ clearTimeout(saveTimer); saveTimer=setTimeout(async()=>{ try{ await dbDoc.set(state); }catch(e){} },500);} }
function esc(t){return String(t??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")}
function fmt(d){return d.toLocaleDateString("__LOCALE__",{day:"numeric",month:"short",year:"numeric"})}
function weekDates(i){const s=new Date(START); s.setDate(s.getDate()+7*i); const e=new Date(s); e.setDate(e.getDate()+6); return [s,e]}
function phaseSpan(id){const idx=W.map((w,i)=>i).filter(i=>W[i].phase===id); const a=weekDates(idx[0])[0], b=weekDates(idx[idx.length-1])[1]; const f=d=>d.toLocaleDateString("__LOCALE__",{month:"short",year:"numeric"}); return f(a)+" – "+f(b)}
function screensOf(i){return (window.SCREENS||{})[i]||null}
function scDone(i,k){return !!((state.screens||{})[i]||{})[k]}
function screensDone(i){const S=screensOf(i); if(!S) return true; return S.every((_,k)=>scDone(i,k))}
function markScreen(i,k){state.screens=state.screens||{}; (state.screens[i]=state.screens[i]||{})[k]=true; persist();}
function itemsDone(i){return W[i].items.every((_,j)=>state.done[i+"-"+j])}
function weekDone(i){return !!state.passed[i]}
function unlocked(i){return i===0||weekDone(i-1)}
function currentWeek(){for(let i=0;i<W.length;i++){if(!weekDone(i)) return i} return W.length-1}
function passMark(w){return Math.ceil(w.quiz.length*2/3)}
function norm(t){return String(t??"").replace(/\r/g,"").split("\n").map(l=>l.trim()).filter(l=>l.length).join("\n").replace(/\s+/g," ")}
function isRight(q,a){ if(Array.isArray(q)) return a===q[2]; return q.answers.some(x=>norm(x)===norm(a)) }
function courseProgress(i){ const S=screensOf(i)||[]; const total=S.length+W[i].items.length+1; const done=S.filter((_,k)=>scDone(i,k)).length+W[i].items.filter((_,j)=>state.done[i+"-"+j]).length+(weekDone(i)?1:0); return total?done/total:0 }
const KIND={learn:"__K_learn__",read:"__K_read__",watch:"__K_watch__",build:"__K_build__",ship:"__K_ship__"};

// ---------- routing ----------
function route(){ const h=(location.hash||"#path").slice(1); let m;
  if((m=h.match(/^c(\d+)s(\d+)$/))) return {v:"screen",i:+m[1]-1,k:+m[2]-1};
  if((m=h.match(/^c(\d+)q$/))) return {v:"quiz",i:+m[1]-1};
  if((m=h.match(/^c(\d+)p$/))) return {v:"project",i:+m[1]-1};
  if((m=h.match(/^c(\d+)x$/))) return {v:"practice",i:+m[1]-1};
  if((m=h.match(/^c(\d+)$/))) return {v:"course",i:+m[1]-1};
  return {v:"path"}; }
function go(h){ location.hash=h; }
window.addEventListener("hashchange",()=>{quiz=null; render(); window.scrollTo(0,0)});

// ---------- render ----------
const app=document.getElementById("app");
function setTop(crumbs,prog){ document.getElementById("crumbs").innerHTML=crumbs; const doneN=W.filter((_,i)=>weekDone(i)).length; const p=prog??(doneN/W.length); document.getElementById("progBar").style.width=(100*p)+"%"; document.getElementById("progTxt").textContent=prog==null?`${doneN}/${W.length} ${T.weeks}`:`${Math.round(p*100)}%`; }
function render(){ const r=route(); if(r.i!=null&&(r.i<0||r.i>=W.length)) return go("path");
  ({path:renderPath,course:renderCourse,screen:renderScreen,quiz:renderQuiz,project:renderProject,practice:renderPractice})[r.v](r); }

function renderPath(){
  setTop(`<b>${T.path}</b>`);
  const doneN=W.filter((_,i)=>weekDone(i)).length, cur=currentWeek();
  let h=`<div class="wrap"><div class="hero"><div class="eyebrow">${T.path} · ${PHASES.length} ${T.parts.toLowerCase()} · ${W.length} ${T.courses}</div><h1>${T.title}</h1><p>${T.desc}</p>
   <div class="stats"><div><b>${doneN}</b>${T.courses} ${T.done.toLowerCase()}</div><div><b>${W.length-doneN}</b>${T.courses} left</div><div><b>${fmt(weekDates(cur)[0])}</b>${T.weeks_label} ${cur+1}</div></div></div>`;
  PHASES.forEach((p,pi)=>{ const idx=W.map((w,i)=>i).filter(i=>W[i].phase===p.id); const d=idx.filter(weekDone).length;
    h+=`<section class="part"><div class="part-h"><h2>${esc(p.name)}</h2><span class="meta mono">${phaseSpan(p.id)} · ${d}/${idx.length}</span></div><p class="blurb">${esc(p.blurb)}</p><div class="courses">`;
    idx.forEach(i=>{ const w=W[i], pr=courseProgress(i), lk=!unlocked(i);
      h+=`<a class="ccard${lk?" locked":""}" href="#c${i+1}"><div class="n">${T.course} ${i+1}${w.project?` <span class="chip proj">◆ ${T.project.toLowerCase()}</span>`:""}</div><h3>${esc(w.title)}</h3><div class="g">${esc(w.goal)}</div>
        <div class="foot"><span>${weekDone(i)?`<span class="chip ok">✓ ${T.done}</span>`:lk?`<span class="chip">🔒 ${T.locked}</span>`:i===cur?`<span class="chip acc">${T.cont}</span>`:""}</span><div class="pbar"><i style="width:${Math.round(pr*100)}%"></i></div></div></a>`; });
    h+=`</div></section>`; });
  h+=`<footer>${T.footer}</footer></div>`; app.innerHTML=h;
}

function crumbsFor(i,extra){ return `<a href="#path">${T.home}</a> › <a href="#c${i+1}">${T.course} ${i+1}</a>${extra?` › <b>${extra}</b>`:``}`; }

function renderCourse({i}){
  const w=W[i], S=screensOf(i), [s,e]=weekDates(i), p=PHASES.find(x=>x.id===w.phase); setTop(crumbsFor(i, esc(w.title)), courseProgress(i));
  if(!unlocked(i)){ app.innerHTML=`<div class="wrap narrow"><div class="chead"><div><div class="eyebrow">${esc(p.name)} · ${T.course} ${i+1}</div><h1>${esc(w.title)}</h1></div></div><div class="reading">🔒 ${T.locked_msg}</div><p style="margin-top:14px"><a class="btn" href="#c${i}">← ${T.course} ${i}</a></p></div>`; return; }
  let h=`<div class="wrap narrow"><div class="chead"><div><div class="eyebrow">${esc(p.name)} · ${T.course} ${i+1} ${T.lesson_of} ${W.length}${w.project?" · ◆ "+T.project:""}</div><h1>${esc(w.title)}</h1><div class="dates">${fmt(s)} → ${fmt(e)}</div><p>${esc(w.goal)}</p></div>
    <div>${weekDone(i)?`<span class="chip ok">✓ ${T.done} · ${T.quiz} ${state.scores[i]??""}/${w.quiz.length}</span>`:""}</div></div>`;
  const first=W.findIndex(x=>x.phase===w.phase);
  if(i===first) h+=`<div class="rhythm">${T.rhythm.map(x=>`<div>${x}</div>`).join("")}</div>`;
  h+=`<div class="sect"><h2>${T.screens.charAt(0).toUpperCase()+T.screens.slice(1)} <span class="chip">${S?S.length:0}</span></h2><div class="steps">`;
  if(S){ S.forEach((sc,k)=>{ const d=scDone(i,k); h+=`<a class="step${d?" done":""}" href="#c${i+1}s${k+1}"><span class="num">${d?"✓":k+1}</span><span><span class="t">${esc(sc.title)}</span><div class="k">${sc.exercise?T.screen+" · "+T.instructions.toLowerCase():T.screen}</div></span><span class="st">${d?T.done:""}</span></a>`; }); }
  else h+=`<div class="reading">${T.screens_pending}</div>`;
  const pd=itemsDone(i), qd=weekDone(i), canQuiz=pd&&screensDone(i);
  h+=`<a class="step${pd?" done":""}" href="#c${i+1}p"><span class="num">${pd?"✓":"◆"}</span><span><span class="t">${T.project}</span><div class="k">${w.items.length} ${T.deliverables.toLowerCase()}</div></span><span class="st">${pd?T.done:""}</span></a>`;
  h+=`<a class="step${qd?" done":""}" href="#c${i+1}q"><span class="num">${qd?"✓":"?"}</span><span><span class="t">${T.quiz}</span><div class="k">${w.quiz.length} ${T.quiz_intro} ${passMark(w)}. ${T.unlocks}</div></span><span class="st">${qd?T.done:canQuiz?"":"🔒"}</span></a>`;
  h+=`</div></div>`;
  if((CODING||{})[i]) h+=`<div class="sect"><h2>${T.practice} <span class="chip">${CODING[i].length}</span></h2><div class="steps"><a class="step" href="#c${i+1}x"><span class="num">⌨</span><span><span class="t">${T.practice}</span><div class="k">${CODING[i].map(t=>esc(t.title)).join(" · ")}</div></span><span class="st"></span></a></div></div>`;
  if((window.LESSONS||{})[i]) h+=`<div class="sect"><h2>${T.reference}</h2><details class="lesson-ref"><summary class="btn">${T.reference}</summary>${LESSONS[i]}</details></div>`;
  if(!qd) h+=`<p class="hint" style="margin-top:18px">${T.test_out} <a href="#c${i+1}q">${T.take_quiz} →</a></p>`;
  const nav=`<div class="runbar" style="margin-top:24px">${i>0?`<a class="btn" href="#c${i}">← ${T.course} ${i}</a>`:""}${i<W.length-1&&weekDone(i)?`<a class="btn primary" href="#c${i+2}">${T.course} ${i+2} →</a>`:""}</div>`;
  app.innerHTML=h+nav+`</div>`;
}

// ---------- screen ----------
const ms={};
function renderScreen({i,k}){
  const S=screensOf(i); if(!S||!S[k]) return go(`c${i+1}`); if(!unlocked(i)) return go(`c${i+1}`);
  const sc=S[k], w=W[i], st=ms[i]||(ms[i]={}); const m=st[k]||(st[k]={attempts:0,code:null,result:null,reveal:false});
  setTop(crumbsFor(i, `${T.screen} ${k+1}`), courseProgress(i));
  let left=`<div class="eyebrow">${esc(w.title)} · ${T.screen} ${k+1} ${T.lesson_of} ${S.length}</div><h1>${esc(sc.title)}</h1>${sc.concept}`;
  if(sc.example){ left+=`<div class="eyebrow" style="margin-top:18px">${T.example}</div><pre><code>${esc(sc.example.code)}</code></pre><ul>${sc.example.explain.map(e=>`<li>${e}</li>`).join("")}</ul>${sc.example.output!=null?`<div class="eyebrow">${T.expected}</div><pre><code>${esc(sc.example.output)}</code></pre>`:""}`; }
  if(sc.exercise) left+=`<div class="inst"><div class="eyebrow">${T.instructions}</div><ol>${sc.exercise.instructions.map(x=>`<li>${x}</li>`).join("")}</ol></div>`;
  let right;
  if(sc.exercise){ const ex=sc.exercise, code=m.code??ex.starter;
    right=`<div class="editor-h"><span>script.py</span><span>${m.attempts?`${T.attempt} ${m.attempts}`:""}</span></div><textarea class="codebox" id="code" spellcheck="false">${esc(code)}</textarea>
      <div class="runbar"><button class="btn primary" id="submit">▶ ${T.submit}</button>${m.attempts>=2&&!scDone(i,k)?`<button class="btn" id="reveal">${m.reveal?T.hide_sol:T.show_sol}</button>`:""}<span class="hint" id="status"></span></div>
      <div class="console" id="console"><span class="dim">${T.console_empty}</span></div><div id="fb"></div>${m.reveal?`<div class="eyebrow" style="margin-top:12px">${T.solution}</div><pre><code>${esc(ex.solution)}</code></pre>`:""}`; }
  else right=`<div class="reading">${scDone(i,k)?"✓ "+T.done:""}<div class="runbar" style="margin-top:8px"><button class="btn primary" id="markdone">${scDone(i,k)?T.next+" →":T.mark_done}</button></div></div>`;
  const dots=S.map((x,j)=>`<a class="dot${j===k?" on":""}${scDone(i,j)?" done":""}" href="#c${i+1}s${j+1}" title="${esc(x.title)}">${scDone(i,j)&&j!==k?"✓":j+1}</a>`).join("");
  const nextHref=k<S.length-1?`#c${i+1}s${k+2}`:`#c${i+1}p`;
  app.innerHTML=`<div class="lesson-wrap"><div class="panes"><div class="pane left">${left}</div><div class="pane right">${right}</div></div></div>
    <div class="botbar"><div class="botin"><a class="btn" href="${k>0?`#c${i+1}s${k}`:`#c${i+1}`}">← ${T.prev}</a><div class="dots">${dots}</div><a class="btn ${scDone(i,k)?"primary":""}" href="${nextHref}">${k<S.length-1?T.next:T.project} →</a></div></div>`;
  const md=document.getElementById("markdone"); if(md) md.onclick=()=>{ markScreen(i,k); go(nextHref.slice(1)); };
  const ta=document.getElementById("code"); if(ta){ ta.oninput=()=>{m.code=ta.value}; ta.onkeydown=e=>{ if(e.key==="Tab"){e.preventDefault(); const s=ta.selectionStart; ta.setRangeText("    ",s,ta.selectionEnd,"end"); m.code=ta.value;} }; }
  const rv=document.getElementById("reveal"); if(rv) rv.onclick=()=>{m.reveal=!m.reveal; render();};
  const con=document.getElementById("console"), fb=document.getElementById("fb"), stt=document.getElementById("status"), btn=document.getElementById("submit");
  if(m.result) showFeedback(con,fb,m.result);
  if(btn) btn.onclick=async()=>{
    if(!sampleFn){ stt.textContent=T.na; return; }
    btn.disabled=true; stt.textContent=T.checking; con.innerHTML=`<span class="dim">${T.checking}</span>`; fb.innerHTML="";
    const ex=sc.exercise; m.attempts++;
    const prompt=`${T.prompt}\n\nEXERCISE INSTRUCTIONS:\n${ex.instructions.map(x=>x.replace(/<[^>]+>/g,"")).join("\n")}\n\nCHECKS:\n${ex.checks}\n\nREFERENCE SOLUTION (for you only):\n${ex.solution}\n\nATTEMPT NUMBER: ${m.attempts} (give a stronger hint on later attempts)\n\nLEARNER CODE:\n${ta.value}`;
    try{ const r=await sampleFn.json(prompt,{cache:false}); m.result=r; if(r&&r.verdict==="correct") markScreen(i,k); render(); }
    catch(e){ stt.textContent=e&&e.code==="not_granted"?T.denied:e&&e.code==="rate_limited"?T.rate:T.fail; if(e&&e.code==="not_granted") sampleFn=null; btn.disabled=false; con.innerHTML=`<span class="dim">${T.console_empty}</span>`; }
  };
}
function showFeedback(con,fb,r){ const v=r.verdict; con.innerHTML=`<div class="lbl">${T.output}</div>${esc(r.output||"")}`;
  fb.innerHTML=`<div class="feedback ${v==="correct"?"pass":"fail"}"><b class="v">${v==="correct"?"✓ "+T.correct:v==="error"?"⚠ "+T.error:"✗ "+T.incorrect}</b>${esc(r.feedback||"")}${v!=="correct"&&r.hint?`<div class="h"><b>${T.hint}:</b> ${esc(r.hint)}</div>`:""}</div>`; }

// ---------- project ----------
function renderProject({i}){ const w=W[i]; if(!unlocked(i)) return go(`c${i+1}`); setTop(crumbsFor(i,T.project),courseProgress(i));
  let h=`<div class="wrap narrow"><div class="eyebrow">${esc(w.title)}</div><h1>${T.project}</h1><p class="hint" style="margin-top:6px">${T.project_intro}</p>`;
  if(w.project) h+=`<div class="sect"><h2>${T.deliverables}</h2><ul style="padding-left:20px">${w.project.deliverables.map(x=>`<li>${esc(x)}</li>`).join("")}</ul></div>`;
  h+=`<ul class="items">`+w.items.map((it,j)=>{ const [kind,title,note,res]=it, id=i+"-"+j, c=!!state.done[id];
    return `<li class="item${c?" checked":""}"><input type="checkbox" id="chk-${id}" ${c?"checked":""}><div><label for="chk-${id}"><span class="kind">${KIND[kind]||kind}</span><span class="ttl">${esc(title)}</span></label><div class="note">${note}</div>${res.length?`<div class="res">${res.map(r=>`<a href="${r[1]}" target="_blank" rel="noopener">↗ ${esc(r[0])}</a>`).join("")}</div>`:""}</div></li>`; }).join("")+`</ul>`;
  h+=`<div class="runbar" style="margin-top:22px"><a class="btn" href="#c${i+1}">← ${T.course} ${i+1}</a><a class="btn ${itemsDone(i)?"primary":""}" href="#c${i+1}q">${T.quiz} →</a></div></div>`;
  app.innerHTML=h;
  app.querySelectorAll(".item input").forEach(inp=>inp.onchange=ev=>{ const id=inp.id.slice(4); if(ev.target.checked) state.done[id]=true; else delete state.done[id]; persist(); render(); });
}

// ---------- practice (extra coding tasks) ----------
const ps={};
function renderPractice({i}){ const tasks=(CODING||{})[i]; if(!tasks||!unlocked(i)) return go(`c${i+1}`); setTop(crumbsFor(i,T.practice),courseProgress(i));
  const st=ps[i]||(ps[i]={task:0,code:{},result:{},attempts:{}}); const t=tasks[st.task];
  app.innerHTML=`<div class="lesson-wrap"><div class="panes"><div class="pane left"><div class="eyebrow">${esc(W[i].title)}</div><h1>${T.practice}</h1><div class="tabs">${tasks.map((x,k)=>`<button class="tab${k===st.task?" on":""}" data-k="${k}">${k+1}. ${esc(x.title)}</button>`).join("")}</div><div class="inst"><div class="eyebrow">${T.instructions}</div><p>${esc(t.task)}</p></div></div>
    <div class="pane right"><div class="editor-h"><span>${esc(t.title)}.py</span><span>${st.attempts[st.task]?`${T.attempt} ${st.attempts[st.task]}`:""}</span></div><textarea class="codebox" id="code" spellcheck="false">${esc(st.code[st.task]??t.starter)}</textarea>
    <div class="runbar"><button class="btn primary" id="submit">▶ ${T.submit}</button><span class="hint" id="status"></span></div><div class="console" id="console"><span class="dim">${T.console_empty}</span></div><div id="fb"></div></div></div></div>
    <div class="botbar"><div class="botin"><a class="btn" href="#c${i+1}">← ${T.course} ${i+1}</a><span></span><a class="btn" href="#c${i+1}q">${T.quiz} →</a></div></div>`;
  app.querySelectorAll(".tab").forEach(b=>b.onclick=()=>{st.task=+b.dataset.k; render();});
  const ta=document.getElementById("code"); ta.oninput=()=>{st.code[st.task]=ta.value};
  const con=document.getElementById("console"), fb=document.getElementById("fb"), stt=document.getElementById("status"), btn=document.getElementById("submit");
  if(st.result[st.task]) showFeedback(con,fb,st.result[st.task]);
  btn.onclick=async()=>{ if(!sampleFn){stt.textContent=T.na;return;} btn.disabled=true; stt.textContent=T.checking; con.innerHTML=`<span class="dim">${T.checking}</span>`; fb.innerHTML="";
    st.attempts[st.task]=(st.attempts[st.task]||0)+1;
    const prompt=`${T.cprompt}\n\nTASK:\n${t.task}\n\nCHECKS:\n${t.checks}\n\nATTEMPT NUMBER: ${st.attempts[st.task]}\n\nLEARNER CODE:\n${ta.value}`;
    try{ const r=await sampleFn.json(prompt,{cache:false}); st.result[st.task]=r; render(); }
    catch(e){ stt.textContent=e&&e.code==="not_granted"?T.denied:e&&e.code==="rate_limited"?T.rate:T.fail; if(e&&e.code==="not_granted") sampleFn=null; btn.disabled=false; con.innerHTML=`<span class="dim">${T.console_empty}</span>`; } };
}

// ---------- quiz ----------
let quiz=null;
function renderQuiz({i}){ const w=W[i]; if(!unlocked(i)) return go(`c${i+1}`); setTop(crumbsFor(i,T.quiz),courseProgress(i));
  const canQuiz=itemsDone(i)&&screensDone(i), testOut=!canQuiz&&!weekDone(i);
  if(!quiz||quiz.i!==i){ quiz={i,order:w.quiz.map((_,k)=>k).sort(()=>Math.random()-.5),answers:{},submitted:false,testOut}; }
  let h=`<div class="wrap narrow"><div class="eyebrow">${esc(w.title)}</div><h1>${T.quiz}</h1><p class="hint" style="margin-top:6px">${w.quiz.length} ${T.quiz_intro} ${passMark(w)}. ${T.unlocks}${quiz.testOut?" "+T.testout_note:""}</p>`;
  if(weekDone(i)&&!quiz.started) h+=`<div class="result pass">✓ ${T.passed} · ${state.scores[i]}/${w.quiz.length}</div><div class="runbar" style="margin-top:14px"><button class="btn" id="retake">${T.retake}</button>${i<W.length-1?`<a class="btn primary" href="#c${i+2}">${T.course} ${i+2} →</a>`:""}</div></div>`;
  else {
    quiz.started=true;
    quiz.order.forEach((qi,n)=>{ const item=w.quiz[qi];
      if(!Array.isArray(item)){ const a=quiz.answers[qi]??"", right=quiz.submitted&&isRight(item,a);
        h+=`<div class="q"><div class="qt">${n+1}. ${T.outq}</div><pre><code>${esc(item.code)}</code></pre><textarea class="outbox${quiz.submitted?(right?" right":" wrong"):""}" data-qi="${qi}" rows="${Math.min(6,Math.max(2,item.answers[0].split("\n").length))}" placeholder="${T.type_out}" ${quiz.submitted?"disabled":""}>${esc(a)}</textarea>${quiz.submitted&&!right?`<div class="expl"><b>${T.expected}:</b><pre><code>${esc(item.answers[0])}</code></pre>${esc(item.expl)}</div>`:""}</div>`; return; }
      const [qt,opts,ans,expl]=item;
      h+=`<div class="q"><div class="qt">${n+1}. ${esc(qt)}</div><div class="opts">${opts.map((o,oi)=>{ const sel=quiz.answers[qi]===oi; let cls="opt"; if(quiz.submitted){ if(oi===ans) cls+=" right"; else if(sel) cls+=" wrong"; } else if(sel) cls+=" sel"; return `<button type="button" class="${cls}" data-qi="${qi}" data-oi="${oi}" ${quiz.submitted?"disabled":""}><span class="k">${"ABCD"[oi]}</span><span>${esc(o)}</span></button>`; }).join("")}</div>${quiz.submitted&&quiz.answers[qi]!==ans?`<div class="expl">${esc(expl)}</div>`:""}</div>`; });
    if(!quiz.submitted) h+=`<div class="runbar" style="margin-top:18px"><button class="btn primary" id="submitQuiz" ${Object.keys(quiz.answers).length===w.quiz.length?"":"disabled"}>${T.submit_quiz}</button><a class="btn" href="#c${i+1}">${T.cancel}</a></div>`;
    else { const score=w.quiz.filter((q,k)=>isRight(q,quiz.answers[k])).length, pass=score>=passMark(w);
      h+=`<div class="result ${pass?"pass":"fail"}">${pass?"✓ "+T.passed:T.notyet} · ${score} / ${w.quiz.length}</div><div class="runbar" style="margin-top:12px">${pass?(i<W.length-1?`<a class="btn primary" href="#c${i+2}">${T.course} ${i+2} →</a>`:""):`<button class="btn primary" id="again">${T.again}</button><span class="hint">${T.reshuffle}</span>`}</div>`; }
    h+=`</div>`; }
  app.innerHTML=h;
  const rt=document.getElementById("retake"); if(rt) rt.onclick=()=>{quiz={i,order:w.quiz.map((_,k)=>k).sort(()=>Math.random()-.5),answers:{},submitted:false,testOut:false,started:true}; render();};
  app.querySelectorAll(".opt").forEach(b=>b.onclick=()=>{quiz.answers[+b.dataset.qi]=+b.dataset.oi; render();});
  app.querySelectorAll(".outbox").forEach(ta=>ta.oninput=()=>{ const qi=+ta.dataset.qi; if(ta.value.trim()) quiz.answers[qi]=ta.value; else delete quiz.answers[qi]; const b=document.getElementById("submitQuiz"); if(b) b.disabled=Object.keys(quiz.answers).length!==w.quiz.length; });
  const sb=document.getElementById("submitQuiz"); if(sb) sb.onclick=()=>{ quiz.submitted=true; const score=w.quiz.filter((q,k)=>isRight(q,quiz.answers[k])).length;
    if(score>=passMark(w)){ state.passed[i]=true; state.scores[i]=score; if(quiz.testOut){ w.items.forEach((_,j)=>state.done[i+"-"+j]=true); (screensOf(i)||[]).forEach((_,k)=>markScreen(i,k)); } persist(); } render(); window.scrollTo(0,0); };
  const ag=document.getElementById("again"); if(ag) ag.onclick=()=>{quiz={i,order:w.quiz.map((_,k)=>k).sort(()=>Math.random()-.5),answers:{},submitted:false,testOut:quiz.testOut,started:true}; render(); window.scrollTo(0,0);};
}

render();
(async()=>{ try{ sampleFn=await window.claude?.use?.("sample"); }catch(e){} })();
(async()=>{ try{ const [db,user]=await Promise.all([window.claude?.use?.("db"),window.claude?.use?.("user")]); if(!db||!user) return; const uid=await user.id(); if(!uid) return;
  dbDoc=db.doc("data/users/"+uid+"/progress"); const snap=await dbDoc.get();
  if(snap.exists){ const remote=snap.data(); const l=Object.keys(state.passed).length+Object.keys(state.done).length, r=Object.keys(remote.passed||{}).length+Object.keys(remote.done||{}).length; if(r>=l){ state=Object.assign({done:{},passed:{},scores:{},screens:{}},remote); lss(KEY,JSON.stringify(state)); render(); } else await dbDoc.set(state); } else await dbDoc.set(state); }catch(e){} })();
</script>
'''
K = {"en": dict(learn="learn", read="read", watch="watch", build="build", ship="ship"), "ru": dict(learn="изучить", read="прочитать", watch="посмотреть", build="сделать", ship="опубликовать")}[LANG]
out = (html.replace("__TITLE__", page_title).replace("__LANG__", LANG).replace("__STRINGS__", json.dumps(S, ensure_ascii=False))
       .replace("__KEY__", STATE_KEY).replace("__LOCALE__", "en-GB" if LANG == "en" else "ru-RU"))
for k, v in K.items(): out = out.replace(f"__K_{k}__", v)
open(f"frontier-track{suffix}.html", "w", encoding="utf-8").write(out)
print("built", f"frontier-track{suffix}.html", len(out))
