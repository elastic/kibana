/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type React from 'react';
import { renderHook, act } from '@testing-library/react';
import type { monaco } from '@kbn/code-editor';
import * as resizeHandlers from '../resize_handlers';
import {
  EDITOR_INITIAL_HEIGHT,
  EDITOR_INITIAL_HEIGHT_INLINE_EDITING,
  EDITOR_MAX_HEIGHT,
  RESIZABLE_CONTAINER_INITIAL_HEIGHT,
} from '../esql_editor.styles';
import { useEditorSizing } from './use_editor_sizing';

const KEYCODE_ARROW_DOWN = 40;
const arrowDown = { keyCode: KEYCODE_ARROW_DOWN } as React.KeyboardEvent;

const createEditorRef = ({
  lineHeight = 20,
  lineCount = 10,
  topOfNextLine = 200,
}: { lineHeight?: number; lineCount?: number; topOfNextLine?: number } = {}) =>
  ({
    current: {
      getOption: jest.fn(() => lineHeight),
      getModel: jest.fn(() => ({ getLineCount: () => lineCount })),
      getTopForLineNumber: jest.fn(() => topOfNextLine),
    },
  }) as unknown as React.MutableRefObject<monaco.editor.IStandaloneCodeEditor | undefined>;

const renderSizing = (
  params: Partial<Parameters<typeof useEditorSizing>[0]> = {},
  editorRef = createEditorRef()
) =>
  renderHook(() =>
    useEditorSizing({ editorRef, editorIsInline: false, hasOutline: false, ...params })
  );

describe('useEditorSizing', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('initial sizes', () => {
    it('starts with the default editor height', () => {
      const { result } = renderSizing();

      expect(result.current.editorHeight).toBe(EDITOR_INITIAL_HEIGHT);
      expect(result.current.resizableContainerHeight).toBe(RESIZABLE_CONTAINER_INITIAL_HEIGHT);
    });

    it('starts taller when the editor is inline', () => {
      const { result } = renderSizing({ editorIsInline: true });

      expect(result.current.editorHeight).toBe(EDITOR_INITIAL_HEIGHT_INLINE_EDITING);
    });
  });

  describe('the measured width', () => {
    it('collapses no menu actions before the width is measured', () => {
      const { result } = renderSizing({ editorIsInline: true });

      expect(result.current.measuredEditorWidth).toBe(0);
      expect(result.current.collapseMenuActions).toBe(false);
    });

    it('treats an inline editor as short of space until the width is measured', () => {
      expect(renderSizing({ editorIsInline: true }).result.current.isSpaceReduced).toBe(true);
      expect(renderSizing({ editorIsInline: false }).result.current.isSpaceReduced).toBe(false);
    });

    it.each([
      { width: 300, inline: true, collapse: true, reduced: true },
      { width: 300, inline: false, collapse: true, reduced: false },
      { width: 539, inline: true, collapse: true, reduced: true },
      { width: 540, inline: true, collapse: false, reduced: false },
      { width: 900, inline: true, collapse: false, reduced: false },
    ])(
      'with a width of $width and inline=$inline: collapse=$collapse, reduced=$reduced',
      ({ width, inline, collapse, reduced }) => {
        const { result } = renderSizing({ editorIsInline: inline });

        act(() => result.current.setMeasuredEditorWidth(width));

        expect(result.current.measuredEditorWidth).toBe(width);
        expect(result.current.collapseMenuActions).toBe(collapse);
        expect(result.current.isSpaceReduced).toBe(reduced);
      }
    );
  });

  describe('expandToFitContent', () => {
    it('grows the editor to show every line plus some room', () => {
      // 10 lines end at 200px, plus 1.25 line heights of room
      const { result } = renderSizing({}, createEditorRef({ topOfNextLine: 200, lineHeight: 20 }));

      act(() => result.current.expandToFitContent());

      expect(result.current.editorHeight).toBe(225);
    });

    it('never grows past the maximum height', () => {
      const { result } = renderSizing({}, createEditorRef({ topOfNextLine: 5000 }));

      act(() => result.current.expandToFitContent());

      expect(result.current.editorHeight).toBe(EDITOR_MAX_HEIGHT);
    });

    it('never shrinks the editor', () => {
      const { result } = renderSizing(
        { editorIsInline: true },
        createEditorRef({ topOfNextLine: 20, lineHeight: 20 })
      );

      act(() => result.current.expandToFitContent());

      expect(result.current.editorHeight).toBe(EDITOR_INITIAL_HEIGHT_INLINE_EDITING);
    });

    it('does nothing without an editor', () => {
      const { result } = renderSizing({}, { current: undefined });

      act(() => result.current.expandToFitContent());

      expect(result.current.editorHeight).toBe(EDITOR_INITIAL_HEIGHT);
    });
  });

  describe('the resize handles', () => {
    it('resizes the editor from the keyboard, step by step', () => {
      const { result } = renderSizing();

      act(() => result.current.editorResizeHandleProps.onKeyDownResizeHandler(arrowDown));
      expect(result.current.editorHeight).toBe(EDITOR_INITIAL_HEIGHT + 10);

      // The handle works from the new height, not from the one it was created with.
      act(() => result.current.editorResizeHandleProps.onKeyDownResizeHandler(arrowDown));
      expect(result.current.editorHeight).toBe(EDITOR_INITIAL_HEIGHT + 20);
    });

    it('resizes only the editor from the editor handle', () => {
      const keyDown = jest.spyOn(resizeHandlers, 'onKeyDownResizeHandler');
      const { result } = renderSizing();

      act(() => result.current.editorResizeHandleProps.onKeyDownResizeHandler(arrowDown));

      expect(keyDown).toHaveBeenCalledWith(arrowDown, EDITOR_INITIAL_HEIGHT, expect.any(Function));
    });

    it('resizes the editor and the panel below it from the container handle', () => {
      const keyDown = jest.spyOn(resizeHandlers, 'onKeyDownResizeHandler');
      const mouseDown = jest.spyOn(resizeHandlers, 'onMouseDownResizeHandler');
      const { result } = renderSizing();
      const mouseDownEvent = { pageY: 100 } as React.MouseEvent<HTMLButtonElement, MouseEvent>;

      act(() => result.current.containerResizeHandleProps.onKeyDownResizeHandler(arrowDown));
      act(() => result.current.containerResizeHandleProps.onMouseDownResizeHandler(mouseDownEvent));

      expect(keyDown).toHaveBeenCalledWith(
        arrowDown,
        EDITOR_INITIAL_HEIGHT,
        expect.any(Function),
        RESIZABLE_CONTAINER_INITIAL_HEIGHT,
        expect.any(Function)
      );
      expect(mouseDown).toHaveBeenCalledWith(
        mouseDownEvent,
        EDITOR_INITIAL_HEIGHT + 10,
        expect.any(Function),
        RESIZABLE_CONTAINER_INITIAL_HEIGHT,
        expect.any(Function)
      );
    });

    it('passes the outline on to both handles', () => {
      const { result } = renderSizing({ hasOutline: true });

      expect(result.current.editorResizeHandleProps.hasOutline).toBe(true);
      expect(result.current.containerResizeHandleProps.hasOutline).toBe(true);
    });

    it('keeps the same props until something they depend on changes', () => {
      const { result, rerender } = renderSizing();
      const { editorResizeHandleProps, containerResizeHandleProps } = result.current;

      rerender();
      expect(result.current.editorResizeHandleProps).toBe(editorResizeHandleProps);
      expect(result.current.containerResizeHandleProps).toBe(containerResizeHandleProps);

      act(() => result.current.editorResizeHandleProps.onKeyDownResizeHandler(arrowDown));
      expect(result.current.editorResizeHandleProps).not.toBe(editorResizeHandleProps);
    });
  });
});
