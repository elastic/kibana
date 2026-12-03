/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Cookie } from 'tough-cookie';

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { findSessionCookie } from '@kbn/security-api-integration-helpers';

import { clearAllSessions, refreshSessionIndex } from '../../../scout_session_management/helpers';
import {
  createSAMLResponse,
  getSessionIds,
  startSamlHandshake,
} from '../fixtures/login_selector_helpers';

const TAB_COUNT = 10;

apiTest.describe('Login Selector: SAML multi tab', { tag: ['@local-stateful-classic'] }, () => {
  // The spec counts the session documents, so it starts from an empty session index.
  apiTest.beforeEach(async ({ apiClient, config, esClient }) => {
    await clearAllSessions(apiClient, config, esClient);
  });

  apiTest(
    'should be able to have many pending SP initiated logins all successfully succeed',
    async ({ apiClient, config, esClient }) => {
      const pendingLogins: Array<{ index: number; samlResponse: string; cookie: Cookie }> = [];
      let sharedCookie: Cookie | undefined;

      // Start multiple login attempts that share one intermediate session.
      for (let index = 0; index < TAB_COUNT; index++) {
        const { cookie, samlRequestId } = await startSamlHandshake(
          apiClient,
          'saml2',
          `https://kibana.com/login?next=/abc/xyz/${index}`,
          sharedCookie
        );
        sharedCookie ??= cookie;

        const samlResponse = await createSAMLResponse(config, {
          issuer: 'http://www.elastic.co/saml2',
          inResponseTo: samlRequestId,
        });
        pendingLogins.push({ index, samlResponse, cookie });
      }

      // There should be only one intermediate session with all requestIds in it.
      await refreshSessionIndex(apiClient, config);
      const intermediateSessionIds = await getSessionIds(esClient);
      expect(intermediateSessionIds).toHaveLength(1);

      const postCallback = (samlResponse: string, cookie: Cookie) =>
        apiClient.post('/api/security/saml/callback', {
          headers: { Cookie: cookie.cookieString() },
          body: { SAMLResponse: samlResponse },
        });

      // For the first request, we perform the callback immediately to obtain the authenticated cookie.
      // This is to mock real world scenario where some callbacks may happen after the cookie has been updated to reference
      // the authenticated session.
      const [firstLogin, ...otherLogins] = pendingLogins;
      const firstResponse = await postCallback(firstLogin.samlResponse, firstLogin.cookie);
      const authenticatedCookie = findSessionCookie(firstResponse.headers['set-cookie']);

      // Execute all the other callbacks in parallel to simulate real world scenario. We alternate between
      // the authenticated cookie and the cookies that corresponded to the initial login attempts.
      const otherResponses = await Promise.all(
        otherLogins.map(({ index, samlResponse, cookie }) =>
          postCallback(samlResponse, index % 2 === 0 ? authenticatedCookie : cookie)
        )
      );
      const responses = [firstResponse, ...otherResponses];

      // All URLs should have been redirected to the correct locations, with a 302.
      expect(responses.map(({ headers }) => headers.location).sort()).toStrictEqual(
        Array.from({ length: TAB_COUNT }, (_, index) => `/abc/xyz/${index}`)
      );
      expect(responses.map(({ statusCode }) => statusCode)).toStrictEqual(
        Array.from({ length: TAB_COUNT }, () => 302)
      );

      // There should be:
      // - 1 authenticated session that 5 of the callbacks used from the first callback that was "successful"
      // - 5 authenticated sessions created by the other 5 callbacks that used intermediate cookies
      // - 1 intermediate session
      await refreshSessionIndex(apiClient, config);
      const finalSessionIds = await getSessionIds(esClient);
      expect(finalSessionIds).toHaveLength(7);
      expect(finalSessionIds).toContain(intermediateSessionIds[0]);
    }
  );
});
