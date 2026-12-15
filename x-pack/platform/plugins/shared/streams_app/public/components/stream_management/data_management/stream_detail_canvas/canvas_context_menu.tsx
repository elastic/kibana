/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useLayoutEffect, useRef } from 'react';
import { css } from '@emotion/react';
import { EuiContextMenuItem, EuiContextMenuPanel, EuiPanel, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';

export interface ContextMenuPosition {
  x: number;
  y: number;
}

/**
 * What the menu was opened on:
 * - `pane`: empty canvas — tidy the whole graph.
 * - `selection`: two or more selected nodes — tidy just those.
 * - `node`: a single node — ask the AI about it.
 *
 * A single node (or a selection of one) offers no tidy action, so it opens the
 * menu only when the AI actions are given.
 */
export type CanvasContextMenuTarget = 'pane' | 'selection' | 'node';

interface CanvasContextMenuProps {
  position: ContextMenuPosition | null;
  target: CanvasContextMenuTarget;
  /** Snapshots history, re-lays-out the relevant nodes, and closes the menu. */
  onTidyUp: () => void;
  /** Asks the AI to explain the node the menu was opened on. Unset when the chat is not available. */
  onExplainWithAi?: () => void;
  /** Starts an AI edit of the node the menu was opened on. Unset when the Map cannot be edited. */
  onEditWithAi?: () => void;
  /** Reopen the menu at a new cursor position (right-click elsewhere while open). */
  onReopen: (position: ContextMenuPosition) => void;
  onClose: () => void;
}

const CONTEXT_MENU_VIEWPORT_MARGIN = 8;

/**
 * Right-click context menu for canvas nodes. It is fixed-positioned at the
 * cursor (viewport coordinates) and clamped back inside the viewport after
 * render. A full-screen backdrop sits behind it so any outside click or
 * right-click reliably closes the menu — this is more robust than anchoring an
 * `EuiPopover`, whose outside-click detection competes with React Flow's own
 * pointer handling.
 */
export function CanvasContextMenu({
  position,
  target,
  onTidyUp,
  onExplainWithAi,
  onEditWithAi,
  onReopen,
  onClose,
}: CanvasContextMenuProps) {
  const { euiTheme } = useEuiTheme();
  const menuRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (!position) {
      return;
    }
    const element = menuRef.current;
    if (!element) {
      return;
    }
    const rect = element.getBoundingClientRect();
    const maxX = window.innerWidth - rect.width - CONTEXT_MENU_VIEWPORT_MARGIN;
    const maxY = window.innerHeight - rect.height - CONTEXT_MENU_VIEWPORT_MARGIN;
    const clampedX = Math.max(CONTEXT_MENU_VIEWPORT_MARGIN, Math.min(position.x, maxX));
    const clampedY = Math.max(CONTEXT_MENU_VIEWPORT_MARGIN, Math.min(position.y, maxY));
    element.style.left = `${clampedX}px`;
    element.style.top = `${clampedY}px`;
  }, [position]);

  const nodeItems = [
    ...(onExplainWithAi
      ? [
          <EuiContextMenuItem
            key="explainWithAi"
            icon="sparkles"
            data-test-subj="streamsCanvasContextMenuExplainWithAi"
            onClick={onExplainWithAi}
          >
            {i18n.translate('xpack.streams.canvas.contextMenu.explainWithAiLabel', {
              defaultMessage: 'Explain with AI',
            })}
          </EuiContextMenuItem>,
        ]
      : []),
    ...(onEditWithAi
      ? [
          <EuiContextMenuItem
            key="editWithAi"
            icon="pencil"
            data-test-subj="streamsCanvasContextMenuEditWithAi"
            onClick={onEditWithAi}
          >
            {i18n.translate('xpack.streams.canvas.contextMenu.editWithAiLabel', {
              defaultMessage: 'Edit with AI',
            })}
          </EuiContextMenuItem>,
        ]
      : []),
  ];

  if (!position || (target === 'node' && nodeItems.length === 0)) {
    return null;
  }

  const tidyUpLabel =
    target === 'selection'
      ? i18n.translate('xpack.streams.canvas.contextMenu.tidyUpSelectionLabel', {
          defaultMessage: 'Tidy up selection',
        })
      : i18n.translate('xpack.streams.canvas.contextMenu.tidyUpLabel', {
          defaultMessage: 'Tidy up',
        });

  return (
    <>
      <div
        role="presentation"
        onClick={onClose}
        onContextMenu={(event) => {
          // Right-clicking elsewhere while the menu is open should move the menu
          // to the new spot rather than force a second right-click to reopen it.
          event.preventDefault();
          onReopen({ x: event.clientX, y: event.clientY });
        }}
        css={css`
          position: fixed;
          inset: 0;
          z-index: ${euiTheme.levels.menu};
        `}
      />
      <div
        ref={menuRef}
        css={css`
          position: fixed;
          top: ${position.y}px;
          left: ${position.x}px;
          z-index: ${Number(euiTheme.levels.menu) + 1};
        `}
      >
        <EuiPanel paddingSize="none" hasShadow data-test-subj="streamsCanvasContextMenu">
          <EuiContextMenuPanel
            items={
              target === 'node'
                ? nodeItems
                : [
                    <EuiContextMenuItem
                      key="tidyUp"
                      icon="grid"
                      data-test-subj="streamsCanvasContextMenuTidyUp"
                      onClick={onTidyUp}
                    >
                      {tidyUpLabel}
                    </EuiContextMenuItem>,
                  ]
            }
          />
        </EuiPanel>
      </div>
    </>
  );
}
