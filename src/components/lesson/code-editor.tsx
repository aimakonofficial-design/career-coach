"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { reportError } from "@/lib/sentry-client";
import { cn } from "@/lib/utils";
import { afterLoad, unlessComposing } from "@/runner/after-load";
import { keyEdit } from "@/runner/editor-keys";

type Props = {
  value: string;
  onChange: (code: string) => void;
  onFocus: () => void;
  /** Esc in the editor: the focus moves on (to Run). */
  onEscape: () => void;
  labelledBy: string;
  describedBy: string;
  lang?: string;
};

/**
 * A lesson's code editor (plan phase 2, section 4.3): a textarea first, then CodeMirror,
 * loaded after the page and swapped in with what was typed, the selection and the focus. If
 * its chunk fails, the textarea stays, with Tab and Enter of its own (src/runner/editor-keys.ts).
 * `data-editor` says which is shown: "plain", "failed" (the textarea) or "code".
 */
export function CodeEditor(props: Props) {
  const area = useRef<HTMLTextAreaElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<"plain" | "failed" | "code">("plain");
  // The editor's handlers read the latest props.
  const latest = useRef(props);
  latest.current = props;
  const start = useRef(props.value).current;
  const composing = useRef(false);

  useEffect(() => {
    let gone = false;
    let view: { destroy: () => void } | undefined;
    const swap = (chunk: typeof import("./code-mirror")) => {
      const box = area.current;
      if (gone || !box) return;
      // Not in the middle of a composition (an IME): it would be lost with the element.
      // (After React's own compositionend handler and the last input event.)
      if (composing.current) return unlessComposing(true, box, () => setTimeout(() => swap(chunk)));
      const focus = document.activeElement === box;
      const backward = box.selectionDirection === "backward";
      const [from, to, top, left] = [
        box.selectionStart,
        box.selectionEnd,
        box.scrollTop,
        box.scrollLeft,
      ];
      // In one task, with no paint between: the textarea goes, the editor comes in its box.
      flushSync(() => setShown("code"));
      try {
        view = chunk.createEditor({
          parent: host.current!,
          start,
          doc: box.value,
          anchor: backward ? to : from,
          head: backward ? from : to,
          focus,
          top,
          left,
          attributes: {
            "aria-labelledby": props.labelledBy,
            "aria-describedby": props.describedBy,
            ...(props.lang && { lang: props.lang }),
          },
          onChange: (code) => latest.current.onChange(code),
          onEscape: () => latest.current.onEscape(),
        });
      } catch (error) {
        // The textarea comes back with the same text (it is the page's state).
        host.current?.replaceChildren();
        flushSync(() => setShown("failed"));
        area.current?.setSelectionRange(from, to, backward ? "backward" : "forward");
        if (focus) area.current?.focus();
        reportError(error);
      }
    };
    // The chunk is evaluated in one task and the editor made in another.
    const cancel = afterLoad(window, () => {
      import("./code-mirror").then(
        (chunk) => afterLoad(window, () => swap(chunk)),
        (error: unknown) => {
          if (gone) return;
          setShown("failed");
          reportError(error);
        },
      );
    });
    return () => {
      gone = true;
      cancel();
      view?.destroy();
    };
    // Once: the editor is made once and keeps its own text from then on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "Escape") {
      event.preventDefault();
      return props.onEscape();
    }
    if (event.shiftKey && event.key === "Tab") return; // back out of the editor, as anywhere
    const box = event.currentTarget;
    const edit = keyEdit(box.value, box.selectionStart, box.selectionEnd, event.key);
    if (!edit) return;
    event.preventDefault();
    box.setSelectionRange(edit.from, edit.to);
    // insertText keeps the browser's undo and tells React through the input event; where it
    // is refused, the text is changed directly and the change told by hand. (Deprecated, and no
    // other API keeps the undo history.)
    if (!document.execCommand("insertText", false, edit.insert)) {
      box.setRangeText(edit.insert);
      props.onChange(box.value);
    }
    box.setSelectionRange(edit.caret, edit.caret);
  }

  // The same box for both, its height from the number of lines, so that the swap moves nothing.
  const box =
    "border-border-strong bg-background min-h-44 lg:min-h-[230px] w-full rounded-lg border font-mono text-base";
  const lines = Math.min(24, props.value.split("\n").length + 2);
  const height = { height: `calc(${lines} * 1.5rem + 1.5rem + 2px)` };
  return (
    <>
      {shown !== "code" && (
        <textarea
          ref={area}
          data-editor={shown}
          aria-labelledby={props.labelledBy}
          aria-describedby={props.describedBy}
          lang={props.lang}
          className={cn(
            box,
            // tokens.md 2.5: a 2px --foreground outline, 2px away.
            "focus-visible:outline-foreground resize-none p-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid",
          )}
          style={height}
          wrap="off"
          value={props.value}
          onChange={(event) => props.onChange(event.target.value)}
          onFocus={props.onFocus}
          onKeyDown={onKeyDown}
          onCompositionStart={() => (composing.current = true)}
          onCompositionEnd={() => (composing.current = false)}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
        />
      )}
      <div
        ref={host}
        data-editor="code"
        hidden={shown !== "code"}
        className={cn(
          box,
          "focus-within:outline-foreground min-w-0 overflow-hidden focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-solid",
        )}
        style={height}
        onFocus={props.onFocus}
      />
    </>
  );
}
