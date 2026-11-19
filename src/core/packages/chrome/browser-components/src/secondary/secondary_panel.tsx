/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FC, ReactNode } from 'react';
import React, { useCallback, useEffect } from 'react';
import type { UseEuiTheme } from '@elastic/eui';
import { EuiPanel, euiShadow } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { SECONDARY_APP_MIN_PANEL_WIDTH } from '@kbn/core-application-browser';
import {
  getHighContrastBorder,
  layoutVar,
  useChromeApplicationPanelWidth,
} from '@kbn/ui-chrome-layout';
import { useChromeStyle } from '@kbn/core-chrome-browser-hooks';
import { PanelResizeHandle } from '@kbn/core-chrome-sidebar-components/internal';

const wrapperStyles = css`
  display: flex;
  flex-direction: row;
  height: 100%;
  width: 100%;
`;

const panelStyles = (isProjectStyle: boolean) => (theme: UseEuiTheme) =>
  css`
    display: flex;
    flex-direction: column;
    flex-grow: 1;
    min-width: 0;
    overflow: hidden; // Force children to respect border radius and shadow
    border-radius: ${layoutVar('secondary.borderRadius', '0px')};
    background-color: ${theme.euiTheme.colors.backgroundBasePlain};

    ${isProjectStyle &&
    css`
      outline: ${getHighContrastBorder(theme)};
      ${euiShadow(theme, 'xs', { border: 'none' })};
    `}
  `;

const ariaLabel = i18n.translate('core.ui.chrome.secondary.ariaLabel', {
  defaultMessage: 'Secondary app',
});

const resizeAriaLabel = i18n.translate('core.ui.chrome.secondary.resizePanelAriaLabel', {
  defaultMessage: 'Resize secondary app panel. Use left and right arrow keys to adjust width.',
});

export interface SecondaryPanelProps {
  width: number;
  setWidth: (width: number) => void;
  children: ReactNode;
}

/**
 * Frames the secondary app in the chrome, like the sidebar panel frames sidebar apps.
 *
 * @experimental
 */
export const SecondaryPanel: FC<SecondaryPanelProps> = ({ width, setWidth, children }) => {
  const chromeStyle = useChromeStyle();
  const primaryWidth = useChromeApplicationPanelWidth();

  // Both panels keep the same minimum width within the space they share.
  const maxWidth =
    primaryWidth === undefined ? undefined : primaryWidth + width - SECONDARY_APP_MIN_PANEL_WIDTH;
  const setBoundedWidth = useCallback(
    (next: number) =>
      setWidth(
        Math.max(
          SECONDARY_APP_MIN_PANEL_WIDTH,
          Math.min(next, maxWidth ?? Number.POSITIVE_INFINITY)
        )
      ),
    [setWidth, maxWidth]
  );

  // Keeps the primary panel at its minimum when the shared space shrinks.
  useEffect(() => {
    if (maxWidth !== undefined && width > maxWidth) {
      setWidth(Math.max(SECONDARY_APP_MIN_PANEL_WIDTH, maxWidth));
    }
  }, [width, maxWidth, setWidth]);

  return (
    <section css={wrapperStyles} aria-label={ariaLabel} data-test-subj="secondaryPanel">
      <PanelResizeHandle
        width={width}
        setWidth={setBoundedWidth}
        aria-label={resizeAriaLabel}
        data-test-subj="secondaryPanelResizeHandle"
      />
      <EuiPanel
        paddingSize="none"
        css={panelStyles(chromeStyle === 'project')}
        hasBorder={false}
        hasShadow={false}
        borderRadius="none"
      >
        {children}
      </EuiPanel>
    </section>
  );
};
