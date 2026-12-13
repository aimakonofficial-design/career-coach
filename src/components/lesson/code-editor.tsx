"use client";

import { useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, Ref } from "react";
import { cn } from "@/lib/utils";
import { applyEdit, composing, keyEdit } from "@/runner/editor-keys";

type Props = {
  ref?: Ref<HTMLTextAreaElement>;
  value: string;
  onChange: (code: string) => void;
  onFocus: () => void;
  /** Esc in the editor: the focus moves on (to Run). */
  onEscape: () => void;
  labelledBy: string;
  describedBy: string;
  lang?: string;
};

type Selection = { start: number; end: number; direction: "forward" | "backward" | "none" };

/**
 * The learner's selection in the editor labelled `labelledBy`, if it holds the focus: read when
 * the page's script first renders it, before React hydrates the node, which collapses the
 * selection to the start (issue #180). Null on the server and for an editor rendered later.
 */
function selectionBeforeHydration(labelledBy: string): Selection | null {
  if (typeof document === "undefined") return null;
  const box = document.activeElement;
  if (!(box instanceof HTMLTextAreaElement) || box.getAttribute("aria-labelledby") !== labelledBy)
    return null;
  return { start: box.selectionStart, end: box.selectionEnd, direction: box.selectionDirection };
}

/**
 * A lesson's code editor (plan phase 2, section 4.3; L2a): a textarea with Tab, Enter after a
 * colon and Esc of its own (src/runner/editor-keys.ts). CodeMirror is parked as L2b.
 */
export function CodeEditor(props: Props) {
  const box = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(props.ref, () => box.current as HTMLTextAreaElement);
  // A caret or selection placed before hydration is put back, while the editor holds the focus.
  const [early] = useState(() => selectionBeforeHydration(props.labelledBy));
  useLayoutEffect(() => {
    const node = box.current;
    if (early && node && document.activeElement === node)
      node.setSelectionRange(early.start, early.end, early.direction);
  }, [early]);

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (composing(event.nativeEvent) || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "Escape") {
      event.preventDefault();
      return props.onEscape();
    }
    if (event.shiftKey && event.key === "Tab") return; // back out of the editor, as anywhere
    const box = event.currentTarget;
    const edit = keyEdit(box.value, box.selectionStart, box.selectionEnd, event.key);
    if (!edit) return;
    // execCommand is deprecated, and no other API keeps the undo history. Where it is refused,
    // the key keeps its own meaning: Tab leaves the editor, Enter starts a plain new line.
    if (applyEdit(box, edit, (text) => document.execCommand("insertText", false, text)))
      event.preventDefault();
  }

  // Its height from the number of lines, up to 24.
  const lines = Math.min(24, props.value.split("\n").length + 2);
  return (
    <textarea
      ref={box}
      aria-labelledby={props.labelledBy}
      aria-describedby={props.describedBy}
      lang={props.lang}
      className={cn(
        "border-border-strong bg-background min-h-44 w-full resize-none rounded-lg border p-3 font-mono text-base lg:min-h-[230px]",
        // tokens.md 2.5: a 2px --foreground outline, 2px away.
        "focus-visible:outline-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid",
      )}
      style={{ height: `calc(${lines} * 1.5rem + 1.5rem + 2px)` }}
      wrap="off"
      value={props.value}
      onChange={(event) => props.onChange(event.target.value)}
      onFocus={props.onFocus}
      onKeyDown={onKeyDown}
      autoCapitalize="off"
      autoCorrect="off"
      autoComplete="off"
      spellCheck={false}
    />
  );
}
