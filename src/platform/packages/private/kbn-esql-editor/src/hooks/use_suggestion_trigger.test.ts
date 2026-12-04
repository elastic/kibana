/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { renderHook, act } from '@testing-library/react';
import type { monaco } from '@kbn/code-editor';
import { useSuggestionTrigger } from './use_suggestion_trigger';

const SUGGEST_ACTION = 'editor.action.triggerSuggest';

const setup = ({
  lineContent = 'FROM logs',
  hasTextFocus = true,
  codeActionItems = 0,
}: { lineContent?: string; hasTextFocus?: boolean; codeActionItems?: number } = {}) => {
  const editor = {
    hasTextFocus: jest.fn(() => hasTextFocus),
    trigger: jest.fn(),
    getPosition: jest.fn(() => ({ lineNumber: 1, column: lineContent.length + 1 })),
    getDomNode: jest.fn(() => ({
      querySelector: () =>
        codeActionItems > 0 ? { children: new Array(codeActionItems).fill({}) } : null,
    })),
  };
  const model = { getLineContent: jest.fn(() => lineContent) };
  const editorRef = { current: editor } as unknown as React.MutableRefObject<
    monaco.editor.IStandaloneCodeEditor | undefined
  >;
  const editorModel = { current: model } as unknown as React.MutableRefObject<
    monaco.editor.ITextModel | undefined
  >;
  const { result } = renderHook(() => useSuggestionTrigger({ editorRef, editorModel }));
  return { editor, editorRef, editorModel, result };
};

describe('useSuggestionTrigger', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('triggerSuggestions', () => {
    it('opens the suggestions on the next tick', () => {
      const { editor, result } = setup();

      act(() => result.current.triggerSuggestions());
      expect(editor.trigger).not.toHaveBeenCalled();

      act(() => jest.runAllTimers());
      expect(editor.trigger).toHaveBeenCalledWith(undefined, SUGGEST_ACTION, { auto: true });
    });

    it('skips one trigger when the suggestions are suppressed, then works again', () => {
      const { editor, result } = setup();
      result.current.suppressSuggestionsRef.current = true;

      act(() => {
        result.current.triggerSuggestions();
        jest.runAllTimers();
      });
      expect(editor.trigger).not.toHaveBeenCalled();
      expect(result.current.suppressSuggestionsRef.current).toBe(false);

      act(() => {
        result.current.triggerSuggestions();
        jest.runAllTimers();
      });
      expect(editor.trigger).toHaveBeenCalledTimes(1);
    });

    it('does not take the focus back when the editor no longer has it', () => {
      const { editor, result } = setup({ hasTextFocus: false });

      act(() => {
        result.current.triggerSuggestions();
        jest.runAllTimers();
      });

      expect(editor.trigger).not.toHaveBeenCalled();
    });

    it('does not close the quick fix menu that is open', () => {
      const { editor, result } = setup({ codeActionItems: 2 });

      act(() => {
        result.current.triggerSuggestions();
        jest.runAllTimers();
      });

      expect(editor.trigger).not.toHaveBeenCalled();
    });
  });

  describe('maybeTriggerSuggestions', () => {
    it.each([
      ['a word', 'FROM logs'],
      ['a space', 'FROM '],
      ['a dot', 'FROM logs.'],
      ['an inline cast', 'EVAL x = y::'],
    ])('opens the suggestions after %s was typed', (_, lineContent) => {
      const { editor, result } = setup({ lineContent });

      act(() => {
        result.current.maybeTriggerSuggestions();
        jest.runAllTimers();
      });

      expect(editor.trigger).toHaveBeenCalledWith(undefined, SUGGEST_ACTION, { auto: true });
    });

    it('does not open the suggestions after other characters', () => {
      const { editor, result } = setup({ lineContent: 'WHERE (' });

      act(() => {
        result.current.maybeTriggerSuggestions();
        jest.runAllTimers();
      });

      expect(editor.trigger).not.toHaveBeenCalled();
    });

    it('only looks at the text before the cursor', () => {
      const { editor, editorModel, result } = setup({ lineContent: 'FROM logs' });
      // The cursor sits after "(", with a word after it.
      (editor.getPosition as jest.Mock).mockReturnValue({ lineNumber: 1, column: 8 });
      (editorModel.current!.getLineContent as jest.Mock).mockReturnValue('WHERE (abc');

      act(() => {
        result.current.maybeTriggerSuggestions();
        jest.runAllTimers();
      });

      expect(editor.trigger).not.toHaveBeenCalled();
    });

    it('does nothing while the suggestions are already open', () => {
      const { editor, result } = setup();
      result.current.isSuggestionPopupOpenRef.current = true;

      act(() => {
        result.current.maybeTriggerSuggestions();
        jest.runAllTimers();
      });

      expect(editor.trigger).not.toHaveBeenCalled();
    });

    it('does nothing when the editor has no focus, no cursor or no model', () => {
      const unfocused = setup({ hasTextFocus: false });
      const noCursor = setup();
      (noCursor.editor.getPosition as jest.Mock).mockReturnValue(null);
      const noModel = setup();
      noModel.editorModel.current = undefined;

      act(() => {
        unfocused.result.current.maybeTriggerSuggestions();
        noCursor.result.current.maybeTriggerSuggestions();
        noModel.result.current.maybeTriggerSuggestions();
        jest.runAllTimers();
      });

      expect(unfocused.editor.trigger).not.toHaveBeenCalled();
      expect(noCursor.editor.trigger).not.toHaveBeenCalled();
      expect(noModel.editor.trigger).not.toHaveBeenCalled();
    });
  });
});
