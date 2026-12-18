/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import React from 'react';
import { Provider } from 'react-redux-v7';
import { parseDocument } from 'yaml';
import type { monaco } from '@kbn/monaco';
import { useWorkflowIdDecorations } from './use_workflow_id_decorations';
import type { WorkflowsResponse } from '../../../../entities/workflows/model/types';
import { createMockStore } from '../../../../entities/workflows/store/__mocks__/store.mock';
import { setWorkflows } from '../../../../entities/workflows/store/workflow_detail/slice';

jest.mock('@kbn/monaco', () => {
  const actualMonaco = jest.requireActual('@kbn/monaco');
  return {
    ...actualMonaco,
    monaco: {
      ...actualMonaco.monaco,
      Range: jest.fn((startLine: number, startCol: number, endLine: number, endCol: number) => ({
        startLineNumber: startLine,
        startColumn: startCol,
        endLineNumber: endLine,
        endColumn: endCol,
      })),
    },
  };
});

const createMockModel = (value: string) => {
  const lines = value.split('\n');
  return {
    getValue: jest.fn(() => value),
    getLineContent: jest.fn((lineNum: number) => lines[lineNum - 1] ?? ''),
    getPositionAt: jest.fn((offset: number) => {
      let remaining = offset;
      for (let i = 0; i < lines.length; i++) {
        if (remaining <= lines[i].length) {
          return { lineNumber: i + 1, column: remaining + 1 };
        }
        remaining -= lines[i].length + 1;
      }
      return { lineNumber: lines.length, column: (lines[lines.length - 1]?.length ?? 0) + 1 };
    }),
  } as unknown as monaco.editor.ITextModel;
};

const createMockEditor = (value: string) => {
  const model = createMockModel(value);
  const decorationsCollection = {
    clear: jest.fn(),
    set: jest.fn(),
  };
  return {
    editor: {
      createDecorationsCollection: jest.fn(() => decorationsCollection),
      getModel: jest.fn(() => model),
    } as unknown as monaco.editor.IStandaloneCodeEditor,
    decorationsCollection,
  };
};

const renderWithStore = (
  editorInstance: monaco.editor.IStandaloneCodeEditor | null,
  yamlDoc: ReturnType<typeof parseDocument> | null,
  isEditorMounted: boolean,
  workflows?: WorkflowsResponse
) => {
  const store = createMockStore();
  if (workflows) {
    store.dispatch(setWorkflows(workflows));
  }

  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(Provider, { store }, children);

  return {
    ...renderHook(
      () =>
        useWorkflowIdDecorations({
          editor: editorInstance,
          yamlDocument: yamlDoc,
          isEditorMounted,
        }),
      { wrapper }
    ),
    store,
  };
};

describe('useWorkflowIdDecorations', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it('does not create decorations when editor is null', () => {
    const yamlString = 'version: "1"\nname: test';
    const doc = parseDocument(yamlString, { keepSourceTokens: true });

    renderWithStore(null, doc, true);
    jest.advanceTimersByTime(200);

    // No errors, ref stays null
  });

  it('does not create decorations when yamlDocument is null', () => {
    const yamlString = 'version: "1"\nname: test';
    const { editor } = createMockEditor(yamlString);

    renderWithStore(editor, null, true);
    jest.advanceTimersByTime(200);

    expect(editor.createDecorationsCollection).not.toHaveBeenCalled();
  });

  it('does not create decorations when there are no workflow.execute steps', () => {
    const yamlString = [
      'version: "1"',
      'name: test',
      'steps:',
      '  - id: step-1',
      '    type: connector',
      '    with:',
      '      connector-id: abc',
    ].join('\n');
    const doc = parseDocument(yamlString, { keepSourceTokens: true });
    const { editor } = createMockEditor(yamlString);

    renderWithStore(editor, doc, true);
    jest.advanceTimersByTime(200);

    // No decorations created because no workflow.execute steps
    expect(editor.createDecorationsCollection).not.toHaveBeenCalled();
  });

  describe('managed badge', () => {
    const yamlString = [
      'version: "1"',
      'name: test',
      'steps:',
      '  - name: call_child',
      '    type: workflow.execute',
      '    with:',
      '      workflow-id: child-workflow # trailing comment',
    ].join('\n');

    const renderWithChild = (managed?: true) => {
      const doc = parseDocument(yamlString, { keepSourceTokens: true });
      const { editor } = createMockEditor(yamlString);
      renderWithStore(editor, doc, true, {
        workflows: { 'child-workflow': { id: 'child-workflow', name: 'Child', managed } },
        totalWorkflows: 1,
      });
      jest.advanceTimersByTime(200);
      return (editor.createDecorationsCollection as jest.Mock).mock
        .calls[0][0] as Array<monaco.editor.IModelDeltaDecoration>;
    };

    it('should add a managed badge after the value when the workflow is managed', () => {
      const decorations = renderWithChild(true);

      expect(decorations).toHaveLength(2);
      expect(decorations[1]).toEqual({
        // The end of `child-workflow`, before the trailing comment.
        range: { startLineNumber: 7, startColumn: 33, endLineNumber: 7, endColumn: 34 },
        options: expect.objectContaining({
          after: expect.objectContaining({
            content: 'Managed',
            inlineClassName: 'workflow-managed-badge',
          }),
        }),
      });
    });

    it('should not add a managed badge when the workflow is not managed', () => {
      const decorations = renderWithChild();

      expect(decorations).toHaveLength(1);
      expect(decorations[0].options.before?.content).toBe('✓ Child');
    });
  });
});
