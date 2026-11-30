/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { PropsWithChildren } from 'react';
import { notificationServiceMock } from '@kbn/core-notifications-browser-mocks';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import type { UserProfile } from '@kbn/user-profile-components';
import type { SecretsApi } from './api';
import { SecretsUiProvider } from './services';

/** A query client that does not retry, and does not log the failures that tests cause on purpose. */
export const createTestQueryClient = () =>
  new QueryClient({
    defaultOptions: { queries: { retry: false } },
    logger: { log: () => {}, warn: () => {}, error: () => {} },
  });

/** A `SecretsApi` whose calls succeed with nothing, for a test to set up what it needs. */
export const createSecretsApiMock = (): jest.Mocked<SecretsApi> => ({
  listSecrets: jest.fn().mockResolvedValue({ secrets: [] }),
  createSecret: jest.fn(),
  updateSecret: jest.fn(),
  deleteSecret: jest.fn(),
});

/**
 * Wraps a test in what the hooks and components of the package need. Tests that share a query
 * client, such as two features on one page, pass the same one to both.
 */
export const createSecretsUiWrapper = ({
  api,
  queryKey = 'test',
  queryClient = createTestQueryClient(),
  userProfiles = [],
}: {
  api: SecretsApi;
  queryKey?: string;
  queryClient?: QueryClient;
  /** The profiles that the authors of the secrets resolve to. */
  userProfiles?: UserProfile[];
}) => {
  const notifications = notificationServiceMock.createStartContract();
  const bulkGet = jest.fn().mockResolvedValue(userProfiles);
  const Wrapper = ({ children }: PropsWithChildren<{}>) => (
    <I18nProvider>
      <QueryClientProvider client={queryClient}>
        <SecretsUiProvider
          api={api}
          notifications={notifications}
          userProfile={{ bulkGet }}
          queryKey={queryKey}
        >
          {children}
        </SecretsUiProvider>
      </QueryClientProvider>
    </I18nProvider>
  );
  return { Wrapper, notifications, bulkGet };
};
