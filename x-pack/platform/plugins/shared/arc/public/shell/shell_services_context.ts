/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createContext, useContext } from 'react';
import type { ApplicationStart, ScopedHistory } from '@kbn/core-application-browser';
import type { ChromeStart } from '@kbn/core-chrome-browser';
import type { ArcHostedAppsSource } from '../types';

export interface ArcShellServices {
  application: ApplicationStart;
  chrome: ChromeStart;
  /** History of the Arc app. */
  history: ScopedHistory;
  hostedApps: ArcHostedAppsSource;
  /** Id of the Kibana app Arc is registered as. */
  appId: string;
  appTitle: string;
}

export const ArcShellServicesContext = createContext<ArcShellServices | null>(null);

export const useArcShellServices = (): ArcShellServices => {
  const services = useContext(ArcShellServicesContext);
  if (!services) {
    throw new Error('useArcShellServices must be used inside the Arc shell');
  }
  return services;
};
