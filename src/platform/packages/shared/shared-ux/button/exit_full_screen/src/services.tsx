/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FC, PropsWithChildren } from 'react';
import React, { useContext, useCallback } from 'react';

import type {
  Services,
  ExitFullScreenButtonServices,
  ExitFullScreenButtonKibanaDependencies,
} from '../types';

const ExitFullScreenButtonContext = React.createContext<Services | null>(null);

/**
 * Entering and leaving full screen mode share a key, so that doing both before either is read
 * announces only the mode the user ends up in.
 */
const FULL_SCREEN_ANNOUNCEMENT_KEY = 'fullScreenMode';

/**
 * Abstract external service Provider.
 */
export const ExitFullScreenButtonProvider: FC<PropsWithChildren<ExitFullScreenButtonServices>> = ({
  children,
  ...services
}) => {
  return (
    <ExitFullScreenButtonContext.Provider value={services}>
      {children}
    </ExitFullScreenButtonContext.Provider>
  );
};

/**
 * Kibana-specific Provider that maps to known dependency types.
 */
export const ExitFullScreenButtonKibanaProvider: FC<
  PropsWithChildren<ExitFullScreenButtonKibanaDependencies>
> = ({ children, ...services }) => {
  const setIsFullscreen = useCallback(
    (isFullscreen: boolean) => {
      services.coreStart.chrome.setIsVisible(!isFullscreen);
    },
    [services.coreStart.chrome]
  );
  const announceToScreenReader = useCallback(
    (message: string) => {
      services.coreStart.notifications.screenReader.notify(message, {
        key: FULL_SCREEN_ANNOUNCEMENT_KEY,
      });
    },
    [services.coreStart.notifications]
  );
  return (
    <ExitFullScreenButtonContext.Provider
      value={{
        setIsFullscreen,
        announceToScreenReader,
        customBranding$: services.coreStart.customBranding.customBranding$,
      }}
    >
      {children}
    </ExitFullScreenButtonContext.Provider>
  );
};

/**
 * React hook for accessing pre-wired services.
 */
export function useServices() {
  const context = useContext(ExitFullScreenButtonContext);

  if (!context) {
    throw new Error(
      'ExitFullScreenButtonContext is missing.  Ensure your component or React root is wrapped with ExitFullScreenButtonProvider.'
    );
  }

  return context;
}
