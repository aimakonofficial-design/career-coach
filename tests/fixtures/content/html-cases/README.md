# HTML cases

Small fragments that once slipped past the content checks (QA of plan item 3a). Each is
read by a test in `tests/content-rules.test.ts`; none is part of the fixture course.

- `unquoted-href.html`: a link written without quotes. Browsers follow it, so it is checked.
- `stray-less-than.html`: prose with an unescaped `<` early and a `>` late. A browser shows
  all of it; every word is counted, and the `<` itself is an error in a screen.
- `attribute-with-gt.html`: a `>` inside an attribute value, and a `data-href` next to the
  real `href`.
