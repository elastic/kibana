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

import {
  assertSAMLSession,
  assertStandardSessionCookieProps,
  loginIdPInitiated,
  loginWithURLHash,
  postSAMLCallback,
  SAML_PROTOCOL,
  startHandshake,
} from '../fixtures/saml_helpers';

apiTest.describe(
  `SAML authentication (${SAML_PROTOCOL}): finishing handshake`,
  { tag: ['@local-stateful-classic'] },
  () => {
    let handshakeCookie: Cookie;
    let samlRequestId: string | undefined;

    apiTest.beforeEach(async ({ apiClient }) => {
      ({ cookie: handshakeCookie, samlRequestId } = await startHandshake(apiClient));
    });

    apiTest(
      'should fail if SAML response is not complemented with handshake cookie',
      async ({ apiClient, config }) => {
        const unauthenticatedResponse = await postSAMLCallback(apiClient, config, {
          inResponseTo: samlRequestId,
          responseType: 'text',
        });

        expect(unauthenticatedResponse).toHaveStatusCode(401);
        expect(typeof unauthenticatedResponse.headers['content-security-policy']).toBe('string');
        expect(unauthenticatedResponse.body).toContain('<h1>Unauthenticated</h1>');
      }
    );

    apiTest(
      'should succeed if both SAML response and handshake cookie are provided',
      async ({ apiClient, config }) => {
        const samlAuthenticationResponse = await postSAMLCallback(apiClient, config, {
          cookie: handshakeCookie,
          inResponseTo: samlRequestId,
        });

        expect(samlAuthenticationResponse).toHaveStatusCode(302);
        // User should be redirected to the URL that initiated handshake.
        expect(samlAuthenticationResponse.headers.location).toBe(
          '/abc/xyz/handshake?one=two+three#/workpad'
        );

        const authenticatedCookie = findSessionCookie(
          samlAuthenticationResponse.headers['set-cookie']
        );
        await assertSAMLSession(apiClient, authenticatedCookie);
        assertStandardSessionCookieProps(authenticatedCookie, config);
      }
    );

    apiTest(
      'should redirect user to the URL with an empty hash fragment',
      async ({ apiClient, config }) => {
        expect(await loginWithURLHash(apiClient, config, '')).toBe(
          '/abc/xyz/handshake?one=two+three'
        );
      }
    );

    for (const urlHash of ['some-fragment', '/some-path']) {
      apiTest(
        `should ignore URL hash fragment that does not start with "#" ("${urlHash}")`,
        async ({ apiClient, config }) => {
          expect(await loginWithURLHash(apiClient, config, urlHash)).toBe(
            '/abc/xyz/handshake?one=two+three'
          );
        }
      );
    }

    apiTest('should succeed in case of IdP initiated login', async ({ apiClient, config }) => {
      // Don't pass handshake cookie and don't include `inResponseTo` into SAML response to simulate IdP initiated login.
      const { response, cookie: authenticatedCookie } = await loginIdPInitiated(apiClient, config);

      // User should be redirected to the base URL.
      expect(response.headers.location).toBe('/');

      await assertSAMLSession(apiClient, authenticatedCookie);
      assertStandardSessionCookieProps(authenticatedCookie, config);
    });

    apiTest('should fail if SAML response is not valid', async ({ apiClient, config }) => {
      const unauthenticatedResponse = await postSAMLCallback(apiClient, config, {
        cookie: handshakeCookie,
        inResponseTo: 'some-invalid-request-id',
        responseType: 'text',
      });

      expect(unauthenticatedResponse).toHaveStatusCode(401);
      expect(typeof unauthenticatedResponse.headers['content-security-policy']).toBe('string');
      expect(unauthenticatedResponse.body).toContain('<h1>Unauthenticated</h1>');
    });
  }
);
