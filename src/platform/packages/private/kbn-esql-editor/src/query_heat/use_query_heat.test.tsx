/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { act, renderHook } from '@testing-library/react';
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

const render = (heatToShow?: EditorCommandHeat) =>
  renderHook(({ shown }) => useQueryHeat(shown), { initialProps: { shown: heatToShow } });

describe('useQueryHeat', () => {
  beforeEach(() => jest.clearAllMocks());

  it('decorates the commands while the text is the one the heat was measured on', () => {
    const built = buildEditor(query);
    const { result } = render(heat);

    act(() => result.current(built.editor));

    const decorations = built.collection.set.mock.calls.at(-1)?.[0];
    expect(decorations).toHaveLength(4);
    // The stripes come first, one per line, and then a share for each command.
    expect(decorations[0].options.linesDecorationsClassName).toBe(
      'esqlHeatStripe esqlHeatStripe--cool'
    );
    expect(decorations[1].options.linesDecorationsClassName).toBe(
      'esqlHeatStripe esqlHeatStripe--hot'
    );
  });

  it('decorates an editor that is mounted after the heat was already set', () => {
    const built = buildEditor(query);
    const { result } = render(heat);
    // The editor does not exist yet at the first render, so there was nothing to decorate.
    expect(built.createCollection).not.toHaveBeenCalled();

    act(() => result.current(built.editor));

    expect(built.collection.set).toHaveBeenCalled();
  });

  it('follows the heat while the editor stays mounted, which is how Show on query is used', () => {
    const built = buildEditor(query);
    const { result, rerender } = render(undefined);
    // The editor is attached once, with nothing to show yet, and is never attached again.
    act(() => result.current(built.editor));
    expect(built.createCollection).not.toHaveBeenCalled();

    rerender({ shown: heat });

    expect(built.collection.set.mock.calls.at(-1)?.[0]).toHaveLength(4);

    rerender({ shown: undefined });

    expect(built.collection.clear).toHaveBeenCalled();
    expect(built.createCollection).toHaveBeenCalledTimes(1);

    rerender({ shown: heat });

    // Shown again by the same editor, which was not attached again.
    expect(built.createCollection).toHaveBeenCalledTimes(2);
    expect(built.collection.set.mock.calls.at(-1)?.[0]).toHaveLength(4);
  });

  it('removes the decorations once the query is edited, and brings them back if it is restored', () => {
    const built = buildEditor(query);
    const { result } = render(heat);
    act(() => result.current(built.editor));

    built.edit(`${query}\n| LIMIT 1`);
    expect(built.collection.set).toHaveBeenLastCalledWith([]);

    built.edit(query);
    expect(built.collection.set.mock.calls.at(-1)?.[0]).toHaveLength(4);
  });

  it('does nothing without an editor or without heat, and cleans up after itself', () => {
    const built = buildEditor(query);

    render(heat).unmount();
    const withoutHeat = render(undefined);
    act(() => withoutHeat.result.current(built.editor));
    withoutHeat.unmount();
    expect(built.createCollection).not.toHaveBeenCalled();

    const shown = render(heat);
    act(() => shown.result.current(built.editor));
    shown.unmount();
    expect(built.collection.clear).toHaveBeenCalled();
    expect(built.dispose).toHaveBeenCalledTimes(1);
  });

  it('decorates the new editor when the editor is mounted again, and lets go of the old one', () => {
    const first = buildEditor(query);
    const second = buildEditor(query);
    const { result } = render(heat);
    act(() => result.current(first.editor));
    expect(first.collection.set).toHaveBeenCalled();

    act(() => result.current(second.editor));

    expect(first.collection.clear).toHaveBeenCalled();
    expect(first.dispose).toHaveBeenCalled();
    expect(second.collection.set.mock.calls.at(-1)?.[0]).toHaveLength(4);
  });

  it('gives back the same function every time, so it can be used in an effect', () => {
    const { result, rerender } = render(heat);
    const first = result.current;

    rerender({ shown: { ...heat } });

    expect(result.current).toBe(first);
  });
});
