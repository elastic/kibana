/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createContext, useContext } from 'react';
import type { PropsWithChildren } from 'react';
import type { NotificationsStart } from '@kbn/core-notifications-browser';
import type { IUiSettingsClient } from '@kbn/core-ui-settings-browser';
import type { SecretsApi } from './api';

export interface SecretsUiServices {
  /** Calls the secrets routes of the feature. */
  readonly api: SecretsApi;
  readonly notifications: NotificationsStart;
  /** Gives the date format of the user. */
  readonly uiSettings: Pick<IUiSettingsClient, 'get'>;
}

const SecretsUiContext = createContext<SecretsUiServices | null>(null);

/** Gives the hooks and components of the package what they need from the feature. */
export const SecretsUiProvider = ({
  children,
  ...services
}: PropsWithChildren<SecretsUiServices>) => (
  <SecretsUiContext.Provider value={services}>{children}</SecretsUiContext.Provider>
);

export const useSecretsUiServices = (): SecretsUiServices => {
  const services = useContext(SecretsUiContext);
  if (!services) {
    throw new Error('useSecretsUiServices must be used within a SecretsUiProvider');
  }
  return services;
};
