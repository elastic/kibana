/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { expect } from '@kbn/scout/api';
import { apiTest } from '@kbn/scout';

// `/status` only renders the anonymous core app where `status.allowAnonymous` is enabled: the
// local Scout stacks set it, Cloud deployments do not, and there the route redirects to the
// login page instead. Mirrors the `skipCloud` tag of the FTR suite this replaced.
apiTest.describe(
  'status page without credentials',
  { tag: ['@local-stateful-classic'] },
  () => {
    apiTest(
      'renders the anonymous core app instead of redirecting to login',
      async ({ apiClient }) => {
        // supertest does not follow redirects, so a login redirect surfaces as a 302 here.
        const response = await apiClient.get('/status', {
          responseType: 'text',
        });

        expect(response).toHaveStatusCode(200);
        expect(String(response.headers['content-type'])).toMatch(/text\/html/);
        // The anonymous bootstrap is what lets the page load its bundles without a session; an
        // authenticated render would reference `/bootstrap.js` instead.
        expect(response.body).toContain('bootstrap-anonymous.js');
      }
    );
  }
);
