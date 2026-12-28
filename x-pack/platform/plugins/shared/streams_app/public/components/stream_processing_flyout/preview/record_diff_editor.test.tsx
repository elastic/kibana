/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { render } from '@testing-library/react';
import { RecordDiffEditor } from './record_diff_editor';

interface FakeModel {
  value: string;
  language: string;
  dispose: jest.Mock;
}

interface FakeModels {
  original: FakeModel;
  modified: FakeModel;
}

// Monaco does not lay out in jsdom, so its editor is replaced by one that only holds its models.
// What is checked is what this component owns: one editor for its lifetime, and no model left.
const mockMonaco = {
  models: [] as FakeModel[],
  current: null as FakeModels | null,
  createDiffEditor: jest.fn(),
  disposeEditor: jest.fn(),
  initializeTheme: jest.fn(),
};

jest.mock('@kbn/code-editor', () => ({
  CODE_EDITOR_DEFAULT_THEME_ID: 'codeEditorTheme',
  XJsonLang: { ID: 'xjson' },
  initializeRegisteredLanguagesTheme: (...args: unknown[]) => mockMonaco.initializeTheme(...args),
  monaco: {
    editor: {
      ShowLightbulbIconMode: { Off: 'off' },
      createModel: (value: string, language: string): FakeModel => {
        const model = { value, language, dispose: jest.fn() };
        mockMonaco.models.push(model);
        return model;
      },
      createDiffEditor: (...args: unknown[]) => {
        mockMonaco.createDiffEditor(...args);
        return {
          getModel: () => mockMonaco.current,
          setModel: (models: FakeModels | null) => {
            mockMonaco.current = models;
          },
          dispose: mockMonaco.disposeEditor,
        };
      },
    },
  },
}));

const renderEditor = (before: string, after: string) => {
  const toElement = (nextBefore: string, nextAfter: string) => (
    <EuiProvider>
      <RecordDiffEditor before={nextBefore} after={nextAfter} />
    </EuiProvider>
  );
  const { rerender, unmount } = render(toElement(before, after));
  return {
    update: (nextBefore: string, nextAfter: string) => rerender(toElement(nextBefore, nextAfter)),
    unmount,
  };
};

const liveModels = () => mockMonaco.models.filter(({ dispose }) => dispose.mock.calls.length === 0);

describe('RecordDiffEditor', () => {
  beforeEach(() => {
    mockMonaco.models = [];
    mockMonaco.current = null;
    jest.clearAllMocks();
  });

  it('shows the two texts as one inline diff that cannot be edited', () => {
    renderEditor('{ "a": 1 }', '{ "a": 2 }');

    expect(mockMonaco.createDiffEditor).toHaveBeenCalledTimes(1);
    const [container, options] = mockMonaco.createDiffEditor.mock.calls[0];
    expect(container).toBeInstanceOf(HTMLDivElement);
    expect(options).toMatchObject({
      renderSideBySide: false,
      readOnly: true,
      theme: 'codeEditorTheme',
    });
    expect(mockMonaco.current?.original).toMatchObject({ value: '{ "a": 1 }', language: 'xjson' });
    expect(mockMonaco.current?.modified).toMatchObject({ value: '{ "a": 2 }', language: 'xjson' });
  });

  it('registers the theme before it makes the editor', () => {
    renderEditor('{}', '{}');

    expect(mockMonaco.initializeTheme.mock.invocationCallOrder[0]).toBeLessThan(
      mockMonaco.createDiffEditor.mock.invocationCallOrder[0]
    );
  });

  it('keeps the editor when the texts change, and disposes the texts it showed before', () => {
    const { update } = renderEditor('{ "a": 1 }', '{ "a": 2 }');
    update('{ "a": 1 }', '{ "a": 3 }');

    expect(mockMonaco.createDiffEditor).toHaveBeenCalledTimes(1);
    expect(mockMonaco.disposeEditor).not.toHaveBeenCalled();
    expect(mockMonaco.current?.modified.value).toBe('{ "a": 3 }');
    expect(mockMonaco.models).toHaveLength(4);
    expect(liveModels()).toEqual([mockMonaco.current?.original, mockMonaco.current?.modified]);
  });

  it('makes no new texts when it renders again with the same ones', () => {
    const { update } = renderEditor('{}', '{}');
    update('{}', '{}');

    expect(mockMonaco.models).toHaveLength(2);
  });

  it('leaves no editor and no text behind when it is removed', () => {
    const { unmount } = renderEditor('{ "a": 1 }', '{ "a": 2 }');
    unmount();

    expect(mockMonaco.disposeEditor).toHaveBeenCalledTimes(1);
    expect(liveModels()).toEqual([]);
  });
});
