/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { registerCreateSecretProviderRoute } from './create_secret_provider';
import { registerDeleteSecretProviderRoute } from './delete_secret_provider';
import { registerListSecretProvidersRoute } from './list_secret_providers';
import { registerTestSecretProviderRoute } from './test_secret_provider';
import type { SecretProvidersRouteDependencies } from './types';
import { registerUpdateSecretProviderRoute } from './update_secret_provider';
import type { RouteDependencies } from '../types';

/** Registers the routes that manage the secret providers of a space, while secrets are enabled. */
export const registerSecretProvidersRoutes = ({
  router,
  getSecretProvidersClient,
}: RouteDependencies): void => {
  if (!getSecretProvidersClient) {
    return;
  }
  const deps: SecretProvidersRouteDependencies = { router, getSecretProvidersClient };
  registerListSecretProvidersRoute(deps);
  registerCreateSecretProviderRoute(deps);
  registerUpdateSecretProviderRoute(deps);
  registerDeleteSecretProviderRoute(deps);
  registerTestSecretProviderRoute(deps);
};
