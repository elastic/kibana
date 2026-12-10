/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { PropsWithChildren } from 'react';
import { SecretsUiProvider } from '@kbn/secrets-ui';
import { useKibana } from '../../../hooks/use_kibana';
import { useSecretsApi } from '../model/use_secrets_api';

/**
 * Gives the secrets components and hooks the secrets routes of Workflows. One for the whole app,
 * so that every reader of the secrets shares one cache, and a change refreshes them all.
 */
export const WorkflowsSecretsUiProvider = ({ children }: PropsWithChildren) => {
  const { notifications, uiSettings } = useKibana().services;
  const api = useSecretsApi();
  return (
    <SecretsUiProvider api={api} notifications={notifications} uiSettings={uiSettings}>
      {children}
    </SecretsUiProvider>
  );
};
