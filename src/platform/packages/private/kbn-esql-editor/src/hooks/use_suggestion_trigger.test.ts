/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { renderHook, act } from '@testing-library/react';
import { monaco } from '@kbn/code-editor';
import { useSuggestionTrigger } from './use_suggestion_trigger';

const SUGGEST_ACTION = 'editor.action.triggerSuggest';

const setup = ({
  lineContent = 'FROM logs',
  hasTextFocus = true,
  codeActionItems = 0,
  isDatePickerOpen = false,
}: {
  lineContent?: string;
  hasTextFocus?: boolean;
  codeActionItems?: number;
  isDatePickerOpen?: boolean;
} = {}) => {
  const handlers: {
    focus?: () => void;
    keyDown?: (event: { keyCode: number; shiftKey: boolean }) => void;
    suggestWidgetShown?: () => void;
    suggestWidgetHidden?: () => void;
  } = {};
  const mockDisposables = {
    focus: { dispose: jest.fn() },
    keyDown: { dispose: jest.fn() },
    widgetShown: { dispose: jest.fn() },
    widgetHidden: { dispose: jest.fn() },
  };
  const editor = {
    hasTextFocus: jest.fn(() => hasTextFocus),
    trigger: jest.fn(),
    getPosition: jest.fn(() => ({ lineNumber: 1, column: lineContent.length + 1 })),
    getDomNode: jest.fn(() => ({
      querySelector: () =>
        codeActionItems > 0 ? { children: new Array(codeActionItems).fill({}) } : null,
    })),
    onDidFocusEditorText: jest.fn((callback: () => void) => {
      handlers.focus = callback;
      return mockDisposables.focus;
    }),
    onKeyDown: jest.fn((callback: typeof handlers.keyDown) => {
      handlers.keyDown = callback;
      return mockDisposables.keyDown;
    }),
    getContribution: jest.fn(() => ({
      widget: {
        value: {
          onDidShow: (callback: () => void) => {
            handlers.suggestWidgetShown = callback;
            return mockDisposables.widgetShown;
          },
          onDidHide: (callback: () => void) => {
            handlers.suggestWidgetHidden = callback;
            return mockDisposables.widgetHidden;
          },
        },
      },
    })),
  };
  const model = { getLineContent: jest.fn(() => lineContent) };
  const editorRef = { current: editor } as unknown as React.MutableRefObject<
    monaco.editor.IStandaloneCodeEditor | undefined
  >;
  const editorModel = { current: model } as unknown as React.MutableRefObject<
    monaco.editor.ITextModel | undefined
  >;
  const datePickerOpenStatusRef = { current: isDatePickerOpen };
  const { result } = renderHook(() =>
    useSuggestionTrigger({ editorRef, editorModel, datePickerOpenStatusRef })
  );
  return {
    editor,
    editorRef,
    editorModel,
    result,
    handlers,
    mockDisposables,
    datePickerOpenStatusRef,
  };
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
      ['a backtick', 'FROM `'],
    ])('opens the suggestions after %s was typed', (_, lineContent) => {
      const { editor, result } = setup({ lineContent });

      act(() => {
        result.current.maybeTriggerSuggestions();
        jest.runAllTimers();
      });

      expect(editor.trigger).toHaveBeenCalledWith(undefined, SUGGEST_ACTION, { auto: true });
    });

    it.each([
      ['an opening parenthesis', 'WHERE ('],
      ['a comma', 'field1,'],
      ['nothing', ''],
    ])('does not open the suggestions after %s', (_, lineContent) => {
      const { editor, result } = setup({ lineContent });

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

  describe('setupSuggestionListeners', () => {
    const attach = (options?: Parameters<typeof setup>[0]) => {
      const context = setup(options);
      const listenerDisposables = context.result.current.setupSuggestionListeners(
        context.editor as unknown as monaco.editor.IStandaloneCodeEditor
      );
      return { ...context, listenerDisposables };
    };
    const focusEditor = (context: ReturnType<typeof attach>) =>
      act(() => {
        context.handlers.focus!();
        jest.runAllTimers();
      });
    const tab = { keyCode: monaco.KeyCode.Tab, shiftKey: false };

    it('does not open the suggestions when the editor gets its first focus', () => {
      const context = attach();

      focusEditor(context);

      expect(context.editor.trigger).not.toHaveBeenCalled();
    });

    it('opens the suggestions on every focus after the first', () => {
      const context = attach();

      focusEditor(context);
      focusEditor(context);

      expect(context.editor.trigger).toHaveBeenCalledTimes(1);
      expect(context.editor.trigger).toHaveBeenCalledWith(undefined, SUGGEST_ACTION, {
        auto: true,
      });
    });

    it('does not open the suggestions over the time picker, which still counts as a focus', () => {
      const context = attach({ isDatePickerOpen: true });

      focusEditor(context);
      focusEditor(context);
      expect(context.editor.trigger).not.toHaveBeenCalled();

      context.datePickerOpenStatusRef.current = false;
      focusEditor(context);
      expect(context.editor.trigger).toHaveBeenCalledTimes(1);
    });

    it('skips the next automatic trigger when Tab is pressed with no suggestions open', () => {
      const context = attach();

      act(() => context.handlers.keyDown!(tab));

      expect(context.result.current.suppressSuggestionsRef.current).toBe(true);
    });

    it.each([
      ['Shift+Tab', { keyCode: monaco.KeyCode.Tab, shiftKey: true }],
      ['another key', { keyCode: monaco.KeyCode.Enter, shiftKey: false }],
    ])('does not skip a trigger for %s', (_, event) => {
      const context = attach();

      act(() => context.handlers.keyDown!(event));

      expect(context.result.current.suppressSuggestionsRef.current).toBe(false);
    });

    it('does not skip a trigger for Tab while the suggestions are open', () => {
      const context = attach();

      act(() => context.handlers.suggestWidgetShown!());
      act(() => context.handlers.keyDown!(tab));

      expect(context.result.current.suppressSuggestionsRef.current).toBe(false);
    });

    it('follows the suggest widget being shown and hidden', () => {
      const context = attach();
      const { isSuggestionPopupOpenRef } = context.result.current;

      act(() => context.handlers.suggestWidgetShown!());
      expect(isSuggestionPopupOpenRef.current).toBe(true);

      act(() => context.handlers.suggestWidgetHidden!());
      expect(isSuggestionPopupOpenRef.current).toBe(false);
    });

    it('returns a disposable that removes every listener it registered', () => {
      const context = attach();

      expect(context.listenerDisposables).toHaveLength(3);
      context.listenerDisposables.forEach((disposable) => disposable.dispose());

      const { focus, keyDown, widgetShown, widgetHidden } = context.mockDisposables;
      for (const registration of [focus, keyDown, widgetShown, widgetHidden]) {
        expect(registration.dispose).toHaveBeenCalledTimes(1);
      }
    });
  });
});
