/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { buildPath } from '@kbn/core-http-browser';
import type { SecretMetadata, SecretsListResponse } from '@kbn/secrets';
import type { SecretsApi } from '@kbn/secrets-ui';
import {
  INTERNAL_API_VERSION,
  SECRET_PATH,
  SECRETS_PATH,
} from '../../../../common/lib/api_constants';
import { useKibana } from '../../../hooks/use_kibana';

/** Calls the secrets routes of Workflows. */
export const useSecretsApi = (): SecretsApi => {
  const { http } = useKibana().services;
  return useMemo(
    () => ({
      listSecrets: () =>
        http.get<SecretsListResponse>(SECRETS_PATH, { version: INTERNAL_API_VERSION }),
      createSecret: (secret) =>
        http.post<SecretMetadata>(SECRETS_PATH, {
          version: INTERNAL_API_VERSION,
          body: JSON.stringify(secret),
        }),
      updateSecret: ({ name, ...changes }) =>
        http.patch<SecretMetadata>(buildPath(SECRET_PATH, { name }), {
          version: INTERNAL_API_VERSION,
          body: JSON.stringify(changes),
        }),
      deleteSecret: ({ name }) =>
        http.delete<void>(buildPath(SECRET_PATH, { name }), { version: INTERNAL_API_VERSION }),
    }),
    [http]
  );
};
