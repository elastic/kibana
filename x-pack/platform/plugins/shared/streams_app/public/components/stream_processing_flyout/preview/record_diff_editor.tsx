/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import {
  CODE_EDITOR_DEFAULT_THEME_ID,
  XJsonLang,
  initializeRegisteredLanguagesTheme,
  monaco,
} from '@kbn/code-editor';
import React, { useLayoutEffect, useRef } from 'react';

// Read when an editor is made and not when this file is loaded, which a test without Monaco does.
const getEditorOptions = (): monaco.editor.IStandaloneDiffEditorConstructionOptions => ({
  automaticLayout: true,
  theme: CODE_EDITOR_DEFAULT_THEME_ID,
  // One column, with a removed line above the line that replaces it.
  renderSideBySide: false,
  readOnly: true,
  lightbulb: { enabled: monaco.editor.ShowLightbulbIconMode.Off },
  bracketPairColorization: { enabled: false },
  fontSize: 12,
  fontFamily: 'Roboto Mono',
  lineHeight: 21,
  lineNumbers: 'off',
  minimap: { enabled: false },
  overviewRulerBorder: false,
  scrollbar: { alwaysConsumeMouseWheel: false, useShadows: false },
  scrollBeyondLastLine: false,
  wordWrap: 'on',
  wrappingIndent: 'indent',
  renderLineHighlight: 'none',
  matchBrackets: 'never',
  contextmenu: false,
});

const disposeModels = (models: monaco.editor.IDiffEditorModel | null): void => {
  models?.original.dispose();
  models?.modified.dispose();
};

/**
 * Two JSON texts as one inline diff that cannot be edited, as the processing tab shows the
 * changes of a document. It fills the element it is put in, which has to have a height.
 */
export function RecordDiffEditor({ before, after }: { before: string; after: string }) {
  const euiTheme = useEuiTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<monaco.editor.IStandaloneDiffEditor | null>(null);

  // Before the editor is created: Monaco falls back to the light theme for a theme id it does
  // not know yet, and defining the theme later does not bring the editor back.
  useLayoutEffect(() => {
    initializeRegisteredLanguagesTheme(euiTheme);
  }, [euiTheme]);

  useLayoutEffect(() => {
    if (!containerRef.current) {
      return;
    }
    const editor = monaco.editor.createDiffEditor(containerRef.current, getEditorOptions());
    editorRef.current = editor;
    return () => {
      // The editor does not own its models, so they outlive it unless they are disposed.
      const models = editor.getModel();
      editor.dispose();
      disposeModels(models);
      editorRef.current = null;
    };
  }, []);

  // The editor stays when the texts change, which they do while a processor is typed, so that
  // it keeps its place.
  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (!editor) {
      return;
    }
    const previous = editor.getModel();
    editor.setModel({
      original: monaco.editor.createModel(before, XJsonLang.ID),
      modified: monaco.editor.createModel(after, XJsonLang.ID),
    });
    disposeModels(previous);
  }, [before, after]);

  return (
    <div
      ref={containerRef}
      css={css`
        inline-size: 100%;
        block-size: 100%;
      `}
      data-test-subj="streamsRecordDiffEditor"
    />
  );
}
