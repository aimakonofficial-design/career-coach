# Wording and tokens after the owner's answers of 2026-12-12

Designer, 2026-12-13. This note follows decision 0027 (`docs/decisions/0027-owner-decisions-2026-12-12.md`). It gives wording and tokens for screens the owner has already approved. It adds no screen and changes no prototype.

Items 1, 3 and 5 are for the owner to approve. They are listed in plain language at the end. Every uz string is a draft until a native speaker reviews it (CLAUDE.md rule 5). The ru strings are my drafts too.

## What I read

- Decision 0027: in full.
- `docs/plans/phase-2.md`:
  - line 232 (L2c);
  - lines 300 to 321 (the per-user draft rules and the sign-in page's clearing);
  - section 7.0 (lines 673 to 692);
  - rows TB1 (line 1231), J1 (1234), QZ2 (1235), X1 (1236) and V2 (1237).
- My two notes:
  - `note-new-screens-project-quiz.md`;
  - `note-new-screens-practice-review-landing.md` (lines 138 to 149 on the bar).
- Prototypes:
  - `prototype-project.html`: lines 696 to 700, 1437 to 1451 and 1541 to 1594;
  - `prototype-quiz.html`: lines 594 to 596 and 1524 to 1560;
  - `prototype-practice.html`: lines 885 to 898, 1084 to 1090 and 1176 to 1247;
  - `prototype-review.html`: lines 626 to 644 and 908 to 944.
- `tokens.md`, in full.
- `messages/en.json`, `ru.json` and `uz.json`: `plans` (lines 13 to 16), `nav` (265 to 270), `course.continue` (72), `lesson.storageOff` (en 161), and `lesson.recheck`, `lesson.changed` and `lesson.starter` (167 to 179).
- `refusal.not_configured` (en line 263).
- Source:
  - `src/components/lesson/code-editor.tsx` line 49: the editor is `bg-background`.
  - `src/components/top-bar.tsx` lines 16 to 35.
  - `src/components/content/lesson-nav.tsx`, in full.
  - `src/app/globals.css` lines 5 and 112: a `.dark` block exists.
- The #155 comments (my palette comment of 2026-12-07).

I did not read SPEC section 13 again for this note. I relied on the checklist as used in my earlier reviews.

---

## 1. Project page (J1): the Free plan's review sentence

**Where and when:**

- **Where:** the project page's "Review" section, under its heading (`prototype-project.html` lines 696 to 700). The learner sees only their own plan's sentence.
- **State:** a learner on the Free plan, in every state of the page.

**What changes:** today's Free sentence is "On the Free plan, you check your project yourself against the rubric." followed by "Not available yet." (prototype lines 698 to 699). The owner's P1 condition removes the rubric. The Learner and Coached sentences, each with "Not available yet.", stand as drawn (lines 1562 to 1573).

**Recommended:** one sentence, with no "Not available yet." after it.

|            | Text                                                 |
| ---------- | ---------------------------------------------------- |
| en         | On the Free plan, you check your project yourself.   |
| ru         | На бесплатном тарифе вы проверяете свой проект сами. |
| uz (draft) | Bepul tarifda loyihangizni o‘zingiz tekshirasiz.     |

**Why:**

- Without the rubric, what is left is true today: the learner ticks each item themselves.
- "Not available yet." after a true sentence would say that something is missing when nothing is.
- The ru and uz plan names follow `plans.free` (ru "Бесплатный", uz "Bepul", line 14).

**This departs from P1 (b) as worded.** P1 (b) puts "Not available yet." after every plan's sentence. Dropping it for Free is my reading of the owner's condition, not the owner's words.

**One alternative,** if the owner wants the Free learner told plainly that nobody else looks at the project:

|            | Text                                                                        |
| ---------- | --------------------------------------------------------------------------- |
| en         | On the Free plan, your project is not reviewed: you check it yourself.      |
| ru         | На бесплатном тарифе проект никто не проверяет: вы проверяете его сами.     |
| uz (draft) | Bepul tarifda loyihangizni hech kim tekshirmaydi: uni o‘zingiz tekshirasiz. |

It is also without "Not available yet.", and it makes no promise about rubrics.

---

## 2. Project page: a link that is too long

**Where and when:**

- **Where:** under the link field, in the same `p.msg.bad` slot as the existing "not a full web address" message (`prototype-project.html` lines 1448 to 1451).
- **Accessibility:** same `aria-invalid="true"` on the input, the same `aria-describedby` to the message, and the same ✗ prefix.
- **State:** "Save link" was pressed with a link longer than the limit. The working limit is 500 characters; it is the main session's number, not the owner's (decision 0027, line 142).

|            | Text                                                                                                              |
| ---------- | ----------------------------------------------------------------------------------------------------------------- |
| en         | ✗ This link is too long: the limit is {max, number} characters. Paste a shorter link to the same work.            |
| ru         | ✗ Ссылка слишком длинная: можно не больше {max, number} символов. Вставьте более короткую ссылку на ту же работу. |
| uz (draft) | ✗ Havola juda uzun: ko‘pi bilan {max, number} ta belgi. Shu ishga qisqaroq havola qo‘ying.                        |

**Why:**

- It names the limit and one action, as the existing message does.
- `{max}` comes from the same constant the server checks, so the owner can change the number without a wording change.

**For the implementer:**

- **Which message wins when both apply:** a link that is too long and also does not start with `https://` gets this message. Fixing the start alone would not make it acceptable.
- **"Characters":** the message says characters, so the limit should count what a person sees as characters. I have not read the project route (it is not built), so I cannot say what it will count.

---

## 3. Quiz page (QZ2): two strings made untrue by Q6 (b)

Under Q6 (b), unsent answers are kept on this device, per user, under the lesson drafts' rules, and removed on submit.

Under those rules, the sign-in page's clearing removes another user's drafts and the drafts left after a sign-out (plan lines 314 and 319). That means answers may not survive an explicit sign-out. With storage switched off, nothing is kept on the device, and the answers live only on the open page.

### 3a. The lead (quiz page, under the title; all states with questions)

The lead currently ends: "There is no time limit; your answers stay in this tab until you submit." (`prototype-quiz.html` lines 595 to 596, 1333 to 1334).

The replacement keeps everything before "There is no time limit" and ends with one of two sentences:

| Variant       | en                                                                                              | ru                                                                                                                       | uz (draft)                                                                                                       |
| ------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| Storage works | There is no time limit. Your answers are kept on this device until you submit them or sign out. | Ограничения по времени нет. Ваши ответы хранятся на этом устройстве, пока вы их не отправите или не выйдете из аккаунта. | Vaqt cheklovi yo‘q. Javoblaringiz ularni yuborguningizcha yoki hisobdan chiqquningizcha shu qurilmada saqlanadi. |
| Storage off   | There is no time limit. Your answers are kept only while this page is open.                     | Ограничения по времени нет. Ваши ответы сохраняются, только пока эта страница открыта.                                   | Vaqt cheklovi yo‘q. Javoblaringiz faqat shu sahifa ochiq turganda saqlanadi.                                     |

**Why:**

- Each variant says only what holds in its case.
- "or sign out" is there because the clearing may remove the answers.
- Answers removed for another user are not this learner's concern, so the lead does not mention them.

**For the implementer:**

- The server cannot know whether storage works, so it renders the first variant. The page swaps in the second after hydration if storage is refused.
- That is one sentence in the same place, so at most one line of text changes, once.
- If the architect prefers no swap, the lead can end at "There is no time limit.", and the storage-off sentence becomes its own line, as the lesson page's `lesson.storageOff` does (en line 161). That key speaks of code saved to the account, so the quiz would need its own key. That is the architect's call.

### 3b. Submit pressed while signed out (under the Submit button; the session is gone)

Today it reads: "✗ You are signed out. Sign in again, then press Submit. Your answers stay in this tab." (`prototype-quiz.html` lines 1526 to 1527).

|            | Text                                                                                                                                   |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| en         | ✗ You are signed out. Sign in again, then press Submit answers on this page. Keep this page open: your answers are on it.              |
| ru         | ✗ Вы вышли из аккаунта. Войдите снова, затем нажмите «Отправить ответы» на этой странице. Не закрывайте её: ваши ответы на ней.        |
| uz (draft) | ✗ Siz hisobdan chiqqansiz. Qayta kiring, so‘ng shu sahifada «Javoblarni yuborish»ni bosing. Sahifani yopmang: javoblaringiz shu yerda. |

**Why:**

- If the session ended because of a sign-out, the sign-in page's clearing may already have removed the device copy. Saying "kept on this device" could then be false.
- The answers on the open page are always there, with storage on or off. So the line promises only the page.
- After a session that simply expired, the device copy also survives. That is what Q6 (b) is for, and the journey in row QZ2 tests it. The line does not need to say so.

**Button names:** the button is "Submit answers" in the prototype (line 1524). The ru and uz button names above are my drafts; the quiz keys do not exist yet. They must match whatever the quiz page's button key says.

---

## 4. Practice page (X1)

### 4a. A changed task (practice 3 (b))

**Where and when:**

- **Where:** between the "Your code" heading and the editor, exactly where the lesson's changed note sits.
- **Look:** the same neutral framed note as on the lesson, with the same controls.
- **State:** a task whose content changed since the learner last saved code for it.
- **Not live:** the prototype's `role="status"` on this note (`prototype-practice.html` line 891) goes. As on lessons, a note present at load is not announced.

| key                     | en                                                                               | ru                                                                                          | uz (draft)                                                                         |
| ----------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `practice.changed.note` | This task changed since you last worked on it. Your code is still in the editor. | Это задание изменилось с тех пор, как вы над ним работали. Ваш код по-прежнему в редакторе. | Siz ustida ishlaganingizdan beri bu topshiriq o‘zgardi. Kodingiz hamon muharrirda. |

**What is reused:**

- The controls use the lesson's keys unchanged: `lesson.starter.show`, `.hide`, `.title`, `.use`, `.used` and `.undo` (en.json lines 173 to 179). Their focus and undo rules are the same as the lesson's.
- The prototype's "Show my earlier code" (line 896) is replaced by these, because the learner's code now stays in the editor.
- The note mirrors `lesson.changed.note` (line 171), but it drops "run it to check it against the new version": practice is not checked. Saying "check" would promise a verdict the page does not give.

### 4b. A task that needs PyTorch (practice 6)

**Where and when:**

- **Where:** in the place of Run, as drawn (`prototype-practice.html` lines 1084 to 1090). The bar has no Run, as drawn (lines 1232 to 1247).
- **State:** the task's starter imports torch.
- **Not live:** the prototype's `role="status"` (line 1085) goes, because the line is there at load.

|            | Text                                                                                                                                                                                                                   |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| en         | This task uses PyTorch. PyTorch cannot run in your browser, and the server runner it needs is not available yet, so this task has no Run for now. Your code is still saved.                                            |
| ru         | В этом задании используется PyTorch. PyTorch не может работать в вашем браузере, а нужный ему серверный запуск пока недоступен, поэтому у этого задания пока нет кнопки «Запустить». Ваш код всё равно сохраняется.    |
| uz (draft) | Bu topshiriqda PyTorch ishlatiladi. PyTorch brauzeringizda ishlay olmaydi, unga kerakli server esa hali mavjud emas, shuning uchun bu topshiriqda hozircha «Ishga tushirish» tugmasi yo‘q. Kodingiz baribir saqlanadi. |

**Why:**

- It is the approved prototype's sentence, and it answers the owner's condition: it gives the reason, and says what still works.
- "Your code is still saved" holds only if the practice code route saves the learner's code, as row X1 implies ("its code route"). If it does not, the sentence ends before "Your code".
- It differs on purpose from `refusal.not_configured` (en line 263). That string answers a Run on a lesson, while this one explains a page that has no Run at all.
- The ru and uz names of Run must match the existing Run key, which I did not check.

### 4c. Ctrl+Right on the last task, Ctrl+Left on the first

**Rule: each key does exactly what the visible control on its side does.**

- **Last task:** Ctrl+Right goes back to the course. The control on the right is "Back to course" (`prototype-practice.html` lines 1227 to 1229), and the key hint already reads "Ctrl + → back to the course" (line 1226).
- **First task:** Ctrl+Left also goes back to the course. The control on the left is "← Course", labelled "Back to the course: …" (lines 1182 to 1186).
- **No new key hint for Ctrl+Left:** the prototype shows only the Ctrl+→ hint.

**Why:** a key that does what the button beside it does never surprises anyone, and neither key is ever a dead end.

**Conditions:**

- Inside the editor the keys do nothing special (practice 4).
- Offline, they go through the same guard as the links.
- On lessons, Ctrl+Left on lesson 1 has no Previous to mirror (`src/components/content/lesson-nav.tsx` lines 30 to 40 render an empty span there). L4 decides that case, not this note.

---

## 5. Python colours for the plain editor (L2c, #155)

### Recommendation: three coloured classes, everything else in `--foreground`

The tokeniser's classes are listed in plan line 232: comment, string, number, keyword, the name after `def`/`class`, decorator, plain. They map to colours like this:

| Tokeniser class                                    | Colour             | Style                                                          |
| -------------------------------------------------- | ------------------ | -------------------------------------------------------------- |
| keyword (includes `True`, `False`, `None`)         | `--syntax-keyword` | regular                                                        |
| string (includes docstrings)                       | `--syntax-string`  | regular                                                        |
| comment                                            | `--syntax-comment` | italic, only if the width test below passes; otherwise regular |
| number, name after `def`/`class`, decorator, plain | `--foreground`     | regular                                                        |

**Why three:** the reasons are the same as in my #155 comment.

- Three colours cover the beginner errors colour helps with: a misspelt keyword, an unclosed quote, `"5"` against `5`, and a comment mistaken for code.
- A further hue would collide with blue or amber for red–green or blue–yellow colour blindness.
- Leaving numbers plain is what makes a coloured `"5"` stand out.

### The tokens, light and dark

| Token                      | Light                                                 | Dark (new)                                                                                                      |
| -------------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `--syntax-keyword`         | `oklch(0.48 0.17 264)`                                | `oklch(0.78 0.10 264)`                                                                                          |
| `--syntax-string`          | `oklch(0.5 0.12 55)`                                  | `oklch(0.78 0.10 60)`                                                                                           |
| `--syntax-comment`         | `var(--subtle-foreground)`, that is `oklch(0.45 0 0)` | `oklch(0.72 0 0)` (`--subtle-foreground` has no dark value in `tokens.md`, line 58, so this token gets its own) |
| `--editor-selection` (new) | `oklch(0.145 0 0 / 12%)` (`--foreground` at 12%)      | `oklch(1 0 0 / 15%)` (white at 15%)                                                                             |

**The selection token:** plan line 232 says the selection is "a translucent background through which the colours show", but names no colour. A ratio cannot be computed against the browser's default selection, which differs by system. So I propose `--editor-selection`, applied with `::selection` on the editor textarea.

- 12% is close to the most the light theme allows: at 16% the string colour drops to about 4.38:1 (computed the same way).
- The hue stays neutral, as the rest of the page is.

**Editor background:** light `--background` = `oklch(1 0 0)` (`code-editor.tsx` line 49, `bg-background`). Dark `--background` = `oklch(0.145 0 0)` (`tokens.md` line 15).

### Contrast (each at least 4.5:1)

| Text                            | Light, on editor | Light, on selection | Dark, on editor | Dark, on selection |
| ------------------------------- | ---------------- | ------------------- | --------------- | ------------------ |
| `--syntax-keyword`              | 6.77             | 5.21                | 9.84            | 6.67               |
| `--syntax-string`               | 6.26             | 4.81                | 9.67            | 6.56               |
| `--syntax-comment`              | 7.44             | 5.72                | 7.98            | 5.41               |
| `--foreground` (all other code) | 19.79            | 15.22               | 18.96           | 12.86              |

**How I computed them:** by hand, not from rendered pixels.

1. **oklch to linear sRGB:**
   - a = C·cos h, b = C·sin h;
   - l_ m_ s_ from the OKLab matrix, then cubed;
   - the OKLab-to-linear-sRGB matrix (Björn Ottosson's published coefficients), with a gamut check (all values fall inside 0..1).
2. **Relative luminance:** Y = 0.2126 R + 0.7152 G + 0.0722 B. For greys, Y = L³.
3. **Contrast ratio:** (Y₁ + 0.05) / (Y₂ + 0.05).
4. **The selection backgrounds:** composited in gamma-encoded sRGB, as browsers blend, then decoded.
   - Light: the `--foreground` channel encodes to 0.0394; 0.88 × 1 + 0.12 × 0.0394 = 0.8847, which decodes to Y = 0.7575.
   - Dark: 0.85 × 0.0394 + 0.15 × 1 = 0.1835, which decodes to Y = 0.0282.
5. **Light editor values:** the three light "on editor" values are from my #155 comment. The light "on selection" values use the same Y values: keyword 0.1051, string 0.1178, comment 0.0911.
6. **Dark values:** computed for this note:
   - keyword Y = 0.4718 (linear RGB 0.309, 0.473, 0.939);
   - string Y = 0.4630 (0.798, 0.392, 0.177);
   - comment Y = 0.3732;
   - dark foreground Y = 0.9557;
   - dark background Y = 0.0030.

**These "on selection" numbers are the conservative case.** They treat the coloured text as sitting on the selection colour unchanged. In the plan's layout the textarea, and so its selection, sits above the coloured layer. That tints the text along with the background, which in the light theme raises the ratio. I have not verified which way each browser paints it.

**Not computed:**

- Any ratio under forced colours: the plan switches the layer off there.
- Any ratio for iOS Safari's own selection handles.

**Selection visibility:** the selection itself is 1.30:1 against the white editor, and 1.47:1 against the dark one.

- I read WCAG 1.4.11 as not covering the text selection highlight. I am not certain of that reading.
- If the owner or qa finds the selection hard to see, the light alpha cannot go much above 12% without breaking the string colour's 4.5:1. The fix would then be a darker string colour, which is a new proposal.

**Dark mode is still not designed** (`tokens.md` section 3, "Not decided here", line 108). The dark values above exist only because plan line 232 asks for light and dark. I have not checked whether anything on the site switches `.dark` on (`globals.css` line 112 defines it).

### Meaning does not rest on colour alone (WCAG 1.4.1)

The text itself marks every coloured class:

- a keyword is a reserved word;
- a string has its quotes;
- a comment starts with `#`, and is italic if the width test passes.

The colours are an aid on top of that. Under forced colours, before the layer paints, and above its size limit, the editor is single-colour (plan line 232). Nothing is lost, because nothing relied on colour.

**The italic needs a test before it ships.** The layer only works if every glyph sits exactly under the textarea's glyph. I do not know whether the loaded Geist Mono has a true italic with the same advance width, or whether the browser will slant it synthetically.

The implementer should measure that a comment line in the layer is as wide as the same text in the textarea. If it is not, comments stay regular, grey and marked by `#`, with no other change.

### One alternative: four classes

The same three colours, with **decorators** (`@name`) also in `--syntax-keyword`.

- **For:** a decorator changes what the following `def` does, much as a keyword does, and it needs no new hue.
- **Against:** decorators are rare in the early courses. Colouring them like keywords may suggest that `@` is a keyword.

I recommend the three-class palette. A six-class palette (numbers and definition names in their own hues) is not offered: it needs further hues that collide for colour-blind readers.

---

## 6. Shared bar on the lesson page (TB1) and Review in the bar (V2)

**TB1: nothing needed.** The bar takes its labels from `nav.path` and `nav.course`:

- en "Path", "Course";
- ru "Путь", "Курс";
- uz "Yo‘l", "Kurs".

These are at `messages/*.json` lines 268 to 269 and in `top-bar.tsx` lines 26 to 35. The brand's name is hidden below 720px (`top-bar.tsx` line 23).

**Continue:** I found no top-bar "Continue" key in `messages/en.json` at fbaa0ea; it belongs to H1.

- If H1's key is not there when TB1 is built, use en "Continue", ru "Продолжить", uz "Davom etish". These are the verbs `course.continue` already uses (line 72).

**V2: one new key, and the order.**

| key          | en     | ru         | uz (draft) |
| ------------ | ------ | ---------- | ---------- |
| `nav.review` | Review | Повторение | Takrorlash |

- **Order:** Path, Course, Review, Continue, as drawn (`prototype-review.html` lines 913 to 916). Row V2 notes that this place is the prototype's, not the owner's.
  - Continue stays last, so at 320px it is the item that wraps to the second line.
  - Every link stays 44px tall. The current page keeps `aria-current="page"`.
- **Line count:** my estimate is still that the four labels need about 355px in English and more in Russian (note, line 142). So at 320px the bar is two lines after V2, as answer review 2 (a) allows, and one line before it. I have not measured this.
- **No shorter labels are needed.** Two lines are allowed, so I would not shorten "Повторение" to fit.

---

## Could not verify

- Anything rendered: the 320px line counts, label widths, the italic width, and the selection's look in each browser.
- How each browser paints a translucent `::selection` over transparent textarea text, above or below the layer. My on-selection ratios are the conservative case.
- Whether Geist Mono as loaded has a true italic.
- Whether anything turns `.dark` on today.
- What the project route will count as a character, and whether the practice code route saves code. Neither route is built at fbaa0ea, as far as I read.
- Whether the clearing removes a signed-out learner's own quiz answers in every case. The plan's table (lines 314 to 321) covers lesson drafts; how quiz answers join those rules waits for security's answer (row QZ2).
- The quiz, practice and Run key names in ru and uz. The new keys do not exist yet; the names above are suggestions.

---

## For the owner to approve

1. **Project page, Free plan.** The sentence becomes "On the Free plan, you check your project yourself.", with no rubric and no "Not available yet." after it, because what it describes is already true. The other choice is "On the Free plan, your project is not reviewed: you check it yourself." The Learner and Coached sentences stay as drawn, each with "Not available yet."
2. **Quiz page.**
   - The lead ends "There is no time limit. Your answers are kept on this device until you submit them or sign out." In a browser that keeps nothing, it ends "…Your answers are kept only while this page is open."
   - The signed-out message becomes "You are signed out. Sign in again, then press Submit answers on this page. Keep this page open: your answers are on it."
3. **Editor colours.**
   - Three colours only: keywords medium blue, text in quotes amber-brown, comments grey (in italic if it lines up exactly).
   - Everything else stays near-black: numbers, names, decorators.
   - A selection is a light grey tint.
   - Each colour is at least 4.8:1 against the editor and against a selection, in light and in dark (calculated, not measured on screen).
   - The other choice adds decorators to the blue.
