/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useEffect } from 'react';
import { useEuiTheme, keys } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import useMountedState from 'react-use/lib/useMountedState';
import useObservable from 'react-use/lib/useObservable';

import type { ExitFullScreenButtonProps as Props } from '../types';

import { ExitFullScreenButton as Component } from './exit_full_screen_button.component';
import { useServices } from './services';

const openedFullScreenMessage = i18n.translate(
  'sharedUXPackages.exitFullScreenButton.openedFullScreenModeAnnouncement',
  { defaultMessage: 'Opened full screen mode' }
);

const exitedFullScreenMessage = i18n.translate(
  'sharedUXPackages.exitFullScreenButton.exitedFullScreenModeAnnouncement',
  { defaultMessage: 'Exited full screen mode' }
);

/**
 * Where chrome's "Skip to main content" link leads to. Apps that render no main landmark are
 * covered by chrome's own scroll container, which holds the application. Kept in sync by hand with
 * MAIN_CONTENT_SELECTORS in @kbn/ui-chrome-layout, which a package shared with the server can't
 * import.
 */
const MAIN_CONTENT_SELECTOR = 'main, [role="main"], #app-main-scroll';

/**
 * Moves focus to the app's main content. Leaving full screen mode removes the only control it puts
 * on screen, and focus would otherwise fall to the body, where screen readers describe the whole
 * document instead of what changed.
 */
const focusMainContent = () => {
  const mainContent = document.querySelector<HTMLElement>(MAIN_CONTENT_SELECTOR);

  if (!mainContent) {
    return;
  }

  // Main content isn't focusable on its own, and stays reachable by mouse and keyboard as usual
  if (!mainContent.hasAttribute('tabindex')) {
    mainContent.setAttribute('tabindex', '-1');
    mainContent.addEventListener('blur', () => mainContent.removeAttribute('tabindex'), {
      once: true,
    });
  }

  mainContent.focus();
};

/**
 * A service-enabled component that provides Kibana-specific functionality to the `ExitFullScreenButton`
 * pure component.
 */
export const ExitFullScreenButton = ({ onExit = () => {}, toggleChrome = true }: Props) => {
  const { euiTheme } = useEuiTheme();
  const { setIsFullscreen, customBranding$, announceToScreenReader } = useServices();
  const isMounted = useMountedState();
  const customBranding = useObservable(customBranding$);
  const customLogo = customBranding?.logo;

  const onClick = useCallback(() => {
    if (toggleChrome) {
      setIsFullscreen(false);
    }
    onExit();
  }, [onExit, setIsFullscreen, toggleChrome]);

  const onKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === keys.ESCAPE) {
        onClick();
      }
    },
    [onClick]
  );

  useEffect(() => {
    document.addEventListener('keydown', onKeyDown, false);

    if (toggleChrome) {
      setIsFullscreen(true);
    }

    // cleanup the listener
    return () => {
      onClick();
      document.removeEventListener('keydown', onKeyDown, false);
    };
  }, [onKeyDown, toggleChrome, setIsFullscreen, onClick]);

  // Entering and leaving are only visible on screen, so both are announced, and leaving also hands
  // focus to the main content rather than letting it fall to the body with this button. This has an
  // effect of its own because the one above re-runs whenever its handlers change identity, which
  // would repeat the announcements.
  useEffect(() => {
    if (!toggleChrome) {
      return;
    }

    announceToScreenReader(openedFullScreenMessage);

    return () => {
      announceToScreenReader(exitedFullScreenMessage);
      focusMainContent();
    };
  }, [toggleChrome, announceToScreenReader]);

  useEffect(() => {
    if (!isMounted() && toggleChrome) {
      setIsFullscreen(false);
    }
  }, [isMounted, setIsFullscreen, toggleChrome]);

  // override the z-index: 1 applied to all non-eui elements that are in :focus via kui
  // see packages/kbn-ui-framework/src/global_styling/reset/_reset.scss
  const buttonCSS = css`
    bottom: ${euiTheme.size.s};
    left: ${euiTheme.size.s};
    position: fixed;
    z-index: 5;
  `;

  return <Component css={buttonCSS} customLogo={customLogo} {...{ onClick }} />;
};
