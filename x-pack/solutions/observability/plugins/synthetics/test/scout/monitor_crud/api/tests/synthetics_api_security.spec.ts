/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import { expect } from '@kbn/scout-oblt/api';
import type { ApiClientFixture, KibanaRole } from '@kbn/scout-oblt';
import {
  syntheticsAppPublicRestApiRoutes,
  syntheticsAppRestApiRoutes,
} from '../../../../../server/routes';
import { SYNTHETICS_API_URLS as COMMON_API_URLS } from '../../../../../common/constants';
import { apiTest, mergeSyntheticsApiHeaders } from '../../../common/fixtures';

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

interface SweepRoute {
  method: Method;
  path: string;
  writeAccess: boolean;
  anyRequiredPrivileges?: string[];
}

const allRoutes: SweepRoute[] = syntheticsAppRestApiRoutes
  .concat(syntheticsAppPublicRestApiRoutes)
  .map((routeFn) => {
    const route = routeFn();
    return {
      method: route.method as Method,
      path: route.path,
      writeAccess: route.writeAccess ?? true,
      anyRequiredPrivileges: route.anyRequiredPrivileges,
    };
  });

/** The Kibana privilege tag the authz layer reports in the 403 message. */
const expectedBodyTag = (route: SweepRoute, readUser: boolean): string => {
  const { method, path, writeAccess } = route;
  const isPrivateLocationWrite =
    (method === 'POST' || method === 'DELETE' || method === 'PUT') &&
    path.includes('private_locations');

  if (isPrivateLocationWrite) {
    return readUser
      ? '[private-location-write,uptime-write]'
      : '[uptime-read,private-location-write,uptime-write]';
  }

  const isSecretConnectionWrite =
    (method === 'POST' || method === 'DELETE' || method === 'PUT') &&
    path.includes('secret_connection');

  if (isSecretConnectionWrite) {
    return readUser
      ? '[secret-connection-write,uptime-write]'
      : '[uptime-read,secret-connection-write,uptime-write]';
  }

  if (method === 'PUT' && path === COMMON_API_URLS.MONITOR_POLICY) {
    return readUser ? '[manage-monitor-policy]' : '[uptime-read,manage-monitor-policy]';
  }

  // Routes with an OR-set (e.g. run-test: `uptime-write` OR `monitor-run-manually`). A read
  // user is missing every OR member; a no-access user is additionally missing `uptime-read`.
  if (route.anyRequiredPrivileges?.length) {
    const anyPrivs = route.anyRequiredPrivileges.join(',');
    return readUser ? `[${anyPrivs}]` : `[uptime-read,${anyPrivs}]`;
  }

  if (method === 'GET') {
    // Diagnostics also requires the private-location manage privilege. Any other
    // GET that starts requiring write access fails this expected-tag check.
    if (path === COMMON_API_URLS.SYNTHETICS_DIAGNOSTICS) {
      return readUser
        ? '[private-location-write,uptime-write]'
        : '[uptime-read,private-location-write,uptime-write]';
    }
    // The affected-monitors scan decrypts every monitor, so it needs the secret connection privilege.
    if (path === `${COMMON_API_URLS.SECRET_CONNECTION}/_affected_monitors`) {
      return readUser ? '[secret-connection-write]' : '[uptime-read,secret-connection-write]';
    }
    return '[uptime-read]';
  }

  if (!writeAccess) {
    return '[uptime-read]';
  }
  return readUser ? '[uptime-write]' : '[uptime-read,uptime-write]';
};

const request = (
  apiClient: ApiClientFixture,
  method: Method,
  path: string,
  headers: Record<string, string>
) => {
  const options = { headers, body: {}, responseType: 'json' as const };
  switch (method) {
    case 'GET':
      return apiClient.get(path, { headers, responseType: 'json' });
    case 'POST':
      return apiClient.post(path, options);
    case 'PUT':
      return apiClient.put(path, options);
    case 'DELETE':
      return apiClient.delete(path, options);
  }
};

apiTest.describe('SyntheticsAPISecurity', { tag: ['@local-stateful-classic'] }, () => {
  let spaceId: string;
  let noAccessHeaders: Record<string, string>;
  let readHeaders: Record<string, string>;

  apiTest.beforeAll(async ({ requestAuth, kbnClient }) => {
    spaceId = `test-space-${uuidv4()}`;
    await kbnClient.spaces.create({ id: spaceId, name: `test-space-name ${uuidv4()}` });

    const noAccessRole: KibanaRole = {
      elasticsearch: { cluster: [] },
      kibana: [{ base: [], feature: { slo: ['all'] }, spaces: ['*'] }],
    };
    const readRole: KibanaRole = {
      elasticsearch: { cluster: [] },
      kibana: [{ base: [], feature: { uptime: ['read'], slo: ['all'] }, spaces: ['*'] }],
    };

    const { apiKeyHeader: noAccessKey } = await requestAuth.getApiKeyForCustomRole(noAccessRole);
    noAccessHeaders = mergeSyntheticsApiHeaders(noAccessKey);
    const { apiKeyHeader: readKey } = await requestAuth.getApiKeyForCustomRole(readRole);
    readHeaders = mergeSyntheticsApiHeaders(readKey);
  });

  apiTest.afterAll(async ({ kbnClient }) => {
    if (spaceId) {
      await kbnClient.spaces.delete(spaceId).catch(() => {});
    }
  });

  const verifyForbiddenMessage = (
    body: { message?: string },
    route: SweepRoute,
    readUser: boolean
  ) => {
    const message = body?.message ?? '';
    // Index-privilege failures surface a different message that the FTR
    // original also skips.
    if (message.includes('MissingIndicesPrivileges:')) {
      return;
    }
    expect(decodeURIComponent(message)).toBe(
      `API [${route.method} ${
        route.path
      }] is unauthorized for user, this action is granted by the Kibana privileges ${expectedBodyTag(
        route,
        readUser
      )}`
    );
  };

  apiTest('throws permissions errors for un-auth user', async ({ apiClient }) => {
    for (const route of allRoutes) {
      const res = await request(
        apiClient,
        route.method,
        `s/${spaceId}${route.path}`,
        noAccessHeaders
      );
      expect(res.statusCode).toBe(403);
      verifyForbiddenMessage(res.body as { message?: string }, route, false);
    }
  });

  apiTest('throws permissions errors for read user', async ({ apiClient }) => {
    for (const route of allRoutes) {
      // Skip pure read routes, but keep OR-set routes (e.g. run-test) — a read user
      // still lacks every OR member and should be rejected.
      if (!route.writeAccess && !route.anyRequiredPrivileges?.length) {
        continue;
      }
      const res = await request(apiClient, route.method, `s/${spaceId}${route.path}`, readHeaders);
      expect([200, 403, 500, 400, 404]).toContain(res.statusCode);
      if (res.statusCode === 403) {
        verifyForbiddenMessage(res.body as { message?: string }, route, true);
      }
    }
  });

  apiTest(
    'requires the Manage monitor policy privilege to update policy',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser({
        elasticsearch: { cluster: [] },
        kibana: [{ base: [], feature: { uptime: ['read'] }, spaces: [spaceId] }],
      });
      const res = await apiClient.put(`s/${spaceId}${COMMON_API_URLS.MONITOR_POLICY}`, {
        headers: mergeSyntheticsApiHeaders(cookieHeader),
        body: { minimumCheckIntervals: { icmp: 0, tcp: 0, http: 300, browser: 0 } },
        responseType: 'json',
      });

      expect(res).toHaveStatusCode(403);
      expect(res.body).toMatchObject({
        message: expect.stringContaining('[manage-monitor-policy]'),
      });
    }
  );
});
