/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useCallback, useRef, type MutableRefObject } from 'react';
import { monaco } from '@kbn/code-editor';
import {
  isCodeActionMenuVisible,
  shouldAutoTriggerSuggestions,
  trackSuggestionPopupState,
} from '../helpers';

interface UseSuggestionTriggerParams {
  editorRef: MutableRefObject<monaco.editor.IStandaloneCodeEditor | undefined>;
  editorModel: MutableRefObject<monaco.editor.ITextModel | undefined>;
  /** True while the time picker is open, when focusing the editor must not open suggestions. */
  datePickerOpenStatusRef: MutableRefObject<boolean>;
}

/** Decides when the editor opens the autocomplete suggestions on its own. */
export const useSuggestionTrigger = ({
  editorRef,
  editorModel,
  datePickerOpenStatusRef,
}: UseSuggestionTriggerParams) => {
  // Set by features that handle the next focus or key themselves, so no suggestions open over them.
  const suppressSuggestionsRef = useRef(false);
  // Kept up to date from the Monaco suggest widget, to avoid re-triggering while it is open.
  const isSuggestionPopupOpenRef = useRef(false);
  const isFirstFocusRef = useRef(true);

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

  /** Opens the suggestions when the editor gets the focus, and follows the Monaco suggest widget. */
  const setupSuggestionListeners = useCallback(
    (editor: monaco.editor.IStandaloneCodeEditor): monaco.IDisposable[] => [
      editor.onDidFocusEditorText(() => {
        // Skip triggering suggestions on initial focus to avoid interfering
        // with editor initialization and automated tests
        // Also skip when date picker is open to prevent overlap
        if (!isFirstFocusRef.current && !datePickerOpenStatusRef.current) {
          triggerSuggestions();
        }

        isFirstFocusRef.current = false;
      }),
      // Tab pressed with no suggestions open: skip the next automatic trigger
      editor.onKeyDown((e) => {
        if (e.keyCode === monaco.KeyCode.Tab && !e.shiftKey && !isSuggestionPopupOpenRef.current) {
          suppressSuggestionsRef.current = true;
        }
      }),
      trackSuggestionPopupState(editor, isSuggestionPopupOpenRef),
    ],
    [triggerSuggestions, datePickerOpenStatusRef]
  );

  return {
    suppressSuggestionsRef,
    isSuggestionPopupOpenRef,
    triggerSuggestions,
    maybeTriggerSuggestions,
    setupSuggestionListeners,
  };
};
