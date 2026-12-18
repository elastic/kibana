/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

apiTest.describe('prototype hardening', { tag: ['@local-stateful-classic'] }, () => {
  apiTest(
    'the server runs without Object.prototype.__proto__',
    async ({ apiClient, requestAuth }) => {
      const credentials = await requestAuth.getApiKey('viewer');
      const response = await apiClient.get('/internal/hardening/_prototype', {
        headers: {
          ...credentials.apiKeyHeader,
          'x-elastic-internal-origin': 'kibana',
        },
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body.hasProtoAccessor).toBe(false);
    }
  );
});
