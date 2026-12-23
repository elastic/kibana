/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import type { MutableRefObject } from 'react';
import type { monaco } from '@kbn/code-editor';
import { useCanvasUndo } from './use_canvas_undo';

type Editor = monaco.editor.IStandaloneCodeEditor;

const makeEditor = (modelText: string | null, textAfterUndo = modelText) => {
  let text = modelText;
  const trigger = jest.fn(() => {
    text = textAfterUndo;
  });
  const editor = {
    getModel: () => (text === null ? null : { getValue: () => text }),
    trigger,
  } as unknown as Editor;
  return { editor, trigger };
};

const press = (init: KeyboardEventInit, target: EventTarget = window) => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
};

const renderUndo = (editor: Editor | null, store: string, withRef = true, enabled = true) => {
  const editorRef: MutableRefObject<Editor | null> = { current: editor };
  const yamlStringRef: MutableRefObject<string> = { current: store };
  return renderHook(
    ({ isEnabled }) => useCanvasUndo(withRef ? editorRef : undefined, yamlStringRef, isEnabled),
    { initialProps: { isEnabled: enabled } }
  );
};

describe('useCanvasUndo', () => {
  it('delegates ⌘Z to the editor when it holds the same text as the store', () => {
    const { editor, trigger } = makeEditor('name: a\n');
    renderUndo(editor, 'name: a\n');

    const event = press({ key: 'z', metaKey: true });

    expect(event.defaultPrevented).toBe(true);
    expect(trigger).toHaveBeenCalledWith('graph-gesture', 'undo', null);
  });

  it('leaves ⇧⌘Z (redo) alone instead of undoing', () => {
    const { editor, trigger } = makeEditor('name: a\n');
    renderUndo(editor, 'name: a\n');

    // Browsers report the shifted key as 'Z'.
    const event = press({ key: 'Z', metaKey: true, shiftKey: true });

    expect(event.defaultPrevented).toBe(false);
    expect(trigger).not.toHaveBeenCalled();
  });

  it('also reacts to Ctrl+Z', () => {
    const { editor, trigger } = makeEditor('name: a\n');
    renderUndo(editor, 'name: a\n');

    press({ key: 'z', ctrlKey: true });

    expect(trigger).toHaveBeenCalledTimes(1);
  });

  it('swallows the key press without undoing while the editor trails the store', () => {
    const { editor, trigger } = makeEditor('name: old\n');
    renderUndo(editor, 'name: newer\n');

    const event = press({ key: 'z', metaKey: true });

    expect(event.defaultPrevented).toBe(true);
    expect(trigger).not.toHaveBeenCalled();
  });

  it('treats text that differs only by line endings as the same', () => {
    const { editor, trigger } = makeEditor('a: 1\r\nb: 2\r\n');
    renderUndo(editor, 'a: 1\nb: 2\n');

    press({ key: 'z', metaKey: true });

    expect(trigger).toHaveBeenCalledTimes(1);
  });

  it('reads the store text at the time of the key press', () => {
    const { editor, trigger } = makeEditor('name: a\n');
    const editorRef: MutableRefObject<Editor | null> = { current: editor };
    const yamlStringRef: MutableRefObject<string> = { current: 'name: a\n' };
    renderHook(() => useCanvasUndo(editorRef, yamlStringRef, true));

    yamlStringRef.current = 'name: b\n';
    press({ key: 'z', metaKey: true });
    expect(trigger).not.toHaveBeenCalled();

    yamlStringRef.current = 'name: a\n';
    press({ key: 'z', metaKey: true });
    expect(trigger).toHaveBeenCalledTimes(1);
  });

  it('still delegates when the editor has no model yet', () => {
    const { editor, trigger } = makeEditor(null);
    renderUndo(editor, 'name: a\n');

    press({ key: 'z', metaKey: true });

    expect(trigger).toHaveBeenCalledTimes(1);
  });

  it('leaves ⌘Z to Monaco when focus is already inside the editor', () => {
    const { editor, trigger } = makeEditor('name: a\n');
    renderUndo(editor, 'name: a\n');
    const inside = document.createElement('div');
    inside.className = 'monaco-editor';
    const textarea = document.createElement('textarea');
    inside.appendChild(textarea);
    document.body.appendChild(inside);

    const event = press({ key: 'z', metaKey: true }, textarea);

    expect(event.defaultPrevented).toBe(false);
    expect(trigger).not.toHaveBeenCalled();
    inside.remove();
  });

  it.each([
    ['another key', { key: 'x', metaKey: true }],
    ['no modifier', { key: 'z' }],
  ])('ignores %s', (_label, init) => {
    const { editor, trigger } = makeEditor('name: a\n');
    renderUndo(editor, 'name: a\n');

    const event = press(init);

    expect(event.defaultPrevented).toBe(false);
    expect(trigger).not.toHaveBeenCalled();
  });

  it('does nothing without an editor ref, and stops listening on unmount', () => {
    const { editor, trigger } = makeEditor('name: a\n');
    renderUndo(editor, 'name: a\n', false);
    expect(press({ key: 'z', metaKey: true }).defaultPrevented).toBe(false);

    const { unmount } = renderUndo(editor, 'name: a\n');
    unmount();
    expect(press({ key: 'z', metaKey: true }).defaultPrevented).toBe(false);
    expect(trigger).not.toHaveBeenCalled();
  });

  it('leaves ⌘Z alone while disabled, and takes over again once enabled', () => {
    const { editor, trigger } = makeEditor('name: a\n');
    const { rerender } = renderUndo(editor, 'name: a\n', true, false);

    const ignored = press({ key: 'z', metaKey: true });
    expect(ignored.defaultPrevented).toBe(false);
    expect(trigger).not.toHaveBeenCalled();

    rerender({ isEnabled: true });
    const handled = press({ key: 'z', metaKey: true });
    expect(handled.defaultPrevented).toBe(true);
    expect(trigger).toHaveBeenCalledTimes(1);

    rerender({ isEnabled: false });
    expect(press({ key: 'z', metaKey: true }).defaultPrevented).toBe(false);
    expect(trigger).toHaveBeenCalledTimes(1);
  });

  it('swallows the key press when the editor ref is still empty, as before', () => {
    renderUndo(null, 'name: a\n');
    expect(press({ key: 'z', metaKey: true }).defaultPrevented).toBe(true);
  });

  describe('when focus is in a form control outside the editor', () => {
    const attach = (element: HTMLElement) => {
      document.body.appendChild(element);
      return element;
    };

    it.each([
      ['an input', () => document.createElement('input')],
      ['a textarea', () => document.createElement('textarea')],
      ['a select', () => document.createElement('select')],
      [
        'a contenteditable element',
        () => {
          const element = document.createElement('div');
          element.setAttribute('contenteditable', 'true');
          return element;
        },
      ],
    ])(
      'leaves ⌘Z to the browser in %s, so it undoes that control and not the workflow',
      (_l, make) => {
        const { editor, trigger } = makeEditor('name: a\n');
        renderUndo(editor, 'name: a\n');
        const control = attach(make());

        const event = press({ key: 'z', metaKey: true }, control);

        expect(event.defaultPrevented).toBe(false);
        expect(trigger).not.toHaveBeenCalled();
        control.remove();
      }
    );

    it('leaves ⌘Z to the browser inside a control nested in a form control wrapper', () => {
      const { editor, trigger } = makeEditor('name: a\n');
      renderUndo(editor, 'name: a\n');
      const wrapper = attach(document.createElement('div'));
      wrapper.setAttribute('contenteditable', 'true');
      const inner = document.createElement('span');
      wrapper.appendChild(inner);

      const event = press({ key: 'z', metaKey: true }, inner);

      expect(event.defaultPrevented).toBe(false);
      expect(trigger).not.toHaveBeenCalled();
      wrapper.remove();
    });

    it('still undoes the workflow when focus is on a plain element such as a button', () => {
      const { editor, trigger } = makeEditor('name: a\n');
      renderUndo(editor, 'name: a\n');
      const button = attach(document.createElement('button'));

      const event = press({ key: 'z', metaKey: true }, button);

      expect(event.defaultPrevented).toBe(true);
      expect(trigger).toHaveBeenCalledWith('graph-gesture', 'undo', null);
      button.remove();
    });
  });

  describe('onUndo', () => {
    const renderWithOnUndo = (editor: Editor | null, store: string, onUndo: () => void) => {
      const editorRef: MutableRefObject<Editor | null> = { current: editor };
      const yamlStringRef: MutableRefObject<string> = { current: store };
      return renderHook(() => useCanvasUndo(editorRef, yamlStringRef, true, onUndo));
    };

    it('is called once the editor undid something, while the store still holds the YAML before it', () => {
      const { editor } = makeEditor('name: a\n', 'name: before\n');
      const yamlStringRef: MutableRefObject<string> = { current: 'name: a\n' };
      const seenByOnUndo: string[] = [];
      const onUndo = jest.fn(() => seenByOnUndo.push(yamlStringRef.current));
      renderHook(() => useCanvasUndo({ current: editor }, yamlStringRef, true, onUndo));

      press({ key: 'z', metaKey: true });

      expect(onUndo).toHaveBeenCalledTimes(1);
      expect(seenByOnUndo).toEqual(['name: a\n']);
    });

    it('is not called when the undo changed nothing, since there was nothing to undo', () => {
      const { editor, trigger } = makeEditor('name: a\n');
      const onUndo = jest.fn();
      renderWithOnUndo(editor, 'name: a\n', onUndo);

      press({ key: 'z', metaKey: true });

      expect(trigger).toHaveBeenCalledTimes(1);
      expect(onUndo).not.toHaveBeenCalled();
    });

    it('is not called while the editor trails the store, since nothing is undone', () => {
      const { editor } = makeEditor('name: old\n');
      const onUndo = jest.fn();
      renderWithOnUndo(editor, 'name: newer\n', onUndo);

      press({ key: 'z', metaKey: true });

      expect(onUndo).not.toHaveBeenCalled();
    });

    it('is not called for redo, or when the focus has its own undo', () => {
      const { editor } = makeEditor('name: a\n');
      const onUndo = jest.fn();
      renderWithOnUndo(editor, 'name: a\n', onUndo);
      const input = document.createElement('input');
      document.body.appendChild(input);

      press({ key: 'Z', metaKey: true, shiftKey: true });
      press({ key: 'z', metaKey: true }, input);

      expect(onUndo).not.toHaveBeenCalled();
      input.remove();
    });
  });
});
