/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useState } from 'react';
import type { CanvasContextMenuTarget, ContextMenuPosition } from './canvas_context_menu';

interface CanvasContextMenuState {
  position: ContextMenuPosition;
  target: CanvasContextMenuTarget;
}

interface MenuEvent {
  preventDefault: () => void;
  clientX: number;
  clientY: number;
}

export const useCanvasContextMenu = ({
  isLocked,
  tidyUp,
}: {
  isLocked: boolean;
  tidyUp: (target: CanvasContextMenuTarget) => void;
}) => {
  const [openMenu, setOpenMenu] = useState<CanvasContextMenuState | null>(null);
  const contextMenu = isLocked ? null : openMenu;

  useEffect(() => {
    if (isLocked) {
      setOpenMenu(null);
    }
  }, [isLocked]);

  const closeContextMenu = useCallback(() => setOpenMenu(null), []);

  const openContextMenu = useCallback(
    (position: ContextMenuPosition, target: CanvasContextMenuTarget) =>
      setOpenMenu(isLocked ? null : { position, target }),
    [isLocked]
  );

  const onNodeContextMenu = useCallback(
    (event: Pick<MenuEvent, 'preventDefault'>) => {
      event.preventDefault();
      closeContextMenu();
    },
    [closeContextMenu]
  );

  const onPaneContextMenu = useCallback(
    (event: MenuEvent) => {
      event.preventDefault();
      openContextMenu({ x: event.clientX, y: event.clientY }, 'pane');
    },
    [openContextMenu]
  );

  // React Flow sends right-clicks on the selection overlay here.
  const onSelectionContextMenu = useCallback(
    (event: MenuEvent, selectedNodes: readonly unknown[]) => {
      event.preventDefault();
      if (selectedNodes.length < 2) {
        closeContextMenu();
        return;
      }
      openContextMenu({ x: event.clientX, y: event.clientY }, 'selection');
    },
    [closeContextMenu, openContextMenu]
  );

  const reopenContextMenu = useCallback(
    (position: ContextMenuPosition) => openContextMenu(position, 'pane'),
    [openContextMenu]
  );

  const onTidyUp = useCallback(() => {
    if (!contextMenu) {
      return;
    }
    closeContextMenu();
    tidyUp(contextMenu.target);
  }, [closeContextMenu, contextMenu, tidyUp]);

  return {
    contextMenu,
    closeContextMenu,
    onNodeContextMenu,
    onPaneContextMenu,
    onSelectionContextMenu,
    reopenContextMenu,
    onTidyUp,
  };
};
