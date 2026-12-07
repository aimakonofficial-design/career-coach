"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { reportError } from "@/lib/sentry-client";
import { cn } from "@/lib/utils";
import { inTasks, unlessComposing } from "@/runner/after-load";
import { keyEdit } from "@/runner/editor-keys";

type Props = {
  value: string;
  onChange: (code: string) => void;
  onFocus: () => void;
  onEscape: () => void;
  labelledBy: string;
  describedBy: string;
  lang?: string;
};

/** A lesson's editor (plan 4.3): a textarea, then CodeMirror swapped in with the text, selection,
 * focus and scroll. `data-editor`: "plain", "failed" (both the textarea) or "code". */
export function CodeEditor(props: Props) {
  const area = useRef<HTMLTextAreaElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<"plain" | "failed" | "code">("plain");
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
      // Never during an IME composition: after it, React's handler and the last input event.
      if (composing.current) return unlessComposing(true, box, () => setTimeout(() => swap(chunk)));
      const focus = document.activeElement === box;
      const backward = box.selectionDirection === "backward";
      const { selectionStart: from, selectionEnd: to, scrollTop: top, scrollLeft: left } = box;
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
        host.current?.replaceChildren();
        flushSync(() => setShown("failed"));
        area.current?.setSelectionRange(from, to, backward ? "backward" : "forward");
        if (focus) area.current?.focus();
        reportError(error);
      }
    };
    // One package group per task, so no task blocks the page (decision 0023); used names only.
    const cancel = inTasks(
      window,
      [
        () => import(/* webpackExports: ["EditorState", "EditorSelection"] */ "@codemirror/state"),
        () => import(/* webpackExports: ["EditorView", "keymap"] */ "@codemirror/view"),
        () => import(/* webpackExports: "indentUnit" */ "@codemirror/language"),
        () => import(/* webpackExports: ["history", "isolateHistory"] */ "@codemirror/commands"),
        () => import(/* webpackExports: "python" */ "@codemirror/lang-python"),
        () => import("./code-mirror"),
      ],
      (chunk) => swap(chunk as typeof import("./code-mirror")),
      (error) => (setShown("failed"), reportError(error)),
    );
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
    // insertText (deprecated) alone keeps the undo history; where refused, set and tell by hand.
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
