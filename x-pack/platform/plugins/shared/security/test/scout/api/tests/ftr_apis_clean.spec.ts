/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import type { FtrApiRequest } from '../fixtures/ftr_apis_requests';
import {
  COMMON_HEADERS,
  DEFAULT_SPACE_ARCHIVE,
  getSuperuserHeaders,
  getUnauthorizedBody,
  sendRequest,
} from '../fixtures/ftr_apis_requests';
import { UNAUTHORIZED_CALLERS } from '../fixtures/ftr_apis_roles';

const request: FtrApiRequest = {
  method: 'post',
  path: '/internal/ftr/kbn_client_so/_clean',
  body: { types: ['tag', 'dashboard', 'visualization'] },
};

apiTest.describe(
  'POST /internal/ftr/kbn_client_so/_clean',
  { tag: ['@local-stateful-classic'] },
  () => {
    apiTest.beforeAll(async ({ kbnClient }) => {
      await kbnClient.importExport.load(DEFAULT_SPACE_ARCHIVE);
    });

    apiTest.afterAll(async ({ kbnClient }) => {
      await kbnClient.importExport.unload(DEFAULT_SPACE_ARCHIVE);
    });

    apiTest('returns expected 200 response for superuser', async ({ apiClient, config }) => {
      const response = await sendRequest(apiClient, request, getSuperuserHeaders(config));

      expect(response).toHaveStatusCode(200);
      expect(response.body.deleted).toBeGreaterThan(0);
    });

    for (const { description, role } of UNAUTHORIZED_CALLERS) {
      apiTest(
        `returns expected 403 response for ${description}`,
        async ({ apiClient, samlAuth }) => {
          const { cookieHeader } = await samlAuth.asInteractiveUser(role);

          const response = await sendRequest(apiClient, request, {
            ...COMMON_HEADERS,
            ...cookieHeader,
          });

          expect(response).toHaveStatusCode(403);
          expect(response.body).toStrictEqual(getUnauthorizedBody(request));
        }
      );
    }
  }
);
