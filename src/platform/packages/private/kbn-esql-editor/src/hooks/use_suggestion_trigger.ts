/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useCallback, useRef, type MutableRefObject } from 'react';
import type { monaco } from '@kbn/code-editor';
import { isCodeActionMenuVisible, shouldAutoTriggerSuggestions } from '../helpers';

interface UseSuggestionTriggerParams {
  editorRef: MutableRefObject<monaco.editor.IStandaloneCodeEditor | undefined>;
  editorModel: MutableRefObject<monaco.editor.ITextModel | undefined>;
}

/** Decides when the editor opens the autocomplete suggestions on its own. */
export const useSuggestionTrigger = ({ editorRef, editorModel }: UseSuggestionTriggerParams) => {
  // Set by features that handle the next focus or key themselves, so no suggestions open over them.
  const suppressSuggestionsRef = useRef(false);
  // Kept up to date from the Monaco suggest widget, to avoid re-triggering while it is open.
  const isSuggestionPopupOpenRef = useRef(false);

  const triggerSuggestions = useCallback(() => {
    setTimeout(() => {
      if (suppressSuggestionsRef.current) {
        suppressSuggestionsRef.current = false;
        return;
      }

      // Focus may have moved on since (e.g. to the visor input); triggerSuggest would steal it back
      if (!editorRef.current?.hasTextFocus()) {
        return;
      }

      // When the quick fix menu is displayed, it triggers onDidFocusEditorText,
      // calling then this method that makes the popup to close right away.
      // If the quick fix menu is visible, do not trigger suggestions to avoid this issue.
      if (isCodeActionMenuVisible(editorRef.current)) {
        return;
      }

      editorRef.current.trigger(undefined, 'editor.action.triggerSuggest', { auto: true });
    }, 0);
  }, [editorRef]);

  const maybeTriggerSuggestions = useCallback(() => {
    const { current: editor } = editorRef;
    const { current: model } = editorModel;

    if (!editor || !model || isSuggestionPopupOpenRef.current || !editor.hasTextFocus()) {
      return;
    }

    const position = editor.getPosition();
    if (!position) {
      return;
    }

    const { lineNumber, column } = position;
    const lineContent = model.getLineContent(lineNumber);
    const lineContentBeforeCursor = lineContent.substring(0, column - 1);

    if (shouldAutoTriggerSuggestions(lineContentBeforeCursor)) {
      triggerSuggestions();
    }
  }, [editorRef, editorModel, triggerSuggestions]);

  return {
    suppressSuggestionsRef,
    isSuggestionPopupOpenRef,
    triggerSuggestions,
    maybeTriggerSuggestions,
  };
};
