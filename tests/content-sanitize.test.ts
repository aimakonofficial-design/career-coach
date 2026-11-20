import { describe, expect, it } from "vitest";
import { lessonProfile, screenProfile } from "@/content/html-rules";
import { sanitizeHtml } from "@/content/sanitize";

describe("sanitizeHtml", () => {
  it.each([
    [
      "<p>Plain <strong>bold</strong> <code>x &lt; y</code></p>",
      "<p>Plain <strong>bold</strong> <code>x &lt; y</code></p>",
    ],
    ["a < b & c > d", "a &lt; b &amp; c &gt; d"],
    ["&amp; &mdash; &#x41; &bogus;", "&amp; — A &amp;bogus;"],
    ['<p onclick="x()" class="y">a</p>', "<p>a</p>"],
    ["<script>alert(1)</script><p>b</p>", "alert(1)<p>b</p>"],
    ["<p>a<!-- hidden --></p>", "<p>a</p>"],
    [
      '<a href="https://a.org/?x=1&amp;y=2">t</a>',
      '<a href="https://a.org/?x=1&amp;y=2" target="_blank" rel="noopener noreferrer">t</a>',
    ],
    ['<a href="#idea" target="_blank" rel="opener">t</a>', '<a href="#idea">t</a>'],
    ['<a href="javascript:alert(1)">t</a>', "<a>t</a>"],
    ['<a href=" JAVASCRIPT:alert(1)">t</a>', "<a>t</a>"],
    ['<a = href="javascript:x" onclick="y">t</a>', "<a>t</a>"],
    [
      '<a href="https://a.org/&quot; onmouseover=&quot;x">t</a>',
      '<a href="https://a.org/&quot; onmouseover=&quot;x" target="_blank" rel="noopener noreferrer">t</a>',
    ],
    ["<p=>x</p=>", "x"],
  ])("screen text %j", (html, expected) => {
    expect(sanitizeHtml(html, screenProfile)).toBe(expected);
  });

  it("keeps the lesson-only tags and their allowed attributes in a lesson, not in a screen", () => {
    const html =
      '<div class="lesson-nav other"><a href="#x">1</a></div><h3 id="x" style="s">T</h3><pre><code>a &lt; b</code></pre>';
    expect(sanitizeHtml(html, lessonProfile)).toBe(
      '<div><a href="#x">1</a></div><h3 id="x">T</h3><pre><code>a &lt; b</code></pre>',
    );
    expect(sanitizeHtml(html, screenProfile)).toBe('<a href="#x">1</a>T<code>a &lt; b</code>');
  });

  it("strips from an href only what a browser strips; a no-break space makes it unusable", () => {
    expect(sanitizeHtml('<a href=" \n https://docs.python.org/3/ ">x</a>', lessonProfile)).toBe(
      '<a href="https://docs.python.org/3/" target="_blank" rel="noopener noreferrer">x</a>',
    );
    // A browser keeps U+00A0, which makes this a relative link: it is left out.
    expect(sanitizeHtml('<a href="\u00a0https://docs.python.org/3/">x</a>', lessonProfile)).toBe(
      "<a>x</a>",
    );
    expect(sanitizeHtml('<a href="&nbsp;https://docs.python.org/3/">x</a>', lessonProfile)).toBe(
      "<a>x</a>",
    );
  });

  it("is stable: sanitising its own output changes nothing", () => {
    const once = sanitizeHtml(
      '<p>a &amp; b <a href="https://a.org/">c</a> &lt;tag&gt;</p>',
      screenProfile,
    );
    expect(sanitizeHtml(once, screenProfile)).toBe(once);
  });
});
