"use client";

import type { KeyboardEvent } from "react";
import { cn } from "@/lib/utils";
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
 * A lesson's code editor (plan phase 2, section 4.3; L2a): a textarea with Tab, Enter after a
 * colon and Esc of its own (src/runner/editor-keys.ts). CodeMirror is parked as L2b.
 */
export function CodeEditor(props: Props) {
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

  // Its height from the number of lines, up to 24.
  const lines = Math.min(24, props.value.split("\n").length + 2);
  return (
    <textarea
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
