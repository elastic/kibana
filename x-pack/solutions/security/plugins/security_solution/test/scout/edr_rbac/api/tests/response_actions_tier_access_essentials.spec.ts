/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import { PUBLIC_API_HEADERS } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/api';

import type { endpoint_service_response_actions_constants_ResponseActionsApiCommandNames as ResponseActionsApiCommandNames } from '@kbn/security-solution-endpoint-common';
import { apiTest, responseActionRequests, tags } from '../fixtures';

/**
 * `unisolate` stays available on every tier so a host isolated before a downgrade can be released.
 * `runscript` and `cancel` were left out of the essentials checks when added (#202012, #230399).
 */
const OUTSIDE_DENIAL_CHECKS: readonly ResponseActionsApiCommandNames[] = [
  'unisolate',
  'runscript',
  'cancel',
];

/**
 * `admin` holds `application: '*'`, the case the tier gate exists for: a role whose Kibana
 * privileges grant everything must still be refused what the product tier does not include.
 */
const ROLES = ['endpoint_operations_analyst', 'admin'] as const;

// No host is enrolled under this id, so an allowed request stops before writing an action.
const endpointId = `scout-essentials-${uuidv4()}`;
const requests = responseActionRequests(endpointId);
const tierGatedRequests = requests.filter(
  ({ command }) => !OUTSIDE_DENIAL_CHECKS.includes(command)
);
const unisolateRequests = requests.filter(({ command }) => command === 'unisolate');

// One describe per role, each with its own setup, so failing to get one role's API key
// does not skip the other role's checks.
for (const role of ROLES) {
  apiTest.describe(
    `Response action APIs on Security Essentials with Endpoint Essentials as ${role}`,
    { tag: tags.serverless.security.essentials },
    () => {
      let authHeaders: Record<string, string> = {};

      apiTest.beforeAll(async ({ requestAuth }) => {
        const { apiKeyHeader } = await requestAuth.getApiKey(role);
        authHeaders = { ...PUBLIC_API_HEADERS, 'kbn-xsrf': 'scout', ...apiKeyHeader };
      });

      for (const { command, path, body, headers } of tierGatedRequests) {
        apiTest(`denies ${command}`, async ({ apiClient }) => {
          const response = await apiClient.post(path, {
            headers: { ...authHeaders, ...headers },
            body,
            responseType: 'json',
          });

          expect(response).toHaveStatusCode(403);
          expect(response.body.message).toBe('Endpoint authorization failure');
        });
      }

      for (const { path, body, headers } of unisolateRequests) {
        apiTest('releases a host past the authz check', async ({ apiClient }) => {
          const response = await apiClient.post(path, {
            headers: { ...authHeaders, ...headers },
            body,
            responseType: 'json',
          });

          // Raised by the actions client after authz passed: the id matches no enrolled host.
          expect(response).toHaveStatusCode(400);
          expect(response.body.message).toBe(
            'The host does not have Elastic Defend integration installed'
          );
        });
      }
    }
  );
}
