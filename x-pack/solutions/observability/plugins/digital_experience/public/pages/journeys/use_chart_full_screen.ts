/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KeyboardEvent, KeyboardEventHandler, Ref } from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { keys, useEuiTheme } from '@elastic/eui';
import type { CSSObject } from '@emotion/react';
import { useKibanaServices } from '../../hooks/use_kibana_services';

/** The props of the `EuiPanel` of the chart, which make it fill the screen or not. */
interface FullScreenPanelProps {
  panelRef?: Ref<HTMLDivElement>;
  tabIndex?: number;
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>;
  hasBorder: boolean;
  borderRadius?: 'none';
  css?: CSSObject;
}

/** The panel takes the focus when it is drawn in full screen, for the Escape that ends it. */
const focusPanel = (element: HTMLDivElement | null) => element?.focus();

/**
 * Ends full screen on an Escape pressed in the panel that nothing took first, such as an open list.
 * One from a popover of the panel, drawn elsewhere in the page, only closes the popover.
 */
const onFullScreenKeyDown =
  (exit: () => void) =>
  (event: KeyboardEvent<HTMLDivElement>): void => {
    const isInPanel = event.target instanceof Node && event.currentTarget.contains(event.target);
    if (event.key === keys.ESCAPE && !event.defaultPrevented && isInPanel) {
      event.preventDefault();
      exit();
    }
  };

/**
 * Whether the panel of the journey chart fills the screen, and the props that make it do: it is
 * drawn over the whole page, and Kibana's header and navigation are hidden while it is.
 */
export const useChartFullScreen = (): {
  isFullScreen: boolean;
  toggleFullScreen: () => void;
  panelProps: FullScreenPanelProps;
} => {
  const { chrome } = useKibanaServices();
  const { euiTheme } = useEuiTheme();
  const [isFullScreen, setIsFullScreen] = useState(false);
  const toggleFullScreen = useCallback(() => setIsFullScreen((current) => !current), []);

  useEffect(() => {
    if (!isFullScreen) {
      return;
    }
    chrome.setIsVisible(false);
    return () => chrome.setIsVisible(true);
  }, [chrome, isFullScreen]);

  const panelProps = useMemo(
    (): FullScreenPanelProps =>
      isFullScreen
        ? {
            panelRef: focusPanel,
            tabIndex: -1,
            onKeyDown: onFullScreenKeyDown(() => setIsFullScreen(false)),
            hasBorder: false,
            borderRadius: 'none',
            css: {
              position: 'fixed',
              inset: 0,
              // Under the mask of a flyout, which is two levels under the flyout, so that the
              // flyout of a step opens over it.
              zIndex: Number(euiTheme.levels.flyout) - 3,
              display: 'flex',
              flexDirection: 'column',
            },
          }
        : { hasBorder: true },
    [isFullScreen, euiTheme.levels.flyout]
  );

  return { isFullScreen, toggleFullScreen, panelProps };
};
