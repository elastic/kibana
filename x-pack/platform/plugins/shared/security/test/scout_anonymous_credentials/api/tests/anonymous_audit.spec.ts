/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import {
  assertSingleLoginAndLogout,
  createAuditLogReader,
  loginAndLogoutQueries,
} from '../../../scout/api/fixtures/audit_log';
import {
  ANONYMOUS_USERNAME,
  createAnonymousUser,
  deleteAnonymousUser,
  startAnonymousSession,
} from '../fixtures/anonymous_helpers';

// The audit events are read from the one log file that the server writes, so this spec runs on its own.
apiTest.describe(
  'Anonymous authentication: audit log',
  { tag: ['@local-stateful-classic'] },
  () => {
    apiTest.beforeAll(async ({ esClient }) => {
      await createAnonymousUser(esClient);
    });

    apiTest.afterAll(async ({ esClient }) => {
      await deleteAnonymousUser(esClient);
    });

    apiTest(
      'should log a single `user_login` and `user_logout` event per session',
      async ({ apiClient }) => {
        const auditLog = createAuditLogReader();

        // Accessing Kibana without an existing session should create a `user_login` event.
        const sessionCookie = await startAnonymousSession(apiClient);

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

        const auditEvents = await auditLog.waitForEvents(loginAndLogoutQueries('anonymous1'));

        assertSingleLoginAndLogout(auditEvents, {
          username: ANONYMOUS_USERNAME,
          provider: 'anonymous1',
        });
      }
    );
  }
);
