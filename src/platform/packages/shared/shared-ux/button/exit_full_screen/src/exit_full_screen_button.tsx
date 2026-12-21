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

  // Entering and leaving are only visible on screen, so both are announced. This has an effect of
  // its own because the one above re-runs whenever its handlers change identity, which would
  // repeat the announcements.
  useEffect(() => {
    if (!toggleChrome) {
      return;
    }

    announceToScreenReader(openedFullScreenMessage);

    return () => announceToScreenReader(exitedFullScreenMessage);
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
