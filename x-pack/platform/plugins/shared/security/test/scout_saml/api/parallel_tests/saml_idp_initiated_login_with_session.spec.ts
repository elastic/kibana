/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setTimeout as setTimeoutAsync } from 'timers/promises';
import type { Cookie } from 'tough-cookie';

import { apiTest } from '@kbn/scout';

import {
  assertIdPInitiatedLoginOverwritesSession,
  assertIdPInitiatedLoginRenewsSession,
  loginSPInitiated,
  SAML_PROTOCOL,
  SAML_USERNAME,
} from '../fixtures/saml_helpers';

// The scenario in which the existing session references access and refresh tokens that were already
// removed from Elasticsearch deletes every token document, so it lives in the sequential suite.
const scenarios = [
  // Default scenario when active cookie has an active access token.
  { description: 'when access token is valid', waitMs: 0 },
  // Scenario when active cookie has an expired access token. Access token expiration is set
  // to 15s for these tests so we need to wait for 20s to make sure token expires.
  { description: 'when access token is expired', waitMs: 20000 },
];

apiTest.describe(
  `SAML authentication (${SAML_PROTOCOL}): IdP initiated login with active session`,
  { tag: ['@local-stateful-classic'] },
  () => {
    let existingSessionCookie: Cookie;

    apiTest.beforeEach(async ({ apiClient, config }) => {
      ({ cookie: existingSessionCookie } = await loginSPInitiated(apiClient, config, {
        username: SAML_USERNAME,
      }));
    });

    for (const { description, waitMs } of scenarios) {
      apiTest(
        `should renew session and redirect to the home page if login is for the same user ${description}`,
        async ({ apiClient, config }) => {
          await setTimeoutAsync(waitMs);

          await assertIdPInitiatedLoginRenewsSession(apiClient, config, existingSessionCookie);
        }
      );

      apiTest(
        `should create a new session and redirect to the \`overwritten_session\` if login is for another user ${description}`,
        async ({ apiClient, config }) => {
          await setTimeoutAsync(waitMs);

          await assertIdPInitiatedLoginOverwritesSession(apiClient, config, existingSessionCookie);
        }
      );
    }
  }
);
