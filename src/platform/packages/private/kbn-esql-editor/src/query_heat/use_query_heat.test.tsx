/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { renderHook } from '@testing-library/react';
import type { monaco } from '@kbn/code-editor';
import { useQueryHeat } from './use_query_heat';
import type { EditorCommandHeat } from './query_heat';

const query = 'FROM logs\n| STATS c = COUNT(*)';
const heat: EditorCommandHeat = {
  query,
  commands: [
    { start: 0, end: 9, share: 0.2, level: 'cool', label: '20%', operators: ['LuceneSource'] },
    { start: 12, end: 30, share: 0.8, level: 'hot', label: '80%', operators: ['HashAggregation'] },
  ],
};

const buildEditor = (initialText: string) => {
  let text = initialText;
  const contentListeners: Array<() => void> = [];
  const dispose = jest.fn();
  const collection = { set: jest.fn(), clear: jest.fn() };

  const model = {
    getValue: () => text,
    getPositionAt: (offset: number) => {
      const lines = text.slice(0, offset).split('\n');
      return { lineNumber: lines.length, column: lines[lines.length - 1].length + 1 };
    },
    getLineMaxColumn: (line: number) => text.split('\n')[line - 1].length + 1,
  };
  const editor = {
    getModel: () => model,
    createDecorationsCollection: jest.fn(() => collection),
    onDidChangeModelContent: jest.fn((listener: () => void) => {
      contentListeners.push(listener);
      return { dispose };
    }),
  };

  return {
    editor: editor as unknown as monaco.editor.IStandaloneCodeEditor,
    createCollection: editor.createDecorationsCollection,
    collection,
    dispose,
    edit: (next: string) => {
      text = next;
      contentListeners.forEach((listener) => listener());
    },
  };
};

type Built = ReturnType<typeof buildEditor>;

const render = (props: { editor?: Built['editor']; heat?: EditorCommandHeat }) =>
  renderHook((hookProps) => useQueryHeat(hookProps), { initialProps: props });

describe('useQueryHeat', () => {
  beforeEach(() => jest.clearAllMocks());

  it('decorates the commands while the text is the one the heat was measured on', () => {
    const built = buildEditor(query);

    render({ editor: built.editor, heat });

    const decorations = built.collection.set.mock.calls.at(-1)?.[0];
    expect(decorations).toHaveLength(6);
    // The stripes come first, one per line, and then a hover and a share for each command.
    expect(decorations[0].options.linesDecorationsClassName).toBe(
      'esqlHeatStripe esqlHeatStripe--cool'
    );
    expect(decorations[1].options.linesDecorationsClassName).toBe(
      'esqlHeatStripe esqlHeatStripe--hot'
    );
  });

  it('removes the decorations once the query is edited, and brings them back if it is restored', () => {
    const built = buildEditor(query);
    render({ editor: built.editor, heat });

    built.edit(`${query}\n| LIMIT 1`);
    expect(built.collection.set).toHaveBeenLastCalledWith([]);

    built.edit(query);
    expect(built.collection.set.mock.calls.at(-1)?.[0]).toHaveLength(6);
  });

  it('does nothing without an editor or without heat, and cleans up after itself', () => {
    const built = buildEditor(query);

    render({ editor: undefined, heat }).unmount();
    render({ editor: built.editor, heat: undefined }).unmount();
    expect(built.createCollection).not.toHaveBeenCalled();

    render({ editor: built.editor, heat }).unmount();
    expect(built.collection.clear).toHaveBeenCalled();
    expect(built.dispose).toHaveBeenCalledTimes(1);
  });

  it('decorates the new editor when the editor is mounted again, and lets go of the old one', () => {
    const first = buildEditor(query);
    const second = buildEditor(query);
    const { rerender } = render({ editor: first.editor, heat });
    expect(first.collection.set).toHaveBeenCalled();

    rerender({ editor: second.editor, heat });

    expect(first.collection.clear).toHaveBeenCalled();
    expect(first.dispose).toHaveBeenCalled();
    expect(second.collection.set.mock.calls.at(-1)?.[0]).toHaveLength(6);
  });
});
