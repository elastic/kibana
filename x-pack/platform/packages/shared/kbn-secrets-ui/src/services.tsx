/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createContext, useContext } from 'react';
import type { PropsWithChildren } from 'react';
import type { NotificationsStart } from '@kbn/core-notifications-browser';
import type { UserProfileServiceStart } from '@kbn/core-user-profile-browser';
import { UserProfilesKibanaProvider } from '@kbn/content-management-user-profiles';
import type { SecretsApi } from './api';

export interface SecretsUiServices {
  /** Calls the secrets routes of the feature. */
  readonly api: SecretsApi;
  readonly notifications: NotificationsStart;
  /** Resolves the profile ids of the authors of a secret to their names. */
  readonly userProfile: Pick<UserProfileServiceStart, 'bulkGet'>;
  /**
   * Names the feature, such as `workflows`, to keep its cached secrets apart from those of
   * another feature that shares the same query client.
   */
  readonly queryKey: string;
}

const SecretsUiContext = createContext<SecretsUiServices | null>(null);

/** Gives the hooks and components of the package what they need from the feature. */
export const SecretsUiProvider = ({
  children,
  ...services
}: PropsWithChildren<SecretsUiServices>) => (
  <SecretsUiContext.Provider value={services}>
    <UserProfilesKibanaProvider core={{ userProfile: services.userProfile }}>
      {children}
    </UserProfilesKibanaProvider>
  </SecretsUiContext.Provider>
);

export const useSecretsUiServices = (): SecretsUiServices => {
  const services = useContext(SecretsUiContext);
  if (!services) {
    throw new Error('useSecretsUiServices must be used within a SecretsUiProvider');
  }
  return services;
};
