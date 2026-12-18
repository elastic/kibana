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

/**
 * Keeps suggestions alive when the text before the cursor ends with:
 * - a token character (`[\w`]`)
 * - a space
 * - `::`
 * - `.`
 */
const shouldAutoTriggerSuggestions = (lineContentBeforeCursor: string): boolean => {
  const lastCharacter = lineContentBeforeCursor.at(-1);
  const spaceHasBeenTyped = lineContentBeforeCursor.endsWith(' ');
  const inlineCastHasBeenTyped = lineContentBeforeCursor.endsWith('::');
  const dotHasBeenTyped = lineContentBeforeCursor.endsWith('.');
  const currentTokenHasBeenTyped = Boolean(lastCharacter && /[\w`]/.test(lastCharacter));

  return spaceHasBeenTyped || inlineCastHasBeenTyped || dotHasBeenTyped || currentTokenHasBeenTyped;
};

/**
 * Tracks the Monaco suggest-widget visibility so the editor can avoid
 * re-triggering autocomplete while the popup is already open.
 */
const trackSuggestionPopupState = (
  editor: monaco.editor.IStandaloneCodeEditor,
  isSuggestionPopupOpenRef: React.MutableRefObject<boolean>
): monaco.IDisposable => {
  const suggestionController = editor.getContribution('editor.contrib.suggestController');
  const suggestionWidget = suggestionController?.widget?.value;

  const disposables: monaco.IDisposable[] = [];
  if (suggestionWidget?.onDidShow && suggestionWidget?.onDidHide) {
    disposables.push(
      suggestionWidget.onDidShow(() => {
        isSuggestionPopupOpenRef.current = true;
      })
    );
    disposables.push(
      suggestionWidget.onDidHide(() => {
        isSuggestionPopupOpenRef.current = false;
      })
    );
  }
  return { dispose: () => disposables.forEach((d) => d.dispose()) };
};

/**
 * Checks if the code actions menu is being displayed.
 * @param editor
 * @returns
 */
const isCodeActionMenuVisible = (editor: monaco.editor.IStandaloneCodeEditor): boolean => {
  const actionWidgetList = editor.getDomNode()?.querySelector('.action-widget .actionList');
  if (actionWidgetList) {
    return Array.from(actionWidgetList.children).length > 0;
  }
  return false;
};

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
