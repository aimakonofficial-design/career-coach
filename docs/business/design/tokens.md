# Design tokens

Status: draft by the designer agent, 2026-11-19, revised 2026-11-20 after review. Awaiting the owner's approval. Nothing is built from this yet.

Section 1 records what exists in `src/app/globals.css` and `src/components/ui/button.tsx` today. Section 2 lists additions, each marked **PROPOSED**; none of them is in the code.

**Brand is an open owner decision** (SPEC section 12, item 1). This document does not choose a product name, a logo or a brand colour. The palette is neutral grey on purpose. The prototypes show a plain square and the words "Product name (placeholder)" where a logo and name will go.

## 1. What exists today

### 1.1 Colour tokens (`:root` is light, `.dark` is dark)

| Token                                    | Light                                                           | Dark                                    | Use                                  |
| ---------------------------------------- | --------------------------------------------------------------- | --------------------------------------- | ------------------------------------ |
| `--background`                           | `oklch(1 0 0)`                                                  | `oklch(0.145 0 0)`                      | Page background                      |
| `--foreground`                           | `oklch(0.145 0 0)`                                              | `oklch(0.985 0 0)`                      | Body text                            |
| `--card` / `--card-foreground`           | `oklch(1 0 0)` / `oklch(0.145 0 0)`                             | `oklch(0.205 0 0)` / `oklch(0.985 0 0)` | Cards                                |
| `--popover` / `--popover-foreground`     | `oklch(1 0 0)` / `oklch(0.145 0 0)`                             | `oklch(0.205 0 0)` / `oklch(0.985 0 0)` | Menus, popovers                      |
| `--primary` / `--primary-foreground`     | `oklch(0.205 0 0)` / `oklch(0.985 0 0)`                         | `oklch(0.922 0 0)` / `oklch(0.205 0 0)` | The one filled button on a screen    |
| `--secondary` / `--secondary-foreground` | `oklch(0.97 0 0)` / `oklch(0.205 0 0)`                          | `oklch(0.269 0 0)` / `oklch(0.985 0 0)` | Secondary button fill                |
| `--muted` / `--muted-foreground`         | `oklch(0.97 0 0)` / `oklch(0.556 0 0)`                          | `oklch(0.269 0 0)` / `oklch(0.708 0 0)` | Quiet surface / secondary text       |
| `--accent` / `--accent-foreground`       | `oklch(0.97 0 0)` / `oklch(0.205 0 0)`                          | `oklch(0.269 0 0)` / `oklch(0.985 0 0)` | Hover surface                        |
| `--destructive`                          | `oklch(0.577 0.245 27.325)`                                     | `oklch(0.704 0.191 22.216)`             | Errors, destructive actions          |
| `--border`                               | `oklch(0.922 0 0)`                                              | `oklch(1 0 0 / 10%)`                    | Dividers, card outlines              |
| `--input`                                | `oklch(0.922 0 0)`                                              | `oklch(1 0 0 / 15%)`                    | Input outlines                       |
| `--ring`                                 | `oklch(0.708 0 0)`                                              | `oklch(0.556 0 0)`                      | Focus ring                           |
| `--chart-1` to `--chart-5`               | `0.87`, `0.556`, `0.439`, `0.371`, `0.269` lightness, no chroma | same                                    | Charts (not used by the prototypes)  |
| `--sidebar-*`                            | as in `globals.css`                                             | as in `globals.css`                     | Sidebar (not used by the prototypes) |

### 1.2 Radius

`--radius: 0.625rem` (10px). Derived: `sm` 0.6× (6px), `md` 0.8× (8px), `lg` 1× (10px), `xl` 1.4× (14px), and larger steps up to `4xl` 2.6×. Buttons use `rounded-lg` (10px).

### 1.3 Fonts

`--font-sans` is Geist and `--font-mono` is Geist Mono, both loaded by `src/app/[locale]/layout.tsx` with latin, latin-ext and cyrillic subsets. The prototypes use the system font stack instead, because a prototype may make no network request; letter widths will differ slightly from the built pages.

### 1.4 Button (`src/components/ui/button.tsx`)

Variants: `default` (filled primary), `outline`, `secondary`, `ghost`, `destructive`, `link`. Heights: `xs` 24px, `sm` 28px, `default` 32px, `lg` 36px. Text is `text-sm` (14px), weight 500. Focus: `ring-3` in `--ring` at 50% opacity plus a `--ring` border.

### 1.5 Type, spacing and breakpoints

`globals.css` does not define its own scales, so the Tailwind 4 defaults apply: a 4px spacing unit; text sizes 12, 14, 16, 18, 20, 24, 30px; breakpoints `sm` 640, `md` 768, `lg` 1024, `xl` 1280px.

## 2. PROPOSED additions

Every row here is a proposal. Contrast ratios are computed (oklch to linear sRGB, WCAG relative luminance); the full list is in `README.md`.

### 2.1 Colours

| Token (PROPOSED)                     | Light                                                   | Dark                           | Use                                                           | Why                                                                                                                                                                                 |
| ------------------------------------ | ------------------------------------------------------- | ------------------------------ | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--success`                          | `oklch(0.45 0.12 150)` (about `#09672e`)                | not defined yet                | "Passed", done marks, "ahead"                                 | 7.04:1 on white, so it works as text and as a fill under white text                                                                                                                 |
| `--success-soft`                     | `oklch(0.95 0.04 150)` (about `#dcf7e1`)                | not defined yet                | Background of the pass card and the Done chip                 | `--success` on it is 6.16:1                                                                                                                                                         |
| `--danger`                           | `oklch(0.5 0.19 27)` (about `#b7191c`)                  | not defined yet                | "Failed" verdict text and border                              | 6.62:1 on white. The existing `--destructive` lies slightly outside sRGB and computes to about 4.76:1 on white after clipping, too close to the 4.5 limit to rely on for small text |
| `--danger-soft`                      | `oklch(0.96 0.02 27)` (about `#ffedeb`)                 | not defined yet                | Background of the failed-result card                          | `--danger` on it is 5.86:1                                                                                                                                                          |
| `--subtle-foreground`                | `oklch(0.45 0 0)` (about `#555555`)                     | not defined yet                | Secondary text on `--muted` and tinted surfaces               | `--muted-foreground` on `--muted` is 4.34:1 and fails AA; this is 6.82:1                                                                                                            |
| `--border-strong`                    | `oklch(0.556 0 0)` (same value as `--muted-foreground`) | not defined yet                | Outline of inputs, the editor, outline buttons, not-done dots | `--border` on white is 1.26:1; a control's boundary needs 3:1 (WCAG 1.4.11). This is 4.73:1                                                                                         |
| `--console` / `--console-foreground` | `oklch(0.205 0 0)` / `oklch(0.985 0 0)`                 | same in both themes (proposed) | Console surface and text                                      | 17.16:1                                                                                                                                                                             |
| `--console-ok`                       | `oklch(0.8 0.15 150)`                                   | same                           | Passing line in the console                                   | 10.14:1 on `--console`                                                                                                                                                              |
| `--console-bad`                      | `oklch(0.8 0.11 27)`                                    | same                           | Failing line in the console                                   | 9.19:1 on `--console`                                                                                                                                                               |
| `--console-dim`                      | `oklch(0.708 0 0)`                                      | same                           | Secondary console text                                        | 6.91:1 on `--console`                                                                                                                                                               |

"Current" has no colour of its own (PROPOSED): the current lesson is a 2px `--foreground` outline with a bold number. Reason: with no brand colour chosen, a third hue would be a brand decision by the back door. State is never carried by colour alone: done is a check mark, current is a bold number in a heavy ring, not done is a plain number.

### 2.2 Type scale (PROPOSED, as used in the prototypes)

All sizes are set in `rem`, so they scale together with the reader's browser setting. The pixel values below assume the default of 16px. Nothing is smaller than 14px.

| Role                                                                                                 | Size / line height                                                                        | Weight         |
| ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | -------------- |
| Page title (`h1`)                                                                                    | 1.75rem (28px) / 1.2 on course and path; 1.5rem (24px) / 1.25 on the lesson and on phones | 700            |
| Section title (`h2`)                                                                                 | 1.125rem (18px) on course and path; 1rem (16px) inside the lesson panes                   | 700            |
| Card title (`h3`)                                                                                    | 1rem (16px)                                                                               | 600            |
| Body                                                                                                 | 1rem (16px) / 1.55, line length capped at 62 to 66 characters                             | 400            |
| Secondary text (eyebrows, dates, statuses, hints, chips, tags, numbers in marks and dots, key hints) | 0.875rem (14px)                                                                           | 400 to 700     |
| Button                                                                                               | 0.9375rem (15px)                                                                          | 500 (Run: 600) |
| **Editor (monospace)**                                                                               | 1rem (16px) / 1.5 at every width, tab size 4 (stops the zoom on focus on iOS and iPadOS)  | 400            |
| **Console and code blocks (monospace)**                                                              | 0.875rem (14px) / 1.55, tab size 4                                                        | 400            |

The key line under the lesson editor ("Tab indents. Esc leaves the editor.", with the keys as `kbd`) is secondary text in `--subtle-foreground` on `--muted`, 6.82:1 (plan item L2a).

### 2.3 Spacing scale (PROPOSED: the Tailwind unit, restricted to these steps)

4, 8, 12, 16, 24, 32, 48px. Page gutter 16px on phones, 28px inside the lesson panes on desktop. Gap between list rows 6 to 8px. Card padding 12 to 16px.

### 2.4 Touch target (PROPOSED)

Every interactive element is at least **44px** tall on a phone (project rule 10). The existing button sizes stop at 36px, so a 44px size is needed. The prototypes use 44px at every width for buttons, nav links and inputs, and every target is at least 44px wide where it is an icon alone (the brand mark, Previous on a phone). The one exception is the lesson dots, which are 28px and appear only at 900px and wider; on phones they are replaced by the text "Lesson 2 of 11" and a segmented strip that is not interactive.

### 2.5 Focus ring (PROPOSED)

`outline: 2px solid var(--foreground); outline-offset: 2px` on `:focus-visible`. The existing ring (`--ring` at 50% opacity) is at most 2.59:1 against white even at full opacity, below the 3:1 that WCAG 1.4.11 asks of a focus indicator. `--foreground` is 19.79:1.

### 2.6 Breakpoints (PROPOSED)

- Lesson page: two panes from **900px** up, one column below (the value used by the reference UI). This is not a Tailwind default; the alternative is `lg` (1024px). See the open questions in `README.md`.
- Course page: the status moves under the title below 600px.
- Path page: one column below 720px.
- Lesson page: the "Ctrl + → next lesson" hint in the bottom bar appears from 1100px up, so that the bar never needs more room than it has between 900 and 1100px.
- The designer agent cannot render pages. The implementer renders and measures them; see the "Screenshots" section of `README.md`.

### 2.7 Motion (PROPOSED)

One animation: the lesson dot scales 0.6 → 1.2 → 1 over 350ms when it turns green. It runs only under `prefers-reduced-motion: no-preference`.

## 3. Not decided here

- Product name, logo, brand colour (owner, SPEC 12.1).
- Dark values for every PROPOSED colour; the prototypes are light only.
- Whether `--border-strong` and the focus ring replace the current values in `globals.css` or sit beside them. That is an implementation decision after approval.
