# Wording and tokens after the owner's answers of 2026-12-12

Designer, 2026-12-13. This note follows decision 0027 (`docs/decisions/0027-owner-decisions-2026-12-12.md`). It gives wording and tokens for screens the owner has already approved. It adds no screen and changes no prototype.

Line numbers: variant C's citations ("en line 266" and "line 67") are at commit 41741c6; every other line citation in this note is at fbaa0ea and has moved since #181 merged. I have not renumbered them.

Items 1, 3 and 5 are for the owner to approve. They are listed in plain language at the end. Every uz string is a draft until a native speaker reviews it (CLAUDE.md rule 5). The ru strings are my drafts too.

## What I read

- Decision 0027: in full.
- `docs/plans/phase-2.md`:
  - line 226 (section 4.3, the keys: "Ctrl+Left what Previous does (nothing on lesson 1)");
  - line 232 (L2c);
  - lines 300 to 321 (the per-user draft rules and the sign-in page's clearing);
  - section 7.0 (lines 673 to 709; the top bar at line 696);
  - section 7.2's practice paragraph (line 747);
  - section 7.3's brief for answers on the device (line 756) and its working text (line 762);
  - section 7.4 (line 770) and the answered question at line 1142 (P1);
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
- `messages/en.json`, `ru.json` and `uz.json`: `plans` (lines 13 to 16), `nav` (265 to 270), `course.continue` (72), `lesson.storageOff`, `lesson.stopped` and `lesson.signedOut` (161 to 163), and `lesson.recheck`, `lesson.changed` and `lesson.starter` (167 to 179).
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

**Owner's answer, 2026-12-13 (decision 0031, 4 B):** version 1b is chosen: "On the Free plan, your project is not reviewed: you check it yourself.", with no second line. This changes P1 (b) for the Free plan only; the Learner and Coached sentences keep "Not available yet."

**Where and when:**

- **Where:** the project page's "Review" section, under its heading (`prototype-project.html` lines 696 to 700). The learner sees only their own plan's sentence.
- **State:** a learner on the Free plan, in every state of the page.

**What changes:** today's Free sentence is "On the Free plan, you check your project yourself against the rubric." followed by "Not available yet." (prototype lines 698 to 699).

The owner's P1 (b) keeps "Not available yet." after each plan's sentence and drops the rubric promise from the Free sentence (plan line 1142). Section 7.4 (line 770) and row J1's check ("'Not available yet.' after each plan's sentence", line 1234) require the second line.

The Learner and Coached sentences, each with "Not available yet.", stand as drawn (lines 1562 to 1573).

### 1a. The version that conforms to P1 (b): J1 builds this one unless the owner approves 1b

The Free sentence promises the self-check the owner named in 0011 answer 14 ("Free sees a self-check"), without the rubric. "Not available yet." then has something to refer to: no self-check exists on the page.

- Sentence:
  - en: On the Free plan, your project gets a self-check.
  - ru: На бесплатном тарифе для проекта есть самопроверка.
  - uz (draft): Bepul tarifda loyihangiz uchun o‘z-o‘zini tekshirish bor.
- The second line, the same for all three plans:
  - en: Not available yet.
  - ru: Пока недоступно.
  - uz (draft): Hozircha mavjud emas.

No message key holds "Not available yet." at fbaa0ea, so its ru and uz are new drafts too.

### 1b. Recommended, a departure from P1 (b): one sentence and no second line

- en: On the Free plan, your project is not reviewed: you check it yourself.
- ru: На бесплатном тарифе проект никто не проверяет: вы проверяете его сами.
- uz (draft): Bepul tarifda loyihangizni hech kim tekshirmaydi: uni o‘zingiz tekshirasiz.

**Why I recommend it:**

- It is true today and stays true until rubrics or a self-check tool exist. Each learner ticks the items themselves.
- 1a sends a Free learner looking for a self-check the page does not have, which is the problem the owner's P1 was meant to stop with the rubric.
- qa prefers this wording for the same reason. It replaces my first draft ("On the Free plan, you check your project yourself."), which said less plainly that no one else looks at the project.
- "Not available yet." after a true sentence would say that something is missing when nothing is.

**It changes the owner's answer P1 (b),** which puts "Not available yet." after every plan's sentence. It is for the owner to approve. Until they do, J1 builds 1a.

The ru and uz plan names in both versions follow `plans.free` (ru "Бесплатный", uz "Bepul", line 14).

---

## 2. Project page: a link that is too long

**Where and when:**

- **Where:** under the link field, in the same `p.msg.bad` slot as the existing "not a full web address" message (`prototype-project.html` lines 1448 to 1451).
- **Accessibility:** same `aria-invalid="true"` on the input, the same `aria-describedby` to the message, and the same ✗ prefix.
- **State:** "Save link" was pressed with a link longer than the limit. The working limit is 500 characters; it is the main session's number, not the owner's (decision 0027, line 142).

The message:

- en: ✗ This link is too long: the limit is {max, number} characters. Paste a shorter link to the same work, for example from the site's own Share or Copy link button.
- ru: ✗ Ссылка слишком длинная: можно не больше {max, number} символов. Вставьте более короткую ссылку на ту же работу, например из кнопки «Поделиться» или «Копировать ссылку» на самом сайте.
- uz (draft): ✗ Havola juda uzun: ko‘pi bilan {max, number} ta belgi. Shu ishga qisqaroq havola qo‘ying, masalan, saytning o‘zidagi «Ulashish» yoki «Havolani nusxalash» tugmasidan.

**Why:**

- It names the limit and one action, as the existing message does.
- The "for example" clause tells a learner where a shorter link comes from (qa's N1).
- `{max}` comes from the same constant the server checks, so the owner can change the number without a wording change.

**For the implementer:**

- **Which message wins when both apply:** a link that is too long and also does not start with `https://` gets this message. Fixing the start alone would not make it acceptable.
- **"Characters":** the message says characters, so the limit should count what a person sees as characters. I have not read the project route (it is not built), so I cannot say what it will count.

---

## 3. Quiz page (QZ2): two strings made untrue by Q6 (b)

**Owner's answer, 2026-12-13 (decision 0031):** 1.1 A (the lead's two endings, 3a), 1.2 A, 1.3 A, 1.4 A and 1.5 A (the signed-out, stopped-page and in-flight messages, 3b) and 2 A (the last-attempt line, 3c) are approved, in English, as decision 0031 quotes them, which is the text where this note's variants differ in wording. The ru and uz were not shown to the owner and remain drafts; the uz needs a native reviewer. 3 A: the small-phone trim is decided later, from a 320px screenshot with and without it, once the done-course state is built.

Under Q6 (b), unsent answers are kept on this device, per user, under the lesson drafts' rules, and removed on submit.

The quiz brief says the `cc:` prefix "is what sign-out and the sign-in page clear" (plan line 756). So answers do not survive an explicit sign-out on this device. With storage switched off, nothing is kept on the device, and the answers live only on the open page.

### 3a. The lead (quiz page, under the title; all states with questions)

The lead currently ends: "There is no time limit; your answers stay in this tab until you submit." (`prototype-quiz.html` lines 595 to 596, 1333 to 1334).

The replacement keeps everything before "There is no time limit" and ends with one of two variants.

**Storage works:**

- en: There is no time limit. Your answers are kept on this device until you submit them or sign out.
- ru: Ограничения по времени нет. Ваши ответы хранятся на этом устройстве, пока вы их не отправите или не выйдете из аккаунта.
- uz (draft): Vaqt cheklovi yo‘q. Javoblaringiz ularni yuborguningizcha yoki akkauntdan chiqquningizcha shu qurilmada saqlanadi.

**Storage off:**

- en: There is no time limit. Your answers are kept only while this page is open.
- ru: Ограничения по времени нет. Ваши ответы сохраняются, только пока эта страница открыта.
- uz (draft): Vaqt cheklovi yo‘q. Javoblaringiz faqat shu sahifa ochiq turganda saqlanadi.

**Why:**

- Each variant says only what holds in its case.
- "or sign out" is there because the clearing removes the answers (plan line 756).
- Answers removed for another user are not this learner's concern, so the lead does not mention them.

**For the implementer:**

- The server cannot know whether storage works, so it renders the first variant.
- The page swaps in the second **after hydration if storage is refused, and also on the first write that fails** (storage full, or refused later). After the swap it does not swap back.
- That is one sentence in the same place, so at most one line of text changes, once.
- **A course already passed (the architect's ruling A1, 2026-12-13).** On a quiz the learner has already passed, the lead always ends with the storage-off sentence ("…kept only while this page is open."), whatever the browser can do, because the page writes no copy there and a retake is practice. The wording is unchanged and is a proposal the owner has not approved.
- **The lead on QZ2b (the architect's ruling of 2026-12-13).** "Your answers are kept on this device until you submit them or sign out" is false on a QZ2b page, which keeps nothing on the device. The architect ruled that QZ2b shows the storage-off sentence for every learner, with no swap: "There is no time limit. Your answers are kept only while this page is open." (ru "Ограничения по времени нет. Ваши ответы сохраняются, только пока эта страница открыта."; uz draft "Vaqt cheklovi yo‘q. Javoblaringiz faqat shu sahifa ochiq turganda saqlanadi."). QZ2c brings back the "Storage works" form and the swap rules above. The wording stays a proposal the owner has not approved.
- **Security's clarification, 2026-12-13.** The storage-off sentence ("…kept only while this page is open.") is also shown while the page has no "same" answer to its confirmation (opened offline, or a 401 at page load), and swaps to the kept-on-this-device sentence only once "same" arrives and the copy has been read. This follows from security's condition that the page must not say the answers are kept on the device while it is not writing them. The wording of both sentences is unchanged and is still a proposal.
- If the architect prefers no swap, the lead can end at "There is no time limit.", and the storage-off sentence becomes its own line, as the lesson page's `lesson.storageOff` does (en line 161). That key speaks of code saved to the account, so the quiz would need its own key. That is the architect's call.

**uz word for "account":** the uz strings here use "akkaunt", as `lesson.storageOff` does ("akkauntingizga", uz line 161). `lesson.stopped` and `lesson.signedOut` (uz lines 162 to 163) say "hisobdan chiqdingiz" / "hisobdan chiqqansiz" for signing out. The native reviewer should pick one word for both pages.

### 3b. The signed-out messages

Today it reads: "✗ You are signed out. Sign in again, then press Submit. Your answers stay in this tab." (`prototype-quiz.html` lines 1526 to 1527).

My first replacement ("Sign in again, then press Submit answers on this page. Keep this page open: your answers are on it.") can be false, for two reasons:

- after an explicit sign-out in this tab or another, the lesson rules that Q6 (b) adopts stop the page, and a stopped page sends nothing, even after the same learner signs in again (L3b-2a); a reload then finds nothing, because the device copy was cleared;
- the bar's Sign in link in the same tab leaves the page, against "Keep this page open".

**Which variant applies is not mine to decide.** Whether a quiz page may still submit after the same learner signs in again is for security and the architect to rule under QZ2's brief (plan line 756, "security's to confirm or change"). Both variants are below, so the implementer has text whichever way the ruling goes. Security ruled on 2026-12-13 (plan section 7.3): variant A is for a session that simply expired, variant B is for a sign-out on the device, and a third state, another account signed in on the device, gets variant C below.

#### Variant A: the page may submit after the same learner signs in again

Shown under Submit answers when a submit is refused because the session is gone, and the page has not stopped.

- en: ✗ You are signed out, so your answers were not accepted. They are still on this page: keep this tab open. [Sign in in a new tab], then come back here and press Submit answers.
- ru: ✗ Вы вышли из аккаунта, поэтому ответы не приняты. Они остались на этой странице: не закрывайте эту вкладку. [Войдите в новой вкладке], затем вернитесь сюда и нажмите «Отправить ответы».
- uz (draft): ✗ Siz akkauntdan chiqqansiz, shuning uchun javoblar qabul qilinmadi. Ular shu sahifada qoldi: bu oynani yopmang. [Yangi oynada kiring], so‘ng shu yerga qaytib, «Javoblarni yuborish»ni bosing.

**For the implementer:**

- The bracketed words are a link to the sign-in page that opens a new tab (`target="_blank"`, `rel="noopener"`). The words say "new tab", so nobody is surprised by it (WCAG 3.2.5, advisory).
- A sign-in link from the email also opens a tab of its own. The learner comes back to this tab either way.
- The line promises only the page. That holds with storage on or off, and after a clearing.

**Why:**

- It says what happened and what is safe. The answers were not accepted: the Submit answered 401 carried them, and the server stored and graded nothing. The answers are still on this page. "Not accepted" is the word variants B and C use, so all three messages describe a refused Submit the same way.
- It gives a way to sign in that does not leave the page.

#### Variant B: the page has stopped

This is the QZ2c form: the sign-out has just cleared a device copy.

Shown at once when the page stops after a sign-out, as the lesson's stopped line is (L3b-2a), not only when Submit is pressed. It goes in the quiz's message place under Submit answers. Whether Submit stays enabled on a stopped page is the architect's.

- en: ✗ This page has stopped because you signed out, and it will not send your answers, even if you sign in again. Answers not yet accepted were not recorded and do not count as an attempt. They are no longer kept on this device and will be gone once you reload or leave this page: note any you want to keep, then reload the page and sign in again.
- ru: ✗ Эта страница остановлена, потому что вы вышли из аккаунта, и она не отправит ваши ответы, даже если вы войдёте снова. Ответы, которые ещё не были приняты, не записаны и не засчитываются как попытка. На этом устройстве они больше не хранятся и исчезнут, когда вы перезагрузите страницу или уйдёте с неё: запишите нужные ответы, затем перезагрузите страницу и войдите снова.
- uz (draft): ✗ Bu sahifa to‘xtatildi, chunki siz akkauntdan chiqdingiz: qayta kirsangiz ham, u javoblaringizni yubormaydi. Hali qabul qilinmagan javoblar qayd etilmadi va urinish sifatida hisoblanmaydi. Ular endi shu qurilmada saqlanmaydi va sahifani qayta yuklaganingizda yoki undan chiqib ketganingizda yo‘qoladi: keraklilarini yozib oling, so‘ng sahifani qayta yuklang va qayta kiring.

**Why:**

- It says what happened (the page stopped, and will not send even after signing in again). It says what is lost: the device copy, and the on-page copy once the page is reloaded or left. And it says what is not lost: answers not yet accepted used no attempt.
- "Answers not yet accepted were not recorded and do not count as an attempt" stays true when an earlier Submit from this page was stored. Its result card stays on screen, and the sentence does not speak of it. It is also true after a Submit answered 401, which carried the answers but stored nothing.
- It says what to do next, as `lesson.stopped` does for code (en line 162).
- It now carries "even if you sign in again", as the QZ2b form does, because both forms stop the same way.

#### Variant B, QZ2b form (a proposal, not approved by the owner)

For QZ2b, which has no device copy. The existing variant B above is the QZ2c form. A page stopped after a sign-out; no answers are kept on the device.

- en: ✗ This page has stopped because you signed out, and it will not send your answers, even if you sign in again. Answers not yet accepted were not recorded and do not count as an attempt. They stay on this page until you reload or leave it: note any you want to keep, then reload the page and sign in again.
- ru: ✗ Эта страница остановлена, потому что вы вышли из аккаунта, и она не отправит ваши ответы, даже если вы войдёте снова. Ответы, которые ещё не были приняты, не записаны и не засчитываются как попытка. Они видны на этой странице, пока вы её не перезагрузите или не уйдёте с неё: запишите нужные ответы, затем перезагрузите страницу и войдите снова.
- uz (draft): ✗ Bu sahifa to‘xtatildi, chunki siz akkauntdan chiqdingiz: qayta kirsangiz ham, u javoblaringizni yubormaydi. Hali qabul qilinmagan javoblar qayd etilmadi va urinish sifatida hisoblanmaydi. Ular sahifani qayta yuklaguningizcha yoki undan chiqib ketguningizcha shu yerda ko‘rinib turadi: keraklilarini yozib oling, so‘ng sahifani qayta yuklang va qayta kiring.

**Why:**

- It makes no claim about the device. "They stay on this page until you reload or leave it" is true on QZ2b, where the page is the only copy. It is also true on QZ2c, where the sign-out has already cleared the device copy. So this form could replace the QZ2c form as well, if a single key is wanted.
- "It will not send your answers, even if you sign in again" says what the page will not do. That way the learner does not sign in elsewhere and come back expecting Submit to work, as they may after variant A.
- "Answers not yet accepted were not recorded and do not count as an attempt" is true whether or not an earlier Submit was stored (its result card stays) and after a Submit answered 401 (sent, not stored).
- It says what is safe, for how long, and the way on: note the answers, reload, sign in again. This matches `lesson.stopped` for code.
- uz keeps "akkauntdan chiqdingiz", as in the other quiz drafts. The native reviewer's choice between "akkaunt" and "hisob" (section 3a) applies here too.

**Variant A and variant C:** no change needed on a page with no device copy; every claim in them is about the open page.

**Open, the designer's remark (undecided):** the QZ2b form could replace the QZ2c form as well, if a single key is wanted.

**The designer recommends one key, the QZ2b form, for both QZ2b and QZ2c (a proposal for the owner, not decided; until decided, the plan keeps both forms).** Its text claims only what holds on every stopped page: it will not send, answers not yet accepted were not recorded, and they stay on this page until reloaded or left. That is true whether a device copy existed, was cleared, or was never written (storage off, or a course already passed). Two keys would need a rule tracking whether a copy was ever written, and the only thing the second key adds is a device clause the learner cannot act on.

#### Variant C: another account is signed in on this device (a proposal, not yet approved by the owner)

From security's ruling: the page confirms its user and finds that another account is signed in on this device. The page stops, Submit answers is disabled, and this one line says why. It is shown at once, in the quiz's message place under Submit answers, as variant B is.

- en: ✗ This page has stopped because a different account is signed in on this device. Answers from this page not yet accepted were not recorded and do not count as an attempt. To take this quiz, sign out of that account, sign in with your own, then open this quiz again.
- ru: ✗ Эта страница остановлена: на этом устройстве выполнен вход в другой аккаунт. Ответы с этой страницы, которые ещё не были приняты, не записаны и не засчитываются как попытка. Чтобы пройти тест, выйдите из того аккаунта, войдите в свой и снова откройте этот тест.
- uz (draft): ✗ Bu sahifa to‘xtatildi: shu qurilmada boshqa akkauntga kirilgan. Bu sahifadagi hali qabul qilinmagan javoblar qayd etilmadi va urinish sifatida hisoblanmaydi. Testni topshirish uchun o‘sha akkauntdan chiqing, o‘z akkauntingizga kiring va bu testni qaytadan oching.

**Why:**

- It names no account and gives no hint of whose it is. It says only "a different account" and "that account", as `refusal.other_user` (en line 266) does for lessons.
- "Answers from this page not yet accepted were not recorded and do not count as an attempt" is true in every case: when nothing was sent, after a refused Submit (sent, nothing stored), and when an earlier Submit was stored. In that last case the result card stays on screen and the sentence does not speak of it.
- It tells the learner what to do, step by step: sign out of the other account, sign in as themselves, then open the quiz again. Under security's ruling a stopped page never sends, even after the right learner signs in, so a fresh page is the only way on.
- It says nothing about whether the answers were kept, or what the reopened quiz will show. It promises only what holds in every case.
- "Test" in ru and uz follows `course.quiz` (ru "Тест", uz "Test", line 67).

**Button names:** the button is "Submit answers" in the prototype (line 1524). The ru and uz button names above are my drafts; the quiz keys do not exist yet. They must match whatever the quiz page's button key says.

---

#### A Submit in flight when the page stops (a proposal, not approved by the owner)

Each full message is the variant's opening sentence, then the outcome line, then a last sentence that fits that outcome. A refusal shows the normal stop line (and, by security's C4, `failed`, a network error after sending and any unrecognised answer show the (c) lines). The designer used the QZ2b wording of variant B, following the one-key recommendation.

##### Opening sentences

Variant B, in these three states (the designer changes "it will not send your answers" to "it will not send anything more", because beside (b) the former reads as a contradiction; the designer notes this wording could replace B's opening everywhere, which would keep one key: undecided):

- en: This page has stopped because you signed out, and it will not send anything more, even if you sign in again.
- ru: Эта страница остановлена, потому что вы вышли из аккаунта, и больше ничего не отправит, даже если вы войдёте снова.
- uz (draft): Bu sahifa to‘xtatildi, chunki siz akkauntdan chiqdingiz: qayta kirsangiz ham, u boshqa hech narsa yubormaydi.

Variant C, unchanged:

- en: This page has stopped because a different account is signed in on this device.
- ru: Эта страница остановлена: на этом устройстве выполнен вход в другой аккаунт.
- uz (draft): Bu sahifa to‘xtatildi: shu qurilmada boshqa akkauntga kirilgan.

##### (a) While the Submit has no answer yet (no last sentence; replaced within 10 seconds by (b), (c) or the refusal stop line)

- en: Checking whether your answers were accepted: this takes a few seconds.
- ru: Проверяем, были ли приняты ваши ответы: это займёт несколько секунд.
- uz (draft): Javoblaringiz qabul qilinganini tekshiryapmiz: bu bir necha soniya oladi.

##### (b) The Submit was answered 200 and stored

Middle line, with no order in time (the server can store the attempt after the page has already stopped):

- en: Your answers were accepted, and they count as an attempt.
- ru: Ваши ответы приняты и засчитаны как попытка.
- uz (draft): Javoblaringiz qabul qilindi va urinish sifatida hisoblanadi.

Last sentence under B:

- en: Sign in again and open this quiz to see your result.
- ru: Войдите снова и откройте этот тест, чтобы увидеть результат.
- uz (draft): Natijani ko‘rish uchun qayta kiring va bu testni oching.

Last sentence under C:

- en: To see your result, sign out of that account, sign in with your own, then open this quiz again.
- ru: Чтобы увидеть результат, выйдите из того аккаунта, войдите в свой и снова откройте этот тест.
- uz (draft): Natijani ko‘rish uchun o‘sha akkauntdan chiqing, o‘z akkauntingizga kiring va bu testni qaytadan oching.

##### (c) The page could not find out (no answer within 10 seconds, `failed`, a network error after sending, an unrecognised answer)

Middle line, true in all four cases:

- en: This page could not find out whether your answers were accepted.
- ru: Странице не удалось узнать, приняты ли ваши ответы.
- uz (draft): Sahifa javoblaringiz qabul qilinganini aniqlay olmadi.

Last sentence under B (keeps "note your answers", because they may not have been accepted):

- en: They stay on this page until you reload or leave it: note any you want to keep, then sign in again and open this quiz to check.
- ru: Они видны на этой странице, пока вы её не перезагрузите или не уйдёте с неё: запишите нужные ответы, затем войдите снова и откройте этот тест, чтобы проверить.
- uz (draft): Ular sahifani qayta yuklaguningizcha yoki undan chiqib ketguningizcha shu yerda ko‘rinib turadi: keraklilarini yozib oling, so‘ng qayta kiring va tekshirish uchun bu testni oching.

Last sentence under C:

- en: To check, sign out of that account, sign in with your own, then open this quiz again.
- ru: Чтобы проверить, выйдите из того аккаунта, войдите в свой и снова откройте этот тест.
- uz (draft): Tekshirish uchun o‘sha akkauntdan chiqing, o‘z akkauntingizga kiring va bu testni qaytadan oching.

##### Screen reader

- The stop message sits in one container that is on the page from load and empty until needed: `aria-live="polite"` with `aria-atomic="true"`. It is not `role="alert"`.
- Its text changes at most twice: once to the (a) message when the page stops, then once to (b), (c) or the refusal stop line. Each change replaces the whole message, so it is read once and never repeated.
- The (a) text is static: no animated dots, no countdown, no "still checking" re-insert. A visual spinner, if there is one, is `aria-hidden`.
- If the stopped line moves focus to itself, do one or the other, not both: focus once on the first change and keep the region polite, but do not move focus again on the second change.

##### Why

- Each full message says what happened, what became of the answers, and the one thing to do.
- "Accepted" is used throughout, as in A, B and C.
- (b) says the answers count as an attempt only when the server answered that it stored one. It claims no order in time, because the server can store the attempt after the page has already stopped. "Will not send anything more" is about the page from now on, so the two do not conflict. It is never shown beside the "do not count as an attempt" sentence.
- "Will not send anything more" keeps B's promise.
- (b) sends the learner to the quiz for the result, because a stopped page draws no result card (the architect's ruling).
- (c) says only that the page could not find out. It is true for no answer within 10 seconds, a server error, a network error after sending, and an answer the page does not recognise. In each case the answers may have been stored, so it keeps "note your answers" under B and sends the learner to check.
- C still names no account: "that account" and "your own" only.
- (a) has no instruction, because the only thing to do is wait, and the line says how long.

### 3c. The last attempt, on load (the designer's wording, 2026-12-13; approved by the owner on 2026-12-13, decision 0031, 2 A, English only)

The architect's ruling of 2026-12-13 (plan section 7.3, fifth set) says what the line holds. The designer checked this wording against the approved quiz prototype (`docs/business/design/prototype-quiz.html`: state A's head, state F's result, state I's done course). It replaces the architect's working text. The owner approved the English lines ("Your last attempt: 5 of 10 right. 7 are needed to pass." after a fail, "Your last attempt: 8 of 10 right. Passed." after a pass); the ru and uz below are the designer's drafts, were not shown to the owner, and the uz needs a native reviewer.

#### The line

After a fail:

- en: Your last attempt: {score} of {total} right. {needed, plural, one {# is} other {# are}} needed to pass.
- ru: Последняя попытка: правильных ответов — {score} из {total}. Чтобы сдать тест, нужно {needed}.
- uz (draft): Oxirgi urinish: {total} ta savoldan {score} tasi to‘g‘ri. Testdan o‘tish uchun {needed} ta kerak.

After a pass:

- en: Your last attempt: {score} of {total} right. Passed.
- ru: Последняя попытка: правильных ответов — {score} из {total}. Тест сдан.
- uz (draft): Oxirgi urinish: {total} ta savoldan {score} tasi to‘g‘ri. Testdan o‘tildi.

Agreement for any score from 0 to 10:

- en: "{score} of {total} right" reads correctly for 0, 1 and 10. Only "{needed} is/are" needs a plural, and the ICU plural covers a pass mark of 1. It is 7 today.
- ru: the sentence is built so that no word depends on the number. "правильных ответов — 5 из 10" puts the noun before the numbers; "из {total}" is the genitive with digits; "нужно {needed}" has no noun. So no plural forms are needed.
- uz: Uzbek nouns do not change after numerals. "{total} ta savoldan {score} tasi" follows the built `lesson.done` pattern ("{total} ta darsdan {done} tasi"). The native reviewer should confirm "0 tasi" and "Testdan o‘tildi".
- Word choice: "right" and "are needed" match the prototype's result card ("5 of 10 right", "7 are needed", state F).

#### Where it sits

The last line of the page head, directly above the first question: after the lead, and after the English-fallback notice when there is one. On a course already done (state I) the head reads: course eyebrow; "Quiz"; "✓ Done" chip; "You have passed this quiz, so Course 1 is done. You can take it again for practice; a new result does not change that."; "Go to Course N"; the fallback notice, when there is one; the lead; this line.

Why this order: after a failed retake of a passed quiz, the learner first reads that the course is done and that a new result does not change it, and only then the failed attempt's line, so the two read as cause and consequence, not as a contradiction. The line also sits next to the prefilled answers it concerns (Q1 (a)).

#### Look and screen reader

- A plain `<p>` in `--foreground`, at body size and regular weight.
- No colour of its own: no `--success` or `--danger`, no ✓ or ✗, no chip and no box (neutral, per the owner's Q5 (a)). "Passed" and "needed to pass" are words, so nothing rests on colour.
- No `role="status"`, no `aria-live`, no focus and no heading. It is read in document order, between the lead and Question 1, and is not announced on load.
- Server-rendered with the page, so it never appears or changes after load.

#### Why

- It shows exactly what the architect ruled: score, total, and whether the attempt passed or how many were needed; no per-question marks, no explanations, no date.
- It counts right answers in the learner's own terms ("5 of 10 right"), not points, as SPEC 13 requires.
- It is where the stopped-page message (b) sends the learner ("open this quiz to see your result").
- Its placement and the state I sentence before it keep "Done" and a failed practice retake from contradicting each other.

#### Crowding at 320 px (not measured by the designer)

- Done course after a failed retake: before Question 1 the head holds the eyebrow, title, chip, a three-line done paragraph, a 44 px button, a possible fallback notice, the lead (about six lines at 320 px in English, more in ru and uz) and this line (two lines). On a 320 × 568 screen Question 1 is likely pushed below the first screen. The bulk is the lead plus the done paragraph, which partly repeat each other. If the owner wants Question 1 visible, dropping the lead's "and passing marks this course done" on a done course would win back about one line; that changes an approved string, so it is for the owner.
- Ordinary fail: the line adds two lines under a six-line lead; the designer expects Question 1's legend still starts on the first screen at 320 px, not measured.

#### A known limit in the stopped-page message (c)

(c) sends the learner here "to check" whether their answers were accepted. With no date, a learner with an earlier stored attempt cannot tell whether the line shows the attempt in question or the earlier one. The architect ruled out a date (hydration; clocks) and accepted this limit on 2026-12-13, and qa agreed it is acceptable (the prefilled answers and the attempt limit are other signs). The designer's alternatives ("today", a relative time, or asking the learner to compare scores) are not adopted. Recorded as a known limit.

This line is not in the quiz prototype the owner approved on 2026-12-12. It is an addition to an approved screen: the owner sees it with QZ2b-1's screenshots before that part merges.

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

The owner's answer to practice 4 was "4 yes" (decision 0027, line 44). The words "as between lessons" are the plan's, not the owner's: decision 0027's table (line 80) and plan line 747 put the agreed option as Ctrl+Right and Ctrl+Left moving between tasks "as between lessons". On lessons, Ctrl+Left does what Previous does, which is nothing on lesson 1 (plan line 226, section 4.3).

- **Last task:** Ctrl+Right does what the filled "Back to course" does: it goes back to the course (`prototype-practice.html` lines 1227 to 1229). The key hint already reads "Ctrl + → back to the course" (line 1226).
- **First task:** Ctrl+Left does nothing, as on lesson 1. The "← Course" control (lines 1182 to 1186) stays the way back by click or Tab.
- **No key hint for Ctrl+Left:** the prototype shows only the Ctrl+→ hint.

**Why:**

- Both follow the lesson rule, so the keys behave the same on both pages.
- Ctrl+Right on the last task still never leaves a dead end.
- On lessons, the last lesson's Next is also "Back to course" (`src/components/content/lesson-nav.tsx` line 66).

**Conditions:**

- Inside the editor the keys do nothing special (practice 4).
- Offline, they go through the same guard as the links.

---

## 5. Python colours for the plain editor (L2c, #155)

**Owner's answer, 2026-12-13 (decision 0031, 5 A):** the three-class palette is approved as shown (keywords medium blue, text in quotes amber-brown, comments grey, the selection a light grey tint). The italic of comments is conditional: it stays only if the coloured text and the typed text line up within half a pixel in Chromium, Firefox and WebKit (the architect's rule), otherwise comments are upright grey. The dark values were not shown and are not approved by that answer.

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

- **Order:** Path, Course, Review, Continue, as drawn (`prototype-review.html` lines 913 to 916) and as plan line 696 reads it. Row V2 notes that this place is the prototype's, not the owner's.
  - Continue stays last, so at 320px it is the item that wraps to the second line.
  - Every link stays 44px tall. The current page keeps `aria-current="page"`.
- **Line count:** my estimate is still that the four labels need about 355px in English and more in Russian (note, line 142). So at 320px the bar is two lines after V2, as answer review 2 (a) allows, and one line before it. I have not measured this.
- **No shorter labels are needed.** Two lines are allowed, so I would not shorten "Повторение" to fit.

---

## 7. Project page gaps found before J1 (2026-12-13)

The designer's wording, 2026-12-13, for the gaps the J1 implementer found before building. Every line below is a draft and is not approved by the owner. Only the English is in the source for this section. The Russian and Uzbek drafts exist in the designer's report of 2026-12-13 and are to be added when J1b-1 is built, except the two pairs below that carry all three languages. The Uzbek needs native review. Items 1, 2, 3a, 3b and 3c are new wording on approved screens; item 4 departs from the owner's answer P2 until QZ2b-3 (plan section 15, rows J1b-1 and QZ2b-3).

### The course page and the path page (row J1c)

- `course.continueProject`
  - en: Continue: Project
  - ru: Продолжить: проект
  - uz (draft): Davom etish: loyiha
- `course.projectCount`
  - en: {done} of {total} done
  - ru: выполнено {done} из {total}
  - uz (draft): {total} tadan {done} tasi bajarildi
- Path page, with every lesson completed and an item unticked: reuse "Continue: Project". With every item ticked and no quiz page yet: "Go to Course {n}".

### The page's refusals (row J1b-1)

- `project.otherUser`
  - en: ✗ This page has stopped saving because another tab is now signed in to a different account. Copy any link you have not saved yet, then reload the page.
- `project.notFound` (on a save)
  - en: ✗ Not saved: this course's project is not open to you now. Go back to the course page and open it from there.
- `project.signedOut`
  - en: ✗ Not saved: you are signed out. Copy any link you have not saved yet, then sign in again and repeat it.
  - This changes what the project prototype's state F note planned.

### The link that is too long (row J1b-2)

- en: ✗ This link is too long: the limit is {max, number} characters. Paste a shorter link to the same work, for example from the site's own Share or Copy link button.
- The text is trimmed at both ends before counting, and the count is in Unicode code points.

### No "Next: Quiz" button until the quiz page is linked (row J1b-1)

The designer recommends, as the architect ruled on 2026-12-13, that the page has no quiz button until QZ2b-3. The primary action is a filled "Back to course" (`lesson.backToCourse`).

- `project.quizNotOpen`, while not every item is ticked
  - en: The course is done when its quiz is passed. The quiz is not open yet.
- `project.allDoneQuizNotOpen`, with every item ticked
  - en: Every item is done. The course is done when its quiz is passed; the quiz is not open yet.

### The page's sentence for an `invalid` answer (row J1b-2)

The architect's working text, 2026-12-13, which the designer words in J1b-2:

- en: This could not be saved. Check that the link is a full https:// address of at most 500 characters, or reload the page and try again.

### For the owner to approve

When J1b-1's screenshots are shown, the message must say: "Next: Quiz" is added, filled at all times as the owner answered, when the quiz page is linked (QZ2b-3); until then the page says the quiz is next. The owner was told on 2026-12-13 that this departs from the letter of P2 for a period. J1b-2 is the complete page.

### Not checked by the designer

- The line lengths at 320 px in Russian and Uzbek.
- That `aria-describedby` is read once.
- How the page stops after `other_user`.
- What browsers copy for addresses with non-ASCII characters.

---

## Could not verify

- Anything rendered: the 320px line counts, label widths, the italic width, and the selection's look in each browser.
- How each browser paints a translucent `::selection` over transparent textarea text, above or below the layer. My on-selection ratios are the conservative case.
- Whether Geist Mono as loaded has a true italic.
- Whether anything turns `.dark` on today.
- What the project route will count as a character, and whether the practice code route saves code. Neither route is built at fbaa0ea, as far as I read.
- How quiz answers join the clearing. Plan line 756 says the `cc:` prefix is what sign-out and the sign-in page clear, but that is the architect's brief, which awaits security. Whether a quiz page may submit after the same learner signs in again (3b's variants A and B) is part of the same ruling. Security has since ruled (2026-12-13, plan section 7.3); I have not checked this note's other sentences against that ruling beyond 3b.
- The quiz, practice and Run key names in ru and uz. The new keys do not exist yet; the names above are suggestions.
- QZ2b's plan item and code.
- That "accepted" matches the server exactly (an answered Submit that was stored, and nothing else).
- How the stopped line and a stored attempt's result card look together on screen.
- The QZ2c form of variant B says "no longer kept on this device". Where storage is off on QZ2c and nothing was ever kept, "no longer" is loose. The QZ2b form is true in every case, a further reason for one key (still undecided).
- The uz verbs in the three stop messages.
- The last attempt's line (3c), the designer's could-not-check items: any rendered measurement at 320 px, in any language (Question 1 may be pushed below the first screen on a done course after a failed retake; the lead and the done paragraph partly repeat each other, and dropping "and passing marks this course done" on a done course would win back about one line, which changes an approved string and is for the owner); that the server can supply score, total and pass mark for the newest attempt (the quiz page is not built); the ru and uz are drafts, the uz needs native review ("0 tasi" and "Testdan o‘tildi").
- Known limit: the stopped-page message (c) sends the learner to this line "to check"; with no date, a learner with an earlier stored attempt cannot tell whether it shows the attempt in question or the earlier one. The architect accepted this on 2026-12-13 and qa agreed; the designer's alternatives are not adopted.
- That a 401 Submit stores and grades nothing; that a passed course writes no device copy (both rest on the rulings); the ru and uz are drafts, the uz needs native review.
- Not checked in the in-flight lines: That opening the quiz after signing in shows a stored attempt's result (the quiz page is not built; rests on the architect's ruling and Q1 (a)); that a Submit in flight when another account signs in is stored under this learner and never the other account (security's ruling, not seen in code); whether the lesson's stopped line actually moves focus (only a `ref` was seen in `lesson-workspace.tsx`); the ru and uz are drafts, the uz needs native review.

---

## For the owner to approve

1. **Project page, Free plan. Answered 2026-12-13 (decision 0031, 4 B): 1b is chosen.** Your answer P1 (b) puts "Not available yet." after every plan's review sentence.
   - What J1 builds unless you say otherwise follows your answer exactly: "On the Free plan, your project gets a self-check." then "Not available yet."
   - My recommendation changes your answer P1 (b): the one sentence "On the Free plan, your project is not reviewed: you check it yourself.", with no "Not available yet." after it. It is true today, and it does not send a learner looking for a self-check tool that does not exist. qa agrees.
   - The Learner and Coached sentences stay as drawn, each with "Not available yet."
2. **Quiz page. Answered 2026-12-13 (decision 0031, 1.1 A to 1.5 A and 2 A): approved in English; 3 A: the small-phone trim is decided later from a 320px screenshot.**
   - The lead ends "There is no time limit. Your answers are kept on this device until you submit them or sign out." In a browser that cannot keep them, it ends "…Your answers are kept only while this page is open."
   - The signed-out message depended on a ruling by security: may a quiz page still send its answers after the same learner signs in again? Security ruled on 2026-12-13 (plan section 7.3) that both cases exist, so all three messages below would be built.
     - When the session simply expired: "You are signed out, so your answers were not accepted. They are still on this page: keep this tab open. Sign in in a new tab, then come back here and press Submit answers."
     - After a sign-out on the device, the page stops and says: "This page has stopped because you signed out, and it will not send your answers, even if you sign in again. Answers not yet accepted were not recorded and do not count as an attempt. They are no longer kept on this device and will be gone once you reload or leave this page: note any you want to keep, then reload the page and sign in again."
     - On the first version of the quiz page, which keeps nothing on the device, the lead ends "There is no time limit. Your answers are kept only while this page is open." A page stopped by a sign-out says: "This page has stopped because you signed out, and it will not send your answers, even if you sign in again. Answers not yet accepted were not recorded and do not count as an attempt. They stay on this page until you reload or leave it: note any you want to keep, then reload the page and sign in again."
     - When another account is signed in on the device, the page stops and says: "This page has stopped because a different account is signed in on this device. Answers from this page not yet accepted were not recorded and do not count as an attempt. To take this quiz, sign out of that account, sign in with your own, then open this quiz again."
     - On a quiz the learner has already passed, the lead always ends "…kept only while this page is open." (the architect's ruling A1), so practice-retake answers are not kept on the device.
     - If the learner had just pressed Submit when the page stopped, the page first says "Checking whether your answers were accepted: this takes a few seconds." It then says one of these: "Your answers were accepted, and they count as an attempt.", followed by how to sign in and see the result; or "This page could not find out whether your answers were accepted.", followed by how to sign in and check.
     - After a sign-out, the opening sentence in these states reads "…and it will not send anything more, even if you sign in again."
     - The last attempt, on load (the designer's wording; an addition to the approved quiz screen): when the learner has a stored attempt, the quiz page shows one neutral line above the questions: "Your last attempt: 5 of 10 right. 7 are needed to pass." after a fail, or "Your last attempt: 8 of 10 right. Passed." after a pass.
3. **Editor colours. Answered 2026-12-13 (decision 0031, 5 A): the three-class palette is approved; the italic is conditional on the half-pixel rule; the dark values were not shown and are not approved.**
   - Three colours only: keywords medium blue, text in quotes amber-brown, comments grey (in italic if it lines up exactly).
   - Everything else stays near-black: numbers, names, decorators.
   - A selection is a light grey tint.
   - Each colour is at least 4.8:1 against the editor and against a selection, in light and in dark (calculated, not measured on screen).
   - The other choice adds decorators to the blue.
