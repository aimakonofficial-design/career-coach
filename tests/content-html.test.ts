import { describe, expect, it } from "vitest";
import type { Finding } from "@/content/findings";
import {
  bannedCharacters,
  checkHtml,
  lessonProfile,
  preBlocks,
  screenProfile,
  tagCounts,
} from "@/content/html-rules";
import { htmlRules } from "@/content/rules/html";
import type { CourseEntry } from "@/content/tree";
import type { ScreenSource } from "@/content/types";

describe("checkHtml (H1)", () => {
  it.each([
    "<p>Plain <strong>bold</strong> <em>soft</em> <code>x &lt; y</code>.</p>",
    "<ol><li>one</li><li>two</li></ol><ul><li>three</li></ul>",
    '<p><a href="https://docs.python.org/3/" target="_blank" rel="noopener noreferrer">docs</a></p>',
    "just text, 3 > 2",
    "",
  ])("screen text allows %j", (html) => {
    expect(checkHtml(html, screenProfile)).toEqual([]);
  });

  it.each([
    [
      "<script>alert(1)</script>",
      ['<script> is not an allowed tag (if this "<" is meant as text, write &lt;)'],
    ],
    ['<p onclick="x()">a</p>', ['<p> may not have the attribute "onclick"']],
    ['<p style="color:red">a</p>', ['<p> may not have the attribute "style"']],
    [
      '<img src="x.png">',
      ['<img> is not an allowed tag (if this "<" is meant as text, write &lt;)'],
    ],
    ["<p>a<br>b</p>", ['<br> is not an allowed tag (if this "<" is meant as text, write &lt;)']],
    ["<pre>code</pre>", ['<pre> is not an allowed tag (if this "<" is meant as text, write &lt;)']],
    ["<h3>Title</h3>", ['<h3> is not an allowed tag (if this "<" is meant as text, write &lt;)']],
    ["<p>a <!-- note --> b</p>", ["HTML comments are not allowed"]],
    ["<p>one<p>two</p>", ["<p> is never closed"]],
    [
      "<p><em>a</p></em>",
      ["</p> does not close the tag that is open (<em>)", "<p> is never closed"],
    ],
    ["</p>", ["</p> does not close the tag that is open (none)"]],
    ['<a href="#x" target="_top">a</a>', ['<a target="_top">: only _blank allowed']],
    ['<a href="#x" rel="opener">a</a>', ['<a rel="opener">: only noopener, noreferrer allowed']],
    [
      "<constructor>x</constructor>",
      ['<constructor> is not an allowed tag (if this "<" is meant as text, write &lt;)'],
    ],
    // A "<" followed by a letter is read as a tag, as a browser would; the text after it is lost.
    [
      "Stop when a<b holds.",
      ['<b> is not an allowed tag (if this "<" is meant as text, write &lt;)'],
    ],
    [
      "The type is <class 'int'> here.",
      ['<class> is not an allowed tag (if this "<" is meant as text, write &lt;)'],
    ],
    [
      "loop while i<p and stop",
      [
        '<p> may not have the attribute "and"',
        '<p> may not have the attribute "stop"',
        "<p> is never closed",
      ],
    ],
    ["x<em>y", ["<em> is never closed"]],
    ["a <!-- never closed", ["an HTML comment is opened and never closed"]],
    // Reviewer's cases: nothing inside a tag may be skipped (each ran its handler in a browser).
    [
      '<p = onclick="hit()">x</p>',
      ['<p> may not have the attribute "="', '<p> may not have the attribute "onclick"'],
    ],
    [
      '<p= onclick="hit()">x</p>',
      [
        '<p=> is not an allowed tag (if this "<" is meant as text, write &lt;)',
        "</p> does not close the tag that is open (none)",
      ],
    ],
    ['<a = href="javascript:hit()">x</a>', ['<a> may not have the attribute "="']],
    [
      '<a href="#x" = target="_top" = style="position:fixed">x</a>',
      [
        '<a> may not have the attribute "="',
        '<a target="_top">: only _blank allowed',
        '<a> may not have the attribute "style"',
      ],
    ],
    ['<a href="#x" onclick="hit()">x</a>', ['<a> may not have the attribute "onclick"']],
    [
      '<a href="#x" style="x" id="y">x</a>',
      ['<a> may not have the attribute "style"', '<a> may not have the attribute "id"'],
    ],
    [
      '<a href="#x" target="_blank _blank">x</a>',
      ['<a target="_blank _blank">: only _blank allowed'],
    ],
    ["<a:b>x</a:b>", ['<a:b> is not an allowed tag (if this "<" is meant as text, write &lt;)']],
    ["<P CLASS='x'>a</P>", ['<p> may not have the attribute "class"']],
  ])("screen text rejects %j", (html, expected) => {
    expect(checkHtml(html, screenProfile)).toEqual(expected);
  });

  it("each kind of problem is reported once per fragment", () => {
    expect(checkHtml("<br><br><br>", screenProfile)).toEqual([
      '<br> is not an allowed tag (if this "<" is meant as text, write &lt;)',
    ]);
  });

  it("lesson HTML allows headings with ids, code blocks, tables and the nav block", () => {
    const html =
      '<div class="lesson-nav"><a href="#idea">1</a></div><h3 id="idea">Idea</h3><h4>Concept</h4>' +
      "<pre><code>x = 1</code></pre><blockquote><p>q</p></blockquote>" +
      '<table><tr><th class="num">n</th><td class="num">1</td></tr></table><p>x<sub>i</sub><sup>2</sup></p>';
    expect(checkHtml(html, lessonProfile)).toEqual([]);
  });

  // Reviewer's cases: a no-break space (or another Unicode space) is not whitespace in HTML, so a
  // browser reads the word after it as a real attribute. Each ran its handler in Chromium.
  it.each(["\u00a0", "\u000b", "\u2028", "\ufeff", "\u3000"])(
    "a non-HTML space (%j) after '=' does not hide the next attribute",
    (space) => {
      const html = `<h3 id=${space} onclick="hit()">x</h3>`;
      expect(checkHtml(html, lessonProfile)).toEqual([
        `<h3 id="${space}">: an id is lowercase letters, digits and hyphens, starting with a letter`,
        '<h3> may not have the attribute "onclick"',
      ]);
    },
  );

  it("a non-HTML space is part of a tag name or value, not a separator", () => {
    expect(checkHtml("<h3\u00a0id=x>t</h3>", lessonProfile)).toEqual([
      '<h3\u00a0id=x> is not an allowed tag (if this "<" is meant as text, write &lt;)',
      "</h3> does not close the tag that is open (none)",
    ]);
    expect(
      checkHtml('<a href="https://docs.python.org/" target=\u00a0 _blank>t</a>', lessonProfile),
    ).toEqual([
      '<a target="\u00a0">: only _blank allowed',
      '<a> may not have the attribute "_blank"',
    ]);
  });

  it.each(["", "Idea", "1st", "a b", "__next", "main_content"])("the id %j is rejected", (id) => {
    expect(checkHtml(`<h3 id="${id}">t</h3>`, lessonProfile)).toHaveLength(1);
  });

  it("ids are allowed on h3 and h4 only", () => {
    expect(checkHtml('<h4 id="x">a</h4><p id="y">b</p>', lessonProfile)).toEqual([
      '<p> may not have the attribute "id"',
    ]);
    expect(checkHtml('<h4 id="x">a</h4>', screenProfile)).toEqual([
      '<h4> is not an allowed tag (if this "<" is meant as text, write &lt;)',
    ]);
  });

  it("lesson HTML limits class values and still rejects scripts and styles", () => {
    expect(
      checkHtml(
        '<div class="lesson-nav extra">a</div><table><tr><td class="wide">b</td></tr></table><style>p{}</style>',
        lessonProfile,
      ),
    ).toEqual([
      '<div class="lesson-nav extra">: only lesson-nav allowed',
      '<td class="wide">: only num allowed',
      '<style> is not an allowed tag (if this "<" is meant as text, write &lt;)',
    ]);
  });

  it("a table holds rows and a row holds cells, so a browser has nothing to move out", () => {
    const ok =
      '<table><tr><th class="num">n</th><td>a <code>b</code></td></tr>\n<tr><td><table><tr><td>inner</td></tr></table></td></tr></table>';
    expect(checkHtml(ok, lessonProfile)).toEqual([]);
    // What a browser would re-parent, closing the elements around the content.
    expect(
      checkHtml(
        "<table><div><div><div>x<table></table></div></div></div></table><p>after</p>",
        lessonProfile,
      ),
    ).toEqual(["<table> may contain only <tr>, not <div>"]);
    expect(checkHtml("<table><tr><p>x</p></tr></table>", lessonProfile)).toEqual([
      "<tr> may contain only <td> and <th>, not <p>",
    ]);
    expect(checkHtml("<table>text<tr>more<td>x</td></tr></table>", lessonProfile)).toEqual([
      "text directly inside <table> must be inside a <td> or <th>",
      "text directly inside <tr> must be inside a <td> or <th>",
    ]);
    expect(checkHtml("<td>x</td>", lessonProfile)).toEqual(["<td> must be directly inside <tr>"]);
    expect(checkHtml("<div><tr><td>x</td></tr></div>", lessonProfile)).toEqual([
      "<tr> must be directly inside <table>",
    ]);
    expect(checkHtml("<table><td>x</td></table>", lessonProfile)).toEqual([
      "<table> may contain only <tr>, not <td>",
    ]);
    expect(checkHtml("<table><tr><td>a &lt; b</td></tr> < </table>", lessonProfile)).toContain(
      "text directly inside <table> must be inside a <td> or <th>",
    );
    expect(checkHtml("<table><tr><td>a</td></tr>\u00a0</table>", lessonProfile)).toEqual([
      "text directly inside <table> must be inside a <td> or <th>",
    ]);
    expect(checkHtml("<p><th>x</th></p>", lessonProfile)).toEqual([
      "<th> must be directly inside <tr>",
    ]);
    expect(checkHtml("<table><tr><th>x</td></tr></table>", lessonProfile)).toContain(
      "</td> does not close the tag that is open (<th>)",
    );
  });

  it("a heading is never inside another heading, so its end tag closes only itself", () => {
    const ok =
      '<h3 id="a">A</h3><div><h4>B <code>c</code></h4><blockquote><h3>D</h3></blockquote></div>';
    expect(checkHtml(ok, lessonProfile)).toEqual([]);
    // In a browser the inner <h4> ends the <p> and the <h3>; </h3> then closes the outer
    // <h4> and its <div>, and </div> closes whatever is around the content.
    expect(
      checkHtml("<h4><div><h3><p><sub><h4>x</h4></sub></p></h3></div></h4>", lessonProfile),
    ).toEqual(["<h3> may not be inside another heading", "<h4> may not be inside another heading"]);
    expect(checkHtml("<h3><h4>x</h4></h3>", lessonProfile)).toEqual([
      "<h4> may not be inside another heading",
    ]);
    expect(
      checkHtml("<h3><div><p><strong><h3>x</h3></strong></p></div></h3>", lessonProfile),
    ).toEqual(["<h3> may not be inside another heading"]);
  });

  it("a list item sits directly in a list, so it cannot close a list item further up", () => {
    const ok = "<ul><li>a<ol><li>b <div><ul><li>c</li></ul></div></li></ol></li></ul>";
    expect(checkHtml(ok, lessonProfile)).toEqual([]);
    expect(checkHtml("<ol><li><p>a</p><ul><li>b</li></ul></li></ol>", screenProfile)).toEqual([]);
    // A browser lets the inner <li> close the outer one and its <div>; the </div> then
    // closes whatever is around the content.
    for (const html of [
      "<li><div><li></li></div></li>",
      "<ul><li><div><li>x</li></div></li></ul>",
      "<li>x</li>",
      "<p><li>x</li></p>",
    ]) {
      expect(checkHtml(html, lessonProfile), html).toContain(
        "<li> must be directly inside <ul> or <ol>",
      );
    }
    expect(checkHtml("<p>a</p><li>x</li>", screenProfile)).toEqual([
      "<li> must be directly inside <ul> or <ol>",
    ]);
  });
});

describe("helpers for H2", () => {
  it("counts opening tags", () => {
    expect([...tagCounts("<p>a</p><p><em>b</em></p>")]).toEqual([
      ["p", 2],
      ["em", 1],
    ]);
  });

  it("returns each <pre> block's text with entities decoded", () => {
    expect(
      preBlocks(
        "<pre><code>if a &lt; b:\n    x = 1  # note</code></pre><p>no</p><pre>plain &amp; simple</pre>",
      ),
    ).toEqual(["if a < b:\n    x = 1  # note", "plain & simple"]);
    // An unescaped "<" inside a block is kept, so a translation that drops it differs.
    expect(preBlocks("<pre>if a < b: pass</pre>")).toEqual(["if a < b: pass"]);
  });

  it("finds the banned characters", () => {
    expect(bannedCharacters("<p>fine</p>")).toEqual([]);
    expect(bannedCharacters("a ` b ${c} \uFFFD")).toHaveLength(3);
  });
});

describe("htmlRules", () => {
  const id = "w01-fixture-course";
  const lesson =
    '<h3 id="idea">Idea</h3><p>Text.</p><pre><code>x = 1  # one\nprint(x)</code></pre>';
  const screen = (concept: string): ScreenSource => ({
    title: "t",
    concept,
    example: null,
    exercise: null,
  });
  const entry = (change: (e: CourseEntry) => void): CourseEntry => {
    const e: CourseEntry = {
      id,
      course: null,
      quiz: {},
      practice: {},
      screens: {},
      lessonHtml: { en: lesson },
    };
    change(e);
    return e;
  };
  const brief = (findings: Finding[]) =>
    findings.map((f) => `${f.level} ${f.rule} ${f.file}${f.at ? ` ${f.at}` : ""}: ${f.message}`);
  const run = (change: (e: CourseEntry) => void) => brief(htmlRules(entry(change)));

  it("a clean lesson and a faithful translation have no findings", () => {
    expect(
      run((e) => {
        e.lessonHtml.ru =
          '<h3 id="idea">Идея</h3><p>Текст.</p><pre><code>x = 1  # один\nprint(x)</code></pre>';
      }),
    ).toEqual([]);
  });

  it("H1 in screens names the field; every HTML field and every locale is checked", () => {
    expect(
      run((e) => {
        const bad = screen('<p class="x">a</p>');
        bad.example = { code: "x", explain: ["ok", "<b>bold</b>"], output: null };
        bad.exercise = {
          instructions: ["<span>s</span>"],
          starter: "x",
          solution: "x",
          checks: "c",
        };
        e.screens = {
          en: [screen("<p>fine</p>"), bad, screen("<pre>only lessons may use pre</pre>")],
          uz: [screen("<p>a<br>b</p>")],
        };
      }),
    ).toEqual([
      `error H1 courses/${id}/screens.en.json /1/concept: <p> may not have the attribute "class"`,
      `error H1 courses/${id}/screens.en.json /1/example/explain/1: <b> is not an allowed tag (if this "<" is meant as text, write &lt;)`,
      `error H1 courses/${id}/screens.en.json /1/exercise/instructions/0: <span> is not an allowed tag (if this "<" is meant as text, write &lt;)`,
      `error H1 courses/${id}/screens.en.json /2/concept: <pre> is not an allowed tag (if this "<" is meant as text, write &lt;)`,
      `error H1 courses/${id}/screens.uz.json /0/concept: <br> is not an allowed tag (if this "<" is meant as text, write &lt;)`,
    ]);
  });

  it("H1, H2 banned characters and H3 in a lesson", () => {
    expect(
      run((e) => {
        e.lessonHtml.en = "<p>γ < 1 and a `tick` and ${x}</p><iframe></iframe>";
      }),
    ).toEqual([
      `error H1 courses/${id}/lesson.en.html: <iframe> is not an allowed tag (if this "<" is meant as text, write &lt;)`,
      `error H2 courses/${id}/lesson.en.html: contains a backtick`,
      `error H2 courses/${id}/lesson.en.html: contains the sequence \${`,
      `warning H3 courses/${id}/lesson.en.html: has 1 "<" that start no tag; write them as &lt;`,
    ]);
  });

  it("H2: a translation must keep the tags and the code", () => {
    expect(
      run((e) => {
        e.lessonHtml.ru =
          '<h3 id="idea">Идея</h3><p>Текст.</p><p>Ещё.</p><pre><code>x = 2\nprint(x)</code></pre>';
        e.lessonHtml.uz = '<h3 id="idea">G‘oya</h3><p>Matn.</p>';
      }),
    ).toEqual([
      `error H2 courses/${id}/lesson.ru.html: has 2 <p> tags, English has 1`,
      `error H2 courses/${id}/lesson.ru.html code block 1: must be the same code as in English (only comments may differ)`,
      `error H2 courses/${id}/lesson.uz.html: has 0 <pre> tags, English has 1`,
      `error H2 courses/${id}/lesson.uz.html: has 0 <code> tags, English has 1`,
    ]);
  });
});
