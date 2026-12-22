/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { monaco } from '@kbn/code-editor';

type MouseListener = (event: { target: { element: HTMLElement | null } }) => void;
type CursorListener = (event: { reason: number }) => void;

const addListener = <T>(listeners: Set<T>, listener: T) => {
  listeners.add(listener);
  return { dispose: () => listeners.delete(listener) };
};

/** An editor with only what the step preview uses, and the means to act on it like a user. */
export const buildFakeEditor = (initialText: string) => {
  let text = initialText;
  let offset = 0;
  const contentListeners = new Set<() => void>();
  const cursorListeners = new Set<CursorListener>();
  const mouseListeners = new Set<MouseListener>();
  const actions = new Map<string, () => void>();
  const collections: monaco.editor.IModelDeltaDecoration[][] = [];

  const getPositionAt = (position: number) => {
    const lines = text.slice(0, position).split('\n');
    return { lineNumber: lines.length, column: lines[lines.length - 1].length + 1 };
  };
  const getLineContent = (line: number) => text.split('\n')[line - 1];

  const model = {
    getValue: () => text,
    getPositionAt,
    getOffsetAt: () => offset,
    getLineContent,
    getLineMaxColumn: (line: number) => getLineContent(line).length + 1,
  };
  const editor = {
    getModel: () => model,
    getPosition: () => getPositionAt(offset),
    createDecorationsCollection: () => {
      const id = collections.push([]) - 1;
      return {
        set: (decorations: monaco.editor.IModelDeltaDecoration[]) => {
          collections[id] = decorations;
        },
        clear: () => {
          collections[id] = [];
        },
      };
    },
    onDidChangeModelContent: (listener: () => void) => addListener(contentListeners, listener),
    onDidChangeCursorPosition: (listener: CursorListener) => addListener(cursorListeners, listener),
    onMouseDown: (listener: MouseListener) => addListener(mouseListeners, listener),
    addAction: ({ id, run }: { id: string; run: () => void }) => {
      actions.set(id, run);
      return { dispose: () => actions.delete(id) };
    },
  };

  return {
    editor: editor as unknown as monaco.editor.IStandaloneCodeEditor,
    /** All the decorations that are shown now. */
    getDecorations: () => collections.flat(),
    getListenerCount: () =>
      contentListeners.size + cursorListeners.size + mouseListeners.size + actions.size,
    /** Puts the cursor at the start of the given text. */
    moveCursorTo: (target: string, reason: number) => {
      offset = text.indexOf(target);
      cursorListeners.forEach((listener) => listener({ reason }));
    },
    edit: (next: string) => {
      text = next;
      contentListeners.forEach((listener) => listener());
    },
    clickOn: (className: string) => {
      const element = document.createElement('div');
      element.className = className;
      mouseListeners.forEach((listener) => listener({ target: { element } }));
    },
    runAction: (id: string) => actions.get(id)?.(),
  };
};
