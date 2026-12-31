/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { useCanvasContextMenu } from './use_canvas_context_menu';

const rightClick = (clientX = 10, clientY = 20) => ({
  preventDefault: jest.fn(),
  clientX,
  clientY,
});

const renderMenu = (isLocked = false) => {
  const tidyUp = jest.fn();
  const view = renderHook(
    ({ locked }: { locked: boolean }) => useCanvasContextMenu({ isLocked: locked, tidyUp }),
    { initialProps: { locked: isLocked } }
  );
  return { ...view, tidyUp, setLocked: (locked: boolean) => view.rerender({ locked }) };
};

describe('useCanvasContextMenu', () => {
  describe('while edits are locked', () => {
    it('opens no menu on the pane or a selection and keeps the native menu away', () => {
      const { result, tidyUp } = renderMenu(true);
      const pane = rightClick();
      const selection = rightClick();

      act(() => result.current.onPaneContextMenu(pane));
      act(() => result.current.onSelectionContextMenu(selection, [{}, {}]));
      act(() => result.current.reopenContextMenu({ x: 30, y: 40 }));
      act(() => result.current.onTidyUp());

      expect(pane.preventDefault).toHaveBeenCalled();
      expect(selection.preventDefault).toHaveBeenCalled();
      expect(result.current.contextMenu).toBeNull();
      expect(tidyUp).not.toHaveBeenCalled();
    });

    it('closes a menu that is already open and does not bring it back once edits unlock', () => {
      const { result, tidyUp, setLocked } = renderMenu();
      act(() => result.current.onSelectionContextMenu(rightClick(), [{}, {}]));
      expect(result.current.contextMenu).not.toBeNull();

      setLocked(true);
      expect(result.current.contextMenu).toBeNull();
      act(() => result.current.onTidyUp());
      setLocked(false);

      expect(result.current.contextMenu).toBeNull();
      expect(tidyUp).not.toHaveBeenCalled();
    });
  });
});
