/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

const CAPABILITY_FEATURES = ['discover_v2', 'dashboard_v2', 'visualize_v2', 'maps_v2'];

// The `anonymous_authc` server config set has Elasticsearch serve anonymous access to the `editor` role (the
// deprecated `elasticsearch_anonymous_user` credentials). In that mode Kibana asks for the capabilities of the
// anonymous service account with no `Authorization` header, so Elasticsearch has to resolve the anonymous
// user on its own. The `anonymous_credentials` set covers the username and password path of the same route.
apiTest.describe(
  'Anonymous capabilities with Elasticsearch anonymous access',
  { tag: ['@local-stateful-classic'] },
  () => {
    apiTest(
      'capabilities should follow the role of the Elasticsearch anonymous user',
      async ({ apiClient, config }) => {
        const credentials = Buffer.from(`${config.auth.username}:${config.auth.password}`).toString(
          'base64'
        );
        const response = await apiClient.get('/internal/security/anonymous_access/capabilities', {
          headers: { 'x-elastic-internal-origin': 'kibana', Authorization: `Basic ${credentials}` },
          responseType: 'json',
        });
        expect(response).toHaveStatusCode(200);

        // Kibana returns the default capabilities, with every flag off, when the anonymous service account
        // cannot authenticate, so a feature that is shown proves that the role of the anonymous user applies.
        for (const feature of CAPABILITY_FEATURES) {
          expect(response.body[feature].show).toBe(true);
        }
      }
    );
  }
);
