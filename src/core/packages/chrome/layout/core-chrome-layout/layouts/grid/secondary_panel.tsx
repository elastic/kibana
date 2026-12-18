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
  EuiButtonIcon,
  EuiHorizontalRule,
  EuiIcon,
  EuiPopover,
  EuiToolTip,
  euiOverflowScroll,
  useEuiTheme,
  useGeneratedHtmlId,
  type EuiThemeComputed,
  type UseEuiTheme,
} from '@elastic/eui';
import { layoutVar, layoutVarName } from '@kbn/ui-chrome-layout';
import type { SecondaryApplicationStart } from '@kbn/core-application-browser';

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform);
const VIEW_MODE_SHORTCUT = IS_MAC ? '⇧⌘;' : 'Ctrl+Shift+;';
const isSemicolon = (event: KeyboardEvent) =>
  event.code === 'Semicolon' || event.key === ';' || event.key === ':';

const ViewModeIcon = ({ mode }: { mode: 'sideBySide' | 'full' }) => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <rect
      x="1.75"
      y="2.75"
      width="12.5"
      height="10.5"
      rx="1.75"
      stroke="currentColor"
      strokeWidth="1.25"
    />
    {mode === 'sideBySide' ? (
      <line x1="8" y1="3" x2="8" y2="13" stroke="currentColor" strokeWidth="1.25" />
    ) : (
      <line x1="2" y1="6.25" x2="14" y2="6.25" stroke="currentColor" strokeWidth="1.25" />
    )}
  </svg>
);

const SECONDARY_DEFAULT_WIDTH = 480;
const SECONDARY_MIN_WIDTH = 340;
const SECONDARY_MAX_SAVED_WIDTH = 1200;
const PRIMARY_MIN_WIDTH = 360;
export const SECONDARY_TOOLBAR_HEIGHT = 36;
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
  background-color: ${euiTheme.colors.backgroundBasePlain};
  border-bottom: ${euiTheme.border.thin};
  flex-shrink: 0;
`;

const viewModeTriggerStyles = (euiTheme: EuiThemeComputed, isOpen: boolean) => css`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: ${euiTheme.size.xxs};
  height: 28px;
  padding: 0 ${euiTheme.size.xs};
  border: none;
  border-radius: ${euiTheme.border.radius.medium};
  background: ${isOpen ? euiTheme.colors.backgroundBaseSubdued : 'transparent'};
  color: ${euiTheme.colors.textSubdued};
  cursor: pointer;

  &:hover {
    background: ${euiTheme.colors.backgroundBaseSubdued};
    color: ${euiTheme.colors.textParagraph};
  }
`;

const viewModePopoverBodyStyles = css`
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 224px;
`;

const viewModeHeadingStyles = (euiTheme: EuiThemeComputed) => css`
  font-size: ${euiTheme.font.scale.xs * euiTheme.base}px;
  font-weight: ${euiTheme.font.weight.semiBold};
  color: ${euiTheme.colors.textSubdued};
  padding: ${euiTheme.size.xxs} ${euiTheme.size.s} ${euiTheme.size.xs};
`;

const viewModeOptionStyles = (euiTheme: EuiThemeComputed, isSelected: boolean) => css`
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  gap: ${euiTheme.size.s};
  padding: ${euiTheme.size.xs} ${euiTheme.size.s};
  border: none;
  border-radius: ${euiTheme.border.radius.medium};
  background: ${isSelected ? euiTheme.colors.backgroundBaseSubdued : 'transparent'};
  color: ${euiTheme.colors.textParagraph};
  font-size: ${euiTheme.font.scale.s * euiTheme.base}px;
  cursor: pointer;
  text-align: start;

  &:hover {
    background: ${euiTheme.colors.backgroundBaseSubdued};
  }
`;

const viewModeOptionLabelStyles = (euiTheme: EuiThemeComputed) => css`
  display: inline-flex;
  align-items: center;
  gap: ${euiTheme.size.s};
`;

const viewModeFooterStyles = (euiTheme: EuiThemeComputed) => css`
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: ${euiTheme.size.xxs} ${euiTheme.size.s} 0;
  font-size: ${euiTheme.font.scale.xs * euiTheme.base}px;
  color: ${euiTheme.colors.textSubdued};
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
  const [canDock, setCanDock] = useState(() => secondary?.canDock() ?? false);
  const [preferredWidth, setPreferredWidth] = useState(readSavedSecondaryWidth);
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  const [isResizing, setIsResizing] = useState(false);

  useEffect(() => {
    if (!secondary) {
      return;
    }
    const openSub = secondary.isOpen$.subscribe(setIsOpen);
    const dockSub = secondary.canDock$.subscribe(setCanDock);
    return () => {
      openSub.unsubscribe();
      dockSub.unsubscribe();
    };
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

  return { isOpen, canDock, width, isResizing, onResizeStart };
}

export type SecondaryViewMode = 'sideBySide' | 'full';

interface SecondaryPanelToolbarProps {
  viewMode: SecondaryViewMode;
  onSelectViewMode: (mode: SecondaryViewMode) => void;
  onClose?: () => void;
}

export const SecondaryPanelToolbar = ({
  viewMode,
  onSelectViewMode,
  onClose,
}: SecondaryPanelToolbarProps) => {
  const { euiTheme } = useEuiTheme();
  const [isViewModeOpen, setIsViewModeOpen] = useState(false);
  const viewModeTitleId = useGeneratedHtmlId({ prefix: 'twoPanelViewModeTitle' });
  const isFullView = viewMode === 'full';

  const selectViewMode = useCallback(
    (nextMode: SecondaryViewMode) => {
      setIsViewModeOpen(false);
      if (nextMode !== viewMode) {
        onSelectViewMode(nextMode);
      }
    },
    [onSelectViewMode, viewMode]
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = IS_MAC ? event.metaKey : event.ctrlKey;
      if (mod && event.shiftKey && isSemicolon(event)) {
        event.preventDefault();
        selectViewMode(isFullView ? 'sideBySide' : 'full');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullView, selectViewMode]);

  const viewModeButton = (
    <EuiToolTip content="View mode" disableScreenReaderOutput>
      <button
        type="button"
        css={viewModeTriggerStyles(euiTheme, isViewModeOpen)}
        aria-label="View mode"
        aria-expanded={isViewModeOpen}
        aria-haspopup="menu"
        onClick={() => setIsViewModeOpen((open) => !open)}
        data-test-subj="twoPanelViewModeButton"
      >
        <ViewModeIcon mode={viewMode} />
        <EuiIcon type="chevronSingleDown" size="s" aria-hidden={true} />
      </button>
    </EuiToolTip>
  );

  return (
    /* Temporary POC-only bar; ownership of view-mode/close controls (AB vs AppHeader) is open. */
    <div css={secondaryPanelToolbarStyles(euiTheme)}>
      <EuiPopover
        button={viewModeButton}
        isOpen={isViewModeOpen}
        closePopover={() => setIsViewModeOpen(false)}
        anchorPosition="downRight"
        panelPaddingSize="s"
        hasArrow={false}
        aria-labelledby={viewModeTitleId}
      >
        <div css={viewModePopoverBodyStyles} role="menu" aria-labelledby={viewModeTitleId}>
          <div id={viewModeTitleId} css={viewModeHeadingStyles(euiTheme)}>
            View mode
          </div>
          <button
            type="button"
            role="menuitemradio"
            aria-checked={!isFullView}
            css={viewModeOptionStyles(euiTheme, !isFullView)}
            onClick={() => selectViewMode('sideBySide')}
            data-test-subj="twoPanelSideBySideOption"
          >
            <span css={viewModeOptionLabelStyles(euiTheme)}>
              <ViewModeIcon mode="sideBySide" />
              Side by side
            </span>
            {!isFullView && <EuiIcon type="check" size="s" aria-hidden={true} />}
          </button>
          <button
            type="button"
            role="menuitemradio"
            aria-checked={isFullView}
            css={viewModeOptionStyles(euiTheme, isFullView)}
            onClick={() => selectViewMode('full')}
            data-test-subj="twoPanelPromoteButton"
          >
            <span css={viewModeOptionLabelStyles(euiTheme)}>
              <ViewModeIcon mode="full" />
              Full view
            </span>
            {isFullView && <EuiIcon type="check" size="s" aria-hidden={true} />}
          </button>
          <EuiHorizontalRule margin="xs" />
          <div css={viewModeFooterStyles(euiTheme)}>
            <span>Toggle view mode</span>
            <span>{VIEW_MODE_SHORTCUT}</span>
          </div>
        </div>
      </EuiPopover>
      {onClose && (
        <EuiToolTip content="Close" disableScreenReaderOutput>
          <EuiButtonIcon
            size="s"
            color="text"
            iconType="cross"
            aria-label="Close"
            onClick={onClose}
            data-test-subj="twoPanelCloseButton"
          />
        </EuiToolTip>
      )}
    </div>
  );
};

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
        <SecondaryPanelToolbar
          viewMode="sideBySide"
          onSelectViewMode={(mode) => {
            if (mode === 'full') {
              void secondary.promote();
            }
          }}
          onClose={() => secondary.close()}
        />
        <div css={secondaryPanelContentStyles(theme)}>{children}</div>
      </div>
    </>
  );
};
