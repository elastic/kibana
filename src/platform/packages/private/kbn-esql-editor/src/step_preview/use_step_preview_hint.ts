/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useCallback, useEffect } from 'react';
import { monaco } from '@kbn/code-editor';
import type { Storage } from '@kbn/kibana-utils-browser';
import type { PreviewTarget } from './preview_target';

export const PREVIEW_HINT_CLASS = 'esqlStepPreviewHint';
export const PREVIEW_HINT_STORAGE_KEY = 'esqlEditor.stepPreviewHintShownCount';
export const MAX_HINT_COUNT = 5;
export const HINT_DELAY_MS = 400;

// In a shorter query there is little to look at in between.
const MIN_STEPS_FOR_HINT = 3;

interface UseStepPreviewHintParams {
  editor: monaco.editor.IStandaloneCodeEditor | undefined;
  isEnabled: boolean;
  getTarget: (editor: monaco.editor.IStandaloneCodeEditor) => PreviewTarget | undefined;
  storage: Pick<Storage, 'get' | 'set'>;
}

/**
 * Tells about the preview shortcut at the end of the line, the first few times the user moves the
 * cursor to a step of a longer query. Typing does not show it. Returns a function that stops the
 * hint for good, for when the user finds the preview.
 */
export const useStepPreviewHint = ({
  editor,
  isEnabled,
  getTarget,
  storage,
}: UseStepPreviewHintParams) => {
  useEffect(() => {
    const getShownCount = () => Number(storage.get(PREVIEW_HINT_STORAGE_KEY) ?? 0);
    if (!editor?.getModel() || !isEnabled || getShownCount() >= MAX_HINT_COUNT) {
      return;
    }

    const collection = editor.createDecorationsCollection([]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hide = () => {
      clearTimeout(timer);
      collection.clear();
    };

    const showHint = () => {
      const target = getTarget(editor);
      const shownCount = getShownCount();
      const lineNumber = target?.lineNumber;
      const column = lineNumber && editor.getModel()?.getLineMaxColumn(lineNumber);
      if (
        !target ||
        !lineNumber ||
        !column ||
        target.steps.length < MIN_STEPS_FOR_HINT ||
        shownCount >= MAX_HINT_COUNT
      ) {
        return;
      }
      collection.set([
        {
          range: {
            startLineNumber: lineNumber,
            startColumn: column,
            endLineNumber: lineNumber,
            endColumn: column,
          },
          options: { afterContentClassName: PREVIEW_HINT_CLASS },
        },
      ]);
      storage.set(PREVIEW_HINT_STORAGE_KEY, shownCount + 1);
    };

    const cursorDisposable = editor.onDidChangeCursorPosition(({ reason }) => {
      hide();
      if (reason === monaco.editor.CursorChangeReason.Explicit) {
        timer = setTimeout(showHint, HINT_DELAY_MS);
      }
    });
    const contentDisposable = editor.onDidChangeModelContent(hide);

    return () => {
      hide();
      cursorDisposable.dispose();
      contentDisposable.dispose();
    };
  }, [editor, isEnabled, getTarget, storage]);

  return useCallback(
    () => storage.set(PREVIEW_HINT_STORAGE_KEY, MAX_HINT_COUNT),
    [storage]
  );
};
