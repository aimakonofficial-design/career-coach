import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkHtml, lessonProfile, screenProfile } from "@/content/html-rules";
import { sanitizeHtml } from "@/content/sanitize";

const screen = (html: string) => sanitizeHtml(html, screenProfile);
const lesson = (html: string) => sanitizeHtml(html, lessonProfile);
const opens = 'target="_blank" rel="noopener noreferrer"';

describe("sanitizeHtml", () => {
  it.each([
    [
      "<p>Plain <strong>bold</strong> <code>x &lt; y</code></p>",
      "<p>Plain <strong>bold</strong> <code>x &lt; y</code></p>",
    ],
    ["a < b & c > d", "a &lt; b &amp; c &gt; d"],
    ['<p onclick="x()" class="y" style="color:red">a</p>', "<p>a</p>"],
    ["<p>a<!-- hidden --></p>", "<p>a</p>"],
    ["<p=>x</p=>", "x"],
    ["<P>Upper <STRONG>case</STRONG></P>", "<p>Upper <strong>case</strong></p>"],
    ["<constructor>c</constructor><p __proto__=x tostring=y>p</p>", "c<p>p</p>"],
  ])("screen text %j", (html, expected) => {
    expect(screen(html)).toBe(expected);
  });

  it("removes what is not allowed: the tag goes and its text stays, except for script and style", () => {
    expect(screen("<script>alert(1)</script><p>b</p>")).toBe("<p>b</p>");
    expect(screen("<style>p{}</style><textarea>t</textarea><p>b</p>")).toBe("<p>b</p>");
    expect(screen('<img src=x onerror="alert(1)"><svg onload=x><p>z</p></svg>')).toBe("<p>z</p>");
    expect(screen("<h2>Title</h2><br><kbd>k</kbd>")).toBe("Titlek");
    expect(screen("<iframe srcdoc='<script>x</script>'></iframe><b>b</b>")).toBe("b");
  });

  it("writes balanced HTML, so an unclosed or stray tag cannot wrap or leave what surrounds it", () => {
    expect(screen('<p>text</p><a href="https://evil.example/">')).toBe(
      `<p>text</p><a href="https://evil.example/" ${opens}></a>`,
    );
    expect(screen('<p><a href="https://evil.example/">x</p>')).toBe(
      `<p><a href="https://evil.example/" ${opens}>x</a></p>`,
    );
    expect(lesson("</div></div><p>outside</p>")).toBe("<p>outside</p>");
    expect(lesson("<table><tr><td>x")).toBe("<table><tr><td>x</td></tr></table>");
    expect(lesson("<pre><strong>")).toBe("<pre><strong></strong></pre>");
    expect(lesson('<div class="lesson-nav"><p>a')).toBe('<div class="lesson-nav"><p>a</p></div>');
  });

  it("shows every character reference as a browser does; text never becomes markup", () => {
    expect(screen("&amp; &mdash; &#x41; caf&eacute; &trade; &euro; &hellip;")).toBe(
      "&amp; — A café ™ € …",
    );
    expect(screen("2&nbsp;GB")).toBe("2 GB");
    expect(screen("&bogus; &NBSP; W&B")).toBe("&amp;bogus; &amp;NBSP; W&amp;B");
    expect(screen("&#0; &#x80;")).toBe("� €");
    expect(screen("&lt;script&gt;alert(1)&lt;/script&gt; &amp;lt;")).toBe(
      "&lt;script&gt;alert(1)&lt;/script&gt; &amp;lt;",
    );
    expect(screen("&#60;img src=x onerror=alert(1)&#62;")).toBe(
      "&lt;img src=x onerror=alert(1)&gt;",
    );
  });

  it("keeps an href only for an absolute http(s) address or an in-page id", () => {
    expect(screen('<a href="https://a.org/?x=1&amp;y=2">t</a>')).toBe(
      `<a href="https://a.org/?x=1&amp;y=2" ${opens}>t</a>`,
    );
    expect(screen("<a href=http://a.org/x>t</a>")).toBe(`<a href="http://a.org/x" ${opens}>t</a>`);
    expect(screen('<a href="#idea">t</a>')).toBe('<a href="#idea">t</a>');
    for (const href of [
      "javascript:alert(1)",
      " JAVASCRIPT:alert(1)",
      "&#106;avascript:alert(1)",
      "java&Tab;script:alert(1)",
      "java\nscript:alert(1)",
      "data:text/html,<script>x</script>",
      "vbscript:x",
      "//evil.example/",
      "/absolute",
      "relative.html",
      "mailto:a@b.c",
      "https:\\\\evil.example",
      "https://",
      "#",
      "#Раздел",
      "#a b",
    ]) {
      expect(screen(`<a href="${href}">t</a>`), href).toBe("<a>t</a>");
    }
    expect(screen('<a = href="javascript:x" onclick="y">t</a>')).toBe("<a>t</a>");
  });

  it("trims a very long padded href in linear time", () => {
    const started = Date.now();
    expect(screen(`<a href="x${" ".repeat(300_000)}x">t</a>`)).toBe("<a>t</a>");
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("uses the first href when there are two, as a browser does", () => {
    expect(screen('<a href="https://a.org/" href="javascript:x">t</a>')).toBe(
      `<a href="https://a.org/" ${opens}>t</a>`,
    );
    expect(screen('<a href="javascript:x" href="https://a.org/">t</a>')).toBe("<a>t</a>");
  });

  it("an external link always opens in a new tab without the opener; an in-page link never does", () => {
    expect(screen('<a href="https://a.org/" target="_self" rel="opener">t</a>')).toBe(
      `<a href="https://a.org/" ${opens}>t</a>`,
    );
    expect(screen('<a href="#idea" target="_blank" rel="opener">t</a>')).toBe(
      '<a href="#idea">t</a>',
    );
  });

  it("escapes attribute values, so a quote cannot start a new attribute", () => {
    expect(screen('<a href="https://a.org/&quot; onmouseover=&quot;x">t</a>')).toBe(
      `<a href="https://a.org/&quot; onmouseover=&quot;x" ${opens}>t</a>`,
    );
  });

  it("strips from an href only what a browser strips; a no-break space makes it unusable", () => {
    expect(lesson('<a href=" \n https://docs.python.org/3/ ">x</a>')).toBe(
      `<a href="https://docs.python.org/3/" ${opens}>x</a>`,
    );
    // A browser keeps U+00A0, which makes this a relative link: it is left out.
    expect(lesson('<a href=" https://docs.python.org/3/">x</a>')).toBe("<a>x</a>");
    expect(lesson('<a href="&nbsp;https://docs.python.org/3/">x</a>')).toBe("<a>x</a>");
  });

  it("keeps the lesson-only tags, ids and classes in a lesson, not in a screen", () => {
    const html =
      '<div class="lesson-nav other"><a href="#x">1</a></div><h3 id="x" style="s">T</h3><pre><code>a &lt; b</code></pre>';
    expect(lesson(html)).toBe(
      '<div class="lesson-nav"><a href="#x">1</a></div><h3 id="x">T</h3><pre><code>a &lt; b</code></pre>',
    );
    expect(screen(html)).toBe('<a href="#x">1</a>T<code>a &lt; b</code>');
    expect(lesson('<td class="num">1</td><div class="num">2</div><p class="num">3</p>')).toBe(
      '<td class="num">1</td><div>2</div><p>3</p>',
    );
  });

  it("drops an id that is not lowercase letters, digits and hyphens", () => {
    expect(
      lesson(
        '<h3 id="a b&quot;c">x</h3><h3 id="">y</h3><h4 id="Location">z</h4><h4 id="ok-1">k</h4>',
      ),
    ).toBe('<h3>x</h3><h3>y</h3><h4>z</h4><h4 id="ok-1">k</h4>');
  });

  it("keeps code blocks exactly: indentation, tabs, blank lines", () => {
    const pre = "<pre>\n  def f():\n\treturn a &lt; b &amp;&amp; c\n\n  x -&gt; y\n</pre>";
    expect(lesson(pre)).toBe(pre);
  });

  it("is stable: sanitising its own output changes nothing", () => {
    for (const html of [
      '<p>a &amp; b <a href="https://a.org/">c</a> &lt;tag&gt; caf&eacute; 2&nbsp;GB</p>',
      "<table><tr><td>x",
      "</div><p>a<script>b</script>",
    ]) {
      const once = lesson(html);
      expect(lesson(once)).toBe(once);
    }
  });
});

describe("sanitizeHtml on the real lessons", () => {
  const courses = path.resolve(import.meta.dirname, "../content/courses");
  const files = readdirSync(courses).flatMap((id) =>
    readdirSync(path.join(courses, id))
      .filter((name) => /^lesson\.[a-z]+\.html$/.test(name))
      .map((name) => path.join(courses, id, name)),
  );
  /** External links carry rel="noopener" in the source; the sanitiser makes it "noopener noreferrer". */
  const normal = (html: string) =>
    html
      .replace(/ target="_blank"/g, "")
      .replace(/ rel="[^"]*"/g, "")
      .replace(/&gt;/g, ">")
      .replace(/&#xFFFD;/gi, "�");

  it("changes nothing a reader can see in a lesson the validator accepts, and is stable", () => {
    expect(files.length).toBeGreaterThan(100);
    for (const file of files) {
      const html = readFileSync(file, "utf8");
      if (checkHtml(html, lessonProfile).length > 0) continue;
      const out = lesson(html);
      expect(lesson(out), file).toBe(out);
      expect(normal(out).replace(/&amp;/g, "&"), file).toBe(normal(html).replace(/&amp;/g, "&"));
    }
    // 124 files, about 150 ms on an idle machine; the limit allows for a loaded one.
  }, 60_000);
});
