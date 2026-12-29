/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiServicesFixture } from '@kbn/scout';
import { apiTest as baseApiTest } from '@kbn/scout';

import type { SecurityApiService } from './security_api_service';
import { getSecurityApiService } from './security_api_service';

export { INTERNAL_API_HEADERS, INTERNAL_ORIGIN_HEADER } from './security_api_service';
export type { SecurityApiCredentials, SecurityApiService } from './security_api_service';

export interface SecurityApiServicesFixture extends ApiServicesFixture {
  security: SecurityApiService;
}

/**
 * `apiTest` with the Security API service on its `apiServices` fixture, so a spec calls
 * `apiServices.security.getCurrentUser(cookie)` without passing the API client around. A spec of any
 * Security Scout module, or of a plugin that depends on Security, can import it and extend it.
 */
export const apiTest = baseApiTest.extend<{}, { apiServices: SecurityApiServicesFixture }>({
  apiServices: [
    async (
      { apiServices, apiClient, log },
      use: (extendedApiServices: SecurityApiServicesFixture) => Promise<void>
    ) => {
      log.serviceLoaded('apiServices.security');
      await use({ ...apiServices, security: getSecurityApiService(apiClient) });
    },
    { scope: 'worker' },
  ],
});
