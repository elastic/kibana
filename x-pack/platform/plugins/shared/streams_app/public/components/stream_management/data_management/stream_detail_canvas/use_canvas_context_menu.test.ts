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
  it('opens on the pane and tidies the whole graph once', () => {
    const { result, tidyUp } = renderMenu();
    const event = rightClick();

    act(() => result.current.onPaneContextMenu(event));
    expect(event.preventDefault).toHaveBeenCalled();
    expect(result.current.contextMenu).toEqual({ position: { x: 10, y: 20 }, target: 'pane' });

    act(() => result.current.onTidyUp());
    expect(tidyUp).toHaveBeenCalledTimes(1);
    expect(tidyUp).toHaveBeenCalledWith('pane');
    expect(result.current.contextMenu).toBeNull();
  });

  it('opens on a selection of two or more and tidies only that', () => {
    const { result, tidyUp } = renderMenu();

    act(() => result.current.onSelectionContextMenu(rightClick(), [{}, {}]));
    expect(result.current.contextMenu?.target).toBe('selection');
    act(() => result.current.onTidyUp());

    expect(tidyUp).toHaveBeenCalledWith('selection');
  });

  it('offers no menu on a single node or a selection of one', () => {
    const { result } = renderMenu();

    act(() => result.current.onSelectionContextMenu(rightClick(), [{}]));
    expect(result.current.contextMenu).toBeNull();
    act(() => result.current.onPaneContextMenu(rightClick()));
    const event = rightClick();
    act(() => result.current.onNodeContextMenu(event));

    expect(event.preventDefault).toHaveBeenCalled();
    expect(result.current.contextMenu).toBeNull();
  });

  it('moves an open menu on a right-click elsewhere', () => {
    const { result } = renderMenu();
    act(() => result.current.onPaneContextMenu(rightClick()));

    act(() => result.current.reopenContextMenu({ x: 30, y: 40 }));

    expect(result.current.contextMenu).toEqual({ position: { x: 30, y: 40 }, target: 'pane' });
  });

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

    it('opens a new menu once edits unlock', () => {
      const { result, setLocked } = renderMenu(true);
      setLocked(false);

      act(() => result.current.onPaneContextMenu(rightClick()));

      expect(result.current.contextMenu?.target).toBe('pane');
    });
  });
});
