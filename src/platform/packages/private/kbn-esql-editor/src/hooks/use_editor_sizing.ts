/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useCallback, useMemo, useState, type ComponentProps, type MutableRefObject } from 'react';
import { monaco } from '@kbn/code-editor';
import {
  EDITOR_INITIAL_HEIGHT,
  EDITOR_INITIAL_HEIGHT_INLINE_EDITING,
  EDITOR_MAX_HEIGHT,
  RESIZABLE_CONTAINER_INITIAL_HEIGHT,
} from '../esql_editor.styles';
import { onKeyDownResizeHandler, onMouseDownResizeHandler } from '../resize_handlers';
import type { ResizableButton } from '../resizable_button';
import { useRestorableState } from '../restorable_state';

const BREAKPOINT_WIDTH = 540;

interface UseEditorSizingParams {
  editorRef: MutableRefObject<monaco.editor.IStandaloneCodeEditor | undefined>;
  editorIsInline: boolean | undefined;
  hasOutline: boolean | undefined;
}

/** The height of the editor and of the panel below it, the measured width, and how they resize. */
export const useEditorSizing = ({
  editorRef,
  editorIsInline,
  hasOutline,
}: UseEditorSizingParams) => {
  const [editorHeight, setEditorHeight] = useRestorableState(
    'editorHeight',
    editorIsInline ? EDITOR_INITIAL_HEIGHT_INLINE_EDITING : EDITOR_INITIAL_HEIGHT
  );
  // the resizable container is the container that holds the history component or the inline docs
  // they are never open simultaneously
  const [resizableContainerHeight, setResizableContainerHeight] = useRestorableState(
    'resizableContainerHeight',
    RESIZABLE_CONTAINER_INITIAL_HEIGHT
  );
  const [measuredEditorWidth, setMeasuredEditorWidth] = useState(0);

  const isNarrow = measuredEditorWidth < BREAKPOINT_WIDTH;
  const isSpaceReduced = Boolean(editorIsInline) && isNarrow;
  const collapseMenuActions = measuredEditorWidth > 0 && isNarrow;

  // Grows the editor to show all its lines, up to the maximum height. It never shrinks it.
  const expandToFitContent = useCallback(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const lineHeight = editor.getOption(monaco.editor.EditorOption.lineHeight);
    const lineCount = editor.getModel()?.getLineCount() || 1;
    const contentHeight = editor.getTopForLineNumber(lineCount + 1) + lineHeight * 1.25; // Extra line at the bottom, plus a bit more to compensate for hidden vertical
    setEditorHeight((currentHeight) => {
      if (contentHeight > currentHeight) {
        return Math.min(contentHeight, EDITOR_MAX_HEIGHT);
      }
      return currentHeight;
    });
  }, [editorRef, setEditorHeight]);

  // Props of the handle that resizes the editor alone.
  const editorResizeHandleProps = useMemo<ComponentProps<typeof ResizableButton>>(
    () => ({
      onMouseDownResizeHandler: (mouseDownEvent) =>
        onMouseDownResizeHandler(mouseDownEvent, editorHeight, setEditorHeight),
      onKeyDownResizeHandler: (keyDownEvent) =>
        onKeyDownResizeHandler(keyDownEvent, editorHeight, setEditorHeight),
      hasOutline: Boolean(hasOutline),
    }),
    [editorHeight, setEditorHeight, hasOutline]
  );

  // Props of the handle between the editor and the panel below it, which resizes both.
  const containerResizeHandleProps = useMemo<ComponentProps<typeof ResizableButton>>(
    () => ({
      onMouseDownResizeHandler: (mouseDownEvent) =>
        onMouseDownResizeHandler(
          mouseDownEvent,
          editorHeight,
          setEditorHeight,
          resizableContainerHeight,
          setResizableContainerHeight
        ),
      onKeyDownResizeHandler: (keyDownEvent) =>
        onKeyDownResizeHandler(
          keyDownEvent,
          editorHeight,
          setEditorHeight,
          resizableContainerHeight,
          setResizableContainerHeight
        ),
      hasOutline: Boolean(hasOutline),
    }),
    [
      editorHeight,
      setEditorHeight,
      resizableContainerHeight,
      setResizableContainerHeight,
      hasOutline,
    ]
  );

  return {
    editorHeight,
    resizableContainerHeight,
    measuredEditorWidth,
    setMeasuredEditorWidth,
    isSpaceReduced,
    collapseMenuActions,
    expandToFitContent,
    editorResizeHandleProps,
    containerResizeHandleProps,
  };
};
