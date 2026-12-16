/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ReactNode } from 'react';
import React, { useCallback, useEffect, useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiToolTip,
  euiOverflowScroll,
  useEuiTheme,
  type EuiThemeComputed,
  type UseEuiTheme,
} from '@elastic/eui';
import { layoutVar, layoutVarName } from '@kbn/ui-chrome-layout';
import type { SecondaryApplicationStart } from '@kbn/core-application-browser';

const SECONDARY_DEFAULT_WIDTH = 480;
const SECONDARY_MIN_WIDTH = 340;
const SECONDARY_MAX_SAVED_WIDTH = 1200;
const PRIMARY_MIN_WIDTH = 360;
const SECONDARY_TOOLBAR_HEIGHT = 36;
const SECONDARY_WIDTH_STORAGE_KEY = 'twoPanel:poc:secondaryWidth';

const readSavedSecondaryWidth = (): number => {
  const raw = window.localStorage.getItem(SECONDARY_WIDTH_STORAGE_KEY);
  const parsed = raw ? Number(raw) : NaN;
  if (!Number.isFinite(parsed)) {
    return SECONDARY_DEFAULT_WIDTH;
  }
  return Math.min(SECONDARY_MAX_SAVED_WIDTH, Math.max(SECONDARY_MIN_WIDTH, Math.round(parsed)));
};

const secondaryPanelBodyStyles = css`
  display: flex;
  flex-direction: column;
  flex: 1 1 0;
  min-height: 0;
  border-radius: inherit;
  overflow: hidden;
`;

const secondaryResizeHandleStyles = (
  euiTheme: EuiThemeComputed,
  isResizing: boolean,
  gap: number
) => css`
  position: absolute;
  inset-block: 0;
  inset-inline-start: -${gap}px;
  width: ${gap}px;
  cursor: col-resize;
  z-index: ${euiTheme.levels.content};
  display: flex;
  align-items: center;
  justify-content: center;

  &::after {
    content: '';
    width: 2px;
    height: ${isResizing ? '100%' : '48px'};
    border-radius: 2px;
    background-color: ${isResizing ? euiTheme.colors.primary : 'transparent'};
    transition: background-color 120ms ease;
  }

  &:hover::after {
    background-color: ${euiTheme.colors.primary};
  }
`;

const secondaryPanelToolbarStyles = (euiTheme: EuiThemeComputed) => css`
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: ${euiTheme.size.xs};
  height: ${SECONDARY_TOOLBAR_HEIGHT}px;
  box-sizing: border-box;
  padding: 0 ${euiTheme.size.xs};
  border-bottom: ${euiTheme.border.thin};
  flex-shrink: 0;
`;

const secondaryPanelContentStyles = (theme: UseEuiTheme) => css`
  display: flex;
  flex-direction: column;
  flex: 1 1 0;
  min-height: 0;
  width: 100%;
  ${euiOverflowScroll(theme, { direction: 'y' })};
  ${layoutVarName('application.content.top')}: calc(
    ${layoutVar('secondary.top')} + ${SECONDARY_TOOLBAR_HEIGHT}px
  );
  ${layoutVarName('application.content.height')}: calc(
    ${layoutVar('secondary.height')} - ${SECONDARY_TOOLBAR_HEIGHT}px
  );
`;

const clampSecondaryWidth = (
  preferredWidth: number,
  viewportWidth: number,
  navigationWidth: number,
  sidebarWidth: number
): number => {
  const available = Math.max(0, viewportWidth - navigationWidth - sidebarWidth);
  const maxWidth = Math.max(SECONDARY_MIN_WIDTH, available - PRIMARY_MIN_WIDTH);
  return Math.min(available, Math.max(SECONDARY_MIN_WIDTH, Math.min(preferredWidth, maxWidth)));
};

export function useSecondaryPanel(
  secondary: SecondaryApplicationStart | undefined,
  navigationWidth: number,
  sidebarWidth: number
) {
  const [isOpen, setIsOpen] = useState(() => secondary?.isOpen() ?? false);
  const [preferredWidth, setPreferredWidth] = useState(readSavedSecondaryWidth);
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  const [isResizing, setIsResizing] = useState(false);

  useEffect(() => {
    if (!secondary) {
      return;
    }
    const sub = secondary.isOpen$.subscribe(setIsOpen);
    return () => sub.unsubscribe();
  }, [secondary]);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const width = clampSecondaryWidth(preferredWidth, viewportWidth, navigationWidth, sidebarWidth);

  const onResizeStart = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = width;
      let latestWidth = startWidth;
      setIsResizing(true);
      document.body.style.userSelect = 'none';
      document.body.style.cursor = 'col-resize';

      const onPointerMove = (moveEvent: PointerEvent) => {
        latestWidth = clampSecondaryWidth(
          Math.round(startWidth + (startX - moveEvent.clientX)),
          window.innerWidth,
          navigationWidth,
          sidebarWidth
        );
        setPreferredWidth(latestWidth);
      };

      const onPointerUp = () => {
        setIsResizing(false);
        document.body.style.userSelect = '';
        document.body.style.cursor = '';
        window.localStorage.setItem(SECONDARY_WIDTH_STORAGE_KEY, String(latestWidth));
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
      };

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
    },
    [width, navigationWidth, sidebarWidth]
  );

  return { isOpen, width, isResizing, onResizeStart };
}

interface SecondaryPanelProps {
  secondary: SecondaryApplicationStart;
  gap: number;
  isResizing: boolean;
  onResizeStart: (event: React.PointerEvent<HTMLDivElement>) => void;
  children: ReactNode;
}

export const SecondaryPanel = ({
  secondary,
  gap,
  isResizing,
  onResizeStart,
  children,
}: SecondaryPanelProps) => {
  const theme = useEuiTheme();
  const { euiTheme } = theme;

  return (
    <>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize secondary panel"
        css={secondaryResizeHandleStyles(euiTheme, isResizing, gap)}
        onPointerDown={onResizeStart}
        data-test-subj="twoPanelResizeHandle"
      />
      <div css={secondaryPanelBodyStyles} data-test-subj="twoPanelSecondarySlot">
        {/* Temporary POC-only bar; ownership of expand/close controls (AB vs AppHeader) is open. */}
        <div css={secondaryPanelToolbarStyles(euiTheme)}>
          <EuiButtonEmpty
            size="xs"
            iconType="fullScreen"
            onClick={() => secondary.promote()}
            data-test-subj="twoPanelPromoteButton"
          >
            Full width
          </EuiButtonEmpty>
          <EuiToolTip content="Close secondary panel" disableScreenReaderOutput>
            <EuiButtonIcon
              size="s"
              iconType="cross"
              aria-label="Close secondary panel"
              onClick={() => secondary.close()}
              data-test-subj="twoPanelCloseButton"
            />
          </EuiToolTip>
        </div>
        <div css={secondaryPanelContentStyles(theme)}>{children}</div>
      </div>
    </>
  );
};
