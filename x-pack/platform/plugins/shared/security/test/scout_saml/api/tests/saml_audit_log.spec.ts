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
import {
  loginSPInitiated,
  postSAMLCallback,
  SAML_PROTOCOL,
  SAML_USERNAME,
  startHandshake,
} from '../fixtures/saml_helpers';

// The audit events are read from the one log file that the server writes, so these specs run on their own.
apiTest.describe(
  `SAML authentication (${SAML_PROTOCOL}): audit log`,
  { tag: ['@local-stateful-classic'] },
  () => {
    apiTest(
      'should log a single `user_login` and `user_logout` event per session',
      async ({ apiClient, config }) => {
        const auditLog = createAuditLogReader();

        // Signing in should create a `user_login` event.
        const { cookie: sessionCookie } = await loginSPInitiated(apiClient, config);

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

        const auditEvents = await auditLog.waitForEvents(loginAndLogoutQueries('saml'));

        assertSingleLoginAndLogout(auditEvents, { username: SAML_USERNAME, provider: 'saml' });
      }
    );

    apiTest('should log authentication failure correctly', async ({ apiClient, config }) => {
      const auditLog = createAuditLogReader();

      const { cookie: handshakeCookie } = await startHandshake(apiClient);

      const failedResponse = await postSAMLCallback(apiClient, config, {
        cookie: handshakeCookie,
        inResponseTo: 'some-invalid-request-id',
        responseType: 'text',
      });
      expect(failedResponse).toHaveStatusCode(401);

      const auditEvents = await auditLog.waitForEvents([
        { action: 'user_login', outcome: 'failure', provider: 'saml' },
      ]);

      assertSingleFailedLogin(auditEvents, { provider: 'saml' });
    });
  }
);
