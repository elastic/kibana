/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useRef } from 'react';
import type { MutableRefObject } from 'react';
import type { monaco } from '@kbn/code-editor';
import { sanitizeText } from '../../../shared/lib/sanitize_text';

/**
 * Where ⌘Z already means "undo here": inside any Monaco editor, or in a form control, whose own
 * undo the browser runs. Anywhere else the key press is a canvas gesture.
 */
const OWN_UNDO_TARGETS =
  '.monaco-editor, input, textarea, select, [contenteditable=""], [contenteditable="true"]';

/**
 * ⌘Z / Ctrl+Z on the canvas delegates to the undo stack of the main Monaco editor (ADR-0005).
 *
 * Who owns undo, in one place:
 *  - Focus in a Monaco editor or a form control: that control's own undo (see `OWN_UNDO_TARGETS`).
 *  - Anywhere else, the canvas: the main editor's undo stack, which is the only history the
 *    workflow has. The visual editor keeps none of its own.
 *  - While the graph is showing, that editor trails the store by the sync debounce
 *    (`useInactiveDebouncedValue`), kept so that typing does not add an undo entry per keystroke.
 *    An undo then would roll back to older text and write it to the store, dropping the last edit,
 *    so the key press is swallowed until the editor has caught up; pressing again a moment later
 *    works.
 *  - An undo changes the YAML under an open step panel; the shell notices
 *    (`resolveExternalStepFragment`) and gives the panel the step as it now is (`syncedFragment`).
 *
 * `enabled` only controls the key listener: the canvas stays mounted (read-only) when the user
 * cannot author or is looking at the YAML view, and there ⌘Z must keep its default behaviour.
 */
export const useCanvasUndo = (
  editorRef: MutableRefObject<monaco.editor.IStandaloneCodeEditor | null> | undefined,
  yamlStringRef: MutableRefObject<string>,
  enabled: boolean,
  onUndo?: () => void
): void => {
  const onUndoRef = useRef(onUndo);
  onUndoRef.current = onUndo;
  useEffect(() => {
    if (!enabled || !editorRef) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      // Shift turns ⌘Z into redo, which the workflow has no canvas gesture for.
      if (event.shiftKey) return;
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z') return;
      // Focus in an editor or a form control: that control's own undo applies, not the workflow's.
      const { target } = event;
      if (target instanceof HTMLElement && target.closest(OWN_UNDO_TARGETS)) {
        return;
      }
      event.preventDefault();
      const editor = editorRef.current;
      const model = editor?.getModel();
      if (model && sanitizeText(model.getValue()) !== sanitizeText(yamlStringRef.current)) {
        return;
      }
      const textBefore = model?.getValue();
      editor?.trigger('graph-gesture', 'undo', null);
      // Only an undo that changed the text undid something. The store trails the editor by a
      // debounce, so `onUndo` still sees the YAML as it was before the undo.
      if (model && model.getValue() !== textBefore) {
        onUndoRef.current?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled, editorRef, yamlStringRef]);
};
