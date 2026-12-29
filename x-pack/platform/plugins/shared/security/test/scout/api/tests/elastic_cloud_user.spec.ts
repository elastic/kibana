/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

apiTest.describe('Cloud SAML authentication', { tag: ['@local-stateful-classic'] }, () => {
  apiTest(
    'should properly set `elastic_cloud_user` user property',
    async ({ apiClient, samlAuth }) => {
      // Cloud SAML relies on IdP initiated login. `samlAuth` signs in through the mock IdP, which
      // posts a SAML response to the `cloud-saml-kibana` realm, exactly like Cloud does.
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

      const response = await apiClient.get('internal/security/me', {
        headers: {
          ...cookieHeader,
          'kbn-xsrf': 'scout',
          'x-elastic-internal-origin': 'kibana',
        },
        responseType: 'json',
      });

      // Check that all properties of the cloud saml user are properly set.
      expect(response).toHaveStatusCode(200);
      expect(response.body).toMatchObject({
        elastic_cloud_user: true,
        authentication_realm: { type: 'saml', name: 'cloud-saml-kibana' },
        authentication_provider: { type: 'saml', name: 'cloud-saml-kibana' },
        authentication_type: 'token',
      });
    }
  );
});
