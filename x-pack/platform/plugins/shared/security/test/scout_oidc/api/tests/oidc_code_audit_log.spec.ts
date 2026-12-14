/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import {
  assertSingleFailedLogin,
  assertSingleLoginAndLogout,
  createAuditLogReader,
  loginAndLogoutQueries,
} from '../../../scout/api/fixtures/audit_log';
import { getCallback, loginWithCode, OIDC_LABEL, OIDC_PROVIDER } from '../fixtures/oidc_helpers';

// The audit events are read from the one log file that the server writes, so these specs run on their own.
apiTest.describe(
  `OpenID Connect authentication (${OIDC_LABEL}): audit log`,
  { tag: ['@local-stateful-classic'] },
  () => {
    apiTest(
      'should log a single `user_login` and `user_logout` event per session',
      async ({ apiClient }) => {
        const auditLog = createAuditLogReader();

        // Signing in should create a `user_login` event.
        const { cookie: sessionCookie } = await loginWithCode(apiClient);

        // Accessing Kibana again using the same session should not create another `user_login` event.
        const accountResponse = await apiClient.get('/security/account', {
          headers: { Cookie: sessionCookie.cookieString() },
        });
        expect(accountResponse).toHaveStatusCode(200);

        // Clearing the session should create a `user_logout` event.
        const logoutResponse = await apiClient.get('/api/security/logout', {
          headers: { Cookie: sessionCookie.cookieString() },
        });
        expect(logoutResponse).toHaveStatusCode(302);

        const auditEvents = await auditLog.waitForEvents(loginAndLogoutQueries(OIDC_PROVIDER));

        assertSingleLoginAndLogout(auditEvents, { username: 'user1', provider: OIDC_PROVIDER });
      }
    );

    apiTest('should log authentication failure correctly', async ({ apiClient }) => {
      const auditLog = createAuditLogReader();

      const failedResponse = await getCallback(apiClient, {
        code: 'thisisthecode',
        state: 'someothervalue',
        responseType: 'text',
      });
      expect(failedResponse).toHaveStatusCode(401);

      const auditEvents = await auditLog.waitForEvents([
        { action: 'user_login', outcome: 'failure', provider: OIDC_PROVIDER },
      ]);

      assertSingleFailedLogin(auditEvents, { provider: OIDC_PROVIDER });
    });
  }
);
