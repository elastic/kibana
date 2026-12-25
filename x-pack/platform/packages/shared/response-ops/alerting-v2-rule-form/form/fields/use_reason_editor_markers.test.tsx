/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { monaco } from '@kbn/code-editor';
import { useReasonEditorMarkers } from './use_reason_editor_markers';

const OWNER = 'alertingV2ReasonTemplate';

// A single-line model, enough to convert the offsets of a template into editor positions.
const createModel = (initialValue: string) => {
  const model = {
    value: initialValue,
    getValue: () => model.value,
    getPositionAt: (offset: number) => ({ lineNumber: 1, column: offset + 1 }),
  };
  return model;
};

const createEditor = (model: ReturnType<typeof createModel> | null) => {
  const contentListener = { dispose: jest.fn() };
  const decorations = { set: jest.fn(), clear: jest.fn() };
  const editor = {
    getModel: jest.fn(() => model),
    onDidChangeModelContent: jest.fn((_listener: () => void) => contentListener),
    createDecorationsCollection: jest.fn(() => decorations),
  };
  return {
    editor: editor as unknown as monaco.editor.IStandaloneCodeEditor,
    editorMock: editor,
    contentListener,
    decorations,
  };
};

describe('useReasonEditorMarkers', () => {
  let setModelMarkers: jest.SpyInstance;

  beforeEach(() => {
    setModelMarkers = jest.spyOn(monaco.editor, 'setModelMarkers').mockImplementation();
  });

  afterEach(() => {
    setModelMarkers.mockRestore();
    jest.useRealTimers();
  });

  const attach = (template: string, columns: string[] = []) => {
    const model = createModel(template);
    const attached = createEditor(model);
    const hook = renderHook(({ columnNames }) => useReasonEditorMarkers(columnNames), {
      initialProps: { columnNames: columns },
    });
    const detach = hook.result.current(attached.editor);
    return { model, detach, ...attached, ...hook };
  };

  const typeIn = (
    {
      model,
      editorMock,
    }: {
      model: ReturnType<typeof createModel>;
      editorMock: { onDidChangeModelContent: jest.Mock };
    },
    template: string
  ) => {
    model.value = template;
    const [[onChange]] = editorMock.onDidChangeModelContent.mock.calls;
    onChange();
  };

  describe('syntax errors', () => {
    it('marks the part of the template that does not parse as an error', () => {
      const { model } = attach('hello {{ data.x');

      expect(setModelMarkers).toHaveBeenLastCalledWith(model, OWNER, [
        expect.objectContaining({
          severity: monaco.MarkerSeverity.Error,
          message: expect.stringContaining('not closed'),
          startLineNumber: 1,
          startColumn: 7,
          endLineNumber: 1,
          endColumn: 16,
        }),
      ]);
    });

    it('shows the error and no warnings, and removes the highlight, when the template does not parse', () => {
      const { model, decorations } = attach('{{ data.p95 }} {{ data.x', ['host.name']);

      expect(setModelMarkers).toHaveBeenLastCalledWith(model, OWNER, [
        expect.objectContaining({ severity: monaco.MarkerSeverity.Error }),
      ]);
      expect(decorations.clear).toHaveBeenCalled();
      expect(decorations.set).not.toHaveBeenCalled();
    });
  });

  describe('variables that will render empty', () => {
    it('marks a variable that is not a column as a warning, where it is', () => {
      const { model } = attach('Delay: {{ data.p95 }} on {{ data.host.name }}', ['host.name']);

      expect(setModelMarkers).toHaveBeenLastCalledWith(model, OWNER, [
        expect.objectContaining({
          severity: monaco.MarkerSeverity.Warning,
          message: expect.stringContaining('data.p95'),
          startLineNumber: 1,
          startColumn: 11,
          endLineNumber: 1,
          endColumn: 19,
        }),
      ]);
    });

    it.each([
      ['a query column', '{{ data.p95 }}', 'data.p95'],
      ['a rule field', '{{ rule.nmae }}', 'rule.nmae'],
      ['a variable outside the data and rule namespaces', '{{ flight.delay }}', 'flight.delay'],
    ])('names the variable in the message for %s', (_, template, name) => {
      const { model } = attach(template, ['host.name']);

      expect(setModelMarkers).toHaveBeenLastCalledWith(model, OWNER, [
        expect.objectContaining({
          severity: monaco.MarkerSeverity.Warning,
          message: expect.stringContaining(name),
        }),
      ]);
    });

    it('highlights the variable, without repeating the message of the marker', () => {
      const { decorations } = attach('Delay: {{ data.p95 }}', ['host.name']);

      expect(decorations.set).toHaveBeenLastCalledWith([
        {
          range: { startLineNumber: 1, startColumn: 11, endLineNumber: 1, endColumn: 19 },
          options: expect.objectContaining({ inlineClassName: 'alertingV2ReasonUnknownVariable' }),
        },
      ]);
      const [[highlights]] = decorations.set.mock.calls.slice(-1);
      expect(highlights[0].options).not.toHaveProperty('hoverMessage');
    });

    it('sets no markers and no highlights when every variable is a column', () => {
      const { model, decorations } = attach('{{ data.host.name }} {{ data.p95 }}', [
        'host.name',
        'p95',
      ]);

      expect(setModelMarkers).toHaveBeenLastCalledWith(model, OWNER, []);
      expect(decorations.set).toHaveBeenLastCalledWith([]);
    });

    it('does not check the data variables while the columns are not known', () => {
      const { model, decorations } = attach('{{ data.p95 }}', []);

      expect(setModelMarkers).toHaveBeenLastCalledWith(model, OWNER, []);
      expect(decorations.set).toHaveBeenLastCalledWith([]);
    });

    it('clears the markers and the highlight for an empty template', () => {
      const { model, decorations } = attach('   ', ['host.name']);

      expect(setModelMarkers).toHaveBeenLastCalledWith(model, OWNER, []);
      expect(decorations.clear).toHaveBeenCalled();
    });
  });

  describe('updates', () => {
    it('updates the markers after the user stops typing', () => {
      const attached = attach('CPU on {{ data.host.name }}', ['host.name']);
      setModelMarkers.mockClear();
      jest.useFakeTimers();

      typeIn(attached, 'CPU on {{ data.host.name');
      jest.advanceTimersByTime(299);
      expect(setModelMarkers).not.toHaveBeenCalled();

      jest.advanceTimersByTime(1);
      expect(setModelMarkers).toHaveBeenCalledWith(attached.model, OWNER, [
        expect.objectContaining({ message: expect.stringContaining('not closed') }),
      ]);
    });

    it('uses the columns as they are now, not as they were when it attached', () => {
      const attached = attach('{{ data.p95 }}', []);
      jest.useFakeTimers();

      attached.rerender({ columnNames: ['host.name'] });
      setModelMarkers.mockClear();
      typeIn(attached, '{{ data.p95 }} ');
      jest.advanceTimersByTime(300);

      expect(setModelMarkers).toHaveBeenCalledWith(attached.model, OWNER, [
        expect.objectContaining({ message: expect.stringContaining('data.p95') }),
      ]);
    });

    it('refreshes the markers and the highlight when the columns change', () => {
      const { model, decorations, rerender } = attach('{{ data.p95 }}', []);
      expect(setModelMarkers).toHaveBeenLastCalledWith(model, OWNER, []);

      rerender({ columnNames: ['host.name'] });

      expect(setModelMarkers).toHaveBeenLastCalledWith(model, OWNER, [
        expect.objectContaining({
          severity: monaco.MarkerSeverity.Warning,
          message: expect.stringContaining('data.p95'),
        }),
      ]);
      expect(decorations.set).toHaveBeenLastCalledWith([
        expect.objectContaining({
          options: expect.objectContaining({ inlineClassName: 'alertingV2ReasonUnknownVariable' }),
        }),
      ]);
    });

    it('does not refresh anything before it is attached', () => {
      const { rerender } = renderHook(({ columnNames }) => useReasonEditorMarkers(columnNames), {
        initialProps: { columnNames: [] as string[] },
      });

      rerender({ columnNames: ['host.name'] });

      expect(setModelMarkers).not.toHaveBeenCalled();
    });
  });

  describe('detaching', () => {
    it('stops listening, removes the highlight and cancels a pending update', () => {
      const attached = attach('CPU on {{ data.host.name }}', ['host.name']);
      setModelMarkers.mockClear();
      attached.decorations.clear.mockClear();
      jest.useFakeTimers();

      typeIn(attached, '{{ data.x');
      attached.detach();
      jest.advanceTimersByTime(1000);

      expect(attached.contentListener.dispose).toHaveBeenCalledTimes(1);
      expect(attached.decorations.clear).toHaveBeenCalledTimes(1);
      expect(setModelMarkers).not.toHaveBeenCalled();
    });

    it('does not refresh when the columns change after detaching', () => {
      const attached = attach('{{ data.p95 }}', []);
      attached.detach();
      setModelMarkers.mockClear();

      attached.rerender({ columnNames: ['host.name'] });

      expect(setModelMarkers).not.toHaveBeenCalled();
    });
  });

  it('does nothing when the editor has no model', () => {
    const { editor, editorMock, decorations } = createEditor(null);
    const { result } = renderHook(() => useReasonEditorMarkers(['host.name']));

    const detach = result.current(editor);

    expect(setModelMarkers).not.toHaveBeenCalled();
    expect(editorMock.onDidChangeModelContent).not.toHaveBeenCalled();
    expect(() => detach()).not.toThrow();
    expect(decorations.clear).toHaveBeenCalledTimes(1);
  });
});
