// CodeMirror 6 for a lesson's code (plan phase 2, section 4.3), in a chunk of its own that
// ./code-editor.tsx asks for after the page has loaded. Only what is named there: state, view,
// commands, the language support and Python; no autocomplete, no colours of its own (the
// prototype draws the code in one colour, and every colour is a token, decision 0011 Q22).
import { python } from "@codemirror/lang-python";
import { indentUnit } from "@codemirror/language";
import { defaultKeymap, history, historyKeymap, indentMore } from "@codemirror/commands";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView, keymap, type Command } from "@codemirror/view";
import { INDENT } from "@/runner/editor-keys";

export type EditorOptions = {
  parent: HTMLElement;
  doc: string;
  /** The textarea's selection, kept across the swap. */
  anchor: number;
  head: number;
  /** Whether the textarea had the focus: then the editor takes it, with the caret in view. */
  focus: boolean;
  /** For the editable element: its label, description and language. */
  attributes: Record<string, string>;
  onChange: (code: string) => void;
  onEscape: () => void;
};

// As in the textarea: Tab inserts four spaces, or indents the lines of a selection.
const tab: Command = (view) =>
  view.state.selection.ranges.some((range) => !range.empty)
    ? indentMore(view)
    : (view.dispatch(view.state.replaceSelection(INDENT), { scrollIntoView: true }), true);

// The textarea's box is the wrapper's (code-editor.tsx); inside it, its padding, font and line
// height, so that the swap moves nothing on the page.
const theme = EditorView.theme({
  "&": { height: "100%" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "inherit", lineHeight: "inherit" },
  ".cm-content": { padding: "0.75rem 0", caretColor: "var(--foreground)" },
  ".cm-line": { padding: "0 0.75rem" },
  ".cm-cursor": { borderLeftColor: "var(--foreground)" },
});

export function createEditor(options: EditorOptions): EditorView {
  const { doc } = options;
  const at = (position: number) => Math.min(Math.max(position, 0), doc.length);
  const anchor = at(options.anchor);
  const head = at(options.head);
  const view = new EditorView({
    parent: options.parent,
    state: EditorState.create({
      doc,
      selection: EditorSelection.single(anchor, head),
      extensions: [
        history(),
        python(),
        indentUnit.of(INDENT),
        EditorState.tabSize.of(4),
        keymap.of([
          // Esc leaves the editor (0011 Q9); Ctrl+Enter is kept for the page's Run (L4), not a blank line.
          { key: "Escape", run: () => (options.onEscape(), true) },
          { key: "Tab", run: tab },
          ...defaultKeymap.filter((binding) => binding.key !== "Mod-Enter"),
          ...historyKeymap,
        ]),
        EditorView.contentAttributes.of(options.attributes),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) options.onChange(update.state.doc.toString());
        }),
        theme,
      ],
    }),
  });
  if (options.focus) {
    view.focus();
    view.dispatch({ effects: EditorView.scrollIntoView(head) });
  }
  return view;
}
