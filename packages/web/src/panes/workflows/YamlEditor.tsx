// SPDX-License-Identifier: MPL-2.0
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { yaml } from '@codemirror/lang-yaml';
import { syntaxHighlighting } from '@codemirror/language';
import {
  Annotation,
  Compartment,
  EditorState,
  RangeSetBuilder,
  StateEffect,
  StateField,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  highlightActiveLine,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import { classHighlighter } from '@lezer/highlight';
import { useEffect, useEffectEvent, useRef } from 'react';

/*
 * The YAML editor of the tab Workflows: CodeMirror 6 with the YAML language, the lines the validator
 * points at painted as errors or warnings, and a read-only mode (the `graph` mode of
 * `web.workflows.editor`). It is controlled the simple way: the text comes in as `value`, a change the
 * person makes goes out through `onChange`, and a `value` that differs from the document (the graph
 * rewrote the YAML) replaces it, marked so it is not sent back out. (P15b of Phase 12)
 */

export type LineMarks = ReadonlyMap<number, 'error' | 'warning'>;

/** Marks a transaction that comes from `value`, not from the person typing. */
const FromOutside = Annotation.define<boolean>();
const SetMarks = StateEffect.define<LineMarks>();

const errorLine = Decoration.line({ class: 'cm-wf-err' });
const warningLine = Decoration.line({ class: 'cm-wf-warn' });

function decorationsOf(state: EditorState, marks: LineMarks): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const lines = [...marks.keys()]
    .filter((line) => Number.isInteger(line) && line >= 1 && line <= state.doc.lines)
    .sort((a, b) => a - b);
  for (const number of lines) {
    const at = state.doc.line(number).from;
    builder.add(at, at, marks.get(number) === 'error' ? errorLine : warningLine);
  }
  return builder.finish();
}

const marksField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decorations, transaction) {
    let next = decorations.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (effect.is(SetMarks)) next = decorationsOf(transaction.state, effect.value);
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

function lockOf(readOnly: boolean) {
  return [EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)];
}

export interface YamlEditorProps {
  readonly value: string;
  readonly onChange: (text: string) => void;
  readonly readOnly: boolean;
  /** The lines the validator points at (1-based). */
  readonly marks: LineMarks;
  /** The accessible name of the editing area. */
  readonly label: string;
}

export function YamlEditor({ value, onChange, readOnly, marks, label }: YamlEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const lock = useRef(new Compartment());
  const emit = useEffectEvent((text: string) => {
    onChange(text);
  });
  // What the effects below start from, read once at mount.
  const first = useRef({ value, readOnly, marks, label });

  useEffect(() => {
    const parent = host.current;
    if (parent === null) return undefined;
    const start = first.current;
    const created = new EditorView({
      parent,
      state: EditorState.create({
        doc: start.value,
        extensions: [
          lineNumbers(),
          highlightActiveLine(),
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          yaml(),
          syntaxHighlighting(classHighlighter),
          marksField,
          lock.current.of(lockOf(start.readOnly)),
          EditorView.contentAttributes.of({ 'aria-label': start.label, spellcheck: 'false' }),
          EditorView.updateListener.of((update) => {
            if (!update.docChanged) return;
            if (update.transactions.some((tr) => tr.annotation(FromOutside) === true)) return;
            emit(update.state.doc.toString());
          }),
        ],
      }),
    });
    created.dispatch({ effects: SetMarks.of(start.marks) });
    view.current = created;
    return () => {
      created.destroy();
      view.current = null;
    };
  }, []);

  useEffect(() => {
    const current = view.current;
    if (current === null) return;
    const text = current.state.doc.toString();
    if (text === value) return;
    current.dispatch({
      changes: { from: 0, to: text.length, insert: value },
      annotations: FromOutside.of(true),
    });
  }, [value]);

  // After the text: the lines of the marks are those of the text the editor shows now.
  useEffect(() => {
    view.current?.dispatch({ effects: SetMarks.of(marks) });
  }, [marks, value]);

  useEffect(() => {
    view.current?.dispatch({ effects: lock.current.reconfigure(lockOf(readOnly)) });
  }, [readOnly]);

  return <div className={`yed${readOnly ? ' ro' : ''}`} ref={host} />;
}
