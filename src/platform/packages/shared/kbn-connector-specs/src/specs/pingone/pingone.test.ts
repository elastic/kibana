/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { PingOne } from './pingone';
import {
  API,
  ctx,
  ctxWithConfig,
  ENV_ID,
  httpError,
  ok,
  request,
  resetMocksAroundEachTest,
  sent,
  vendorError,
} from './test_helpers';

resetMocksAroundEachTest();

const READ_TOOLS = [
  'getUser',
  'listUserSessions',
  'getUserGroups',
  'listMfaDevices',
  'searchAuditActivities',
];
const STATE_CHANGING: Array<[string, 'write' | 'destroy']> = [
  ['disableUser', 'destroy'],
  ['enableUser', 'destroy'],
  ['revokeUserSessions', 'destroy'],
  ['forcePasswordChange', 'destroy'],
  ['unlockUser', 'destroy'],
  ['addUserToGroup', 'write'],
  ['removeUserFromGroup', 'destroy'],
  ['deleteMfaDevice', 'destroy'],
];

describe('PingOne connector definition', () => {
  it('ships for Agent Builder only, under an enterprise license', () => {
    expect(PingOne.metadata).toMatchObject({
      id: '.pingone',
      displayName: 'PingOne',
      minimumLicense: 'enterprise',
      supportedFeatureIds: ['agentBuilder'],
    });
  });

  it('has exactly the twelve actions of the design', () => {
    expect(Object.keys(PingOne.actions).sort()).toEqual(
      [...READ_TOOLS, ...STATE_CHANGING.map(([name]) => name)].sort()
    );
  });

  it.each(READ_TOOLS)('exposes %s to agents as a read tool', (name) => {
    expect(PingOne.actions[name]).toMatchObject({ isTool: true, scope: 'read' });
  });

  it.each(STATE_CHANGING)('keeps %s away from agents with scope %s', (name, scope) => {
    expect(PingOne.actions[name]).toMatchObject({ isTool: false, scope });
  });

  it('describes every action', () => {
    for (const action of Object.values(PingOne.actions)) {
      expect(action.description?.length).toBeGreaterThan(40);
    }
  });

  it('authenticates with client credentials, HTTP Basic at the token endpoint and no scope field', () => {
    const [auth] = PingOne.auth?.types ?? [];
    expect(auth).toMatchObject({
      type: 'oauth_client_credentials',
      defaults: { tokenEndpointAuthMethod: 'client_secret_basic' },
      overrides: { meta: { scope: { hidden: true } } },
    });
  });

  it('keeps the test connector button enabled', () => {
    expect(PingOne.test?.enabled).toBe(true);
  });
});

describe('connector settings', () => {
  const parse = (config: Record<string, unknown>) => PingOne.schema?.safeParse(config);

  it('defaults to the North America API', () => {
    const result = parse({ environmentId: ENV_ID });
    expect(result?.success && result.data).toEqual({
      apiUrl: 'https://api.pingone.com',
      environmentId: ENV_ID,
    });
  });

  it.each([
    'https://api.pingone.com',
    'https://api.pingone.ca',
    'https://api.pingone.eu',
    'https://api.pingone.com.au',
    'https://api.pingone.sg',
    'https://api.pingone.asia',
    'http://localhost:9000',
  ])('accepts the API URL %s', (apiUrl) => {
    expect(parse({ apiUrl, environmentId: ENV_ID })?.success).toBe(true);
  });

  it.each([
    'http://api.pingone.com',
    'https://api.pingone.com/v1',
    'https://api.pingone.com?x=1',
    'https://user:pw@api.pingone.com',
    `https://api.pingone.com/v1/environments/${ENV_ID}`,
  ])('refuses the API URL %s', (apiUrl) => {
    expect(parse({ apiUrl, environmentId: ENV_ID })?.success).toBe(false);
  });

  it.each(['', 'production', `${ENV_ID}x`, '../x'])(
    'refuses the environment ID %p',
    (environmentId) => {
      expect(parse({ environmentId })?.success).toBe(false);
    }
  );

  it('trims a padded environment ID', () => {
    const result = parse({ environmentId: ` ${ENV_ID} ` });
    expect(result?.success && result.data.environmentId).toBe(ENV_ID);
  });
});

describe('test connection', () => {
  const runTest = (context = ctx) => {
    if (!PingOne.test) throw new Error('no test handler');
    return PingOne.test.handler(context);
  };

  it('reads one user of the configured environment', async () => {
    request.mockResolvedValueOnce(ok({ _embedded: { users: [{ id: 'u1' }] }, count: 9 }));
    await expect(runTest()).resolves.toEqual({
      message: `Connected to PingOne environment ${ENV_ID} (1 user read)`,
    });
    expect(sent()).toMatchObject({
      method: 'GET',
      url: `${API}/users`,
      params: { limit: 1 },
      maxRedirects: 0,
    });
  });

  it.each([[{}], ['<html>Sign on</html>'], [{ _embedded: { users: 'x' } }]])(
    'fails when the answer is not a PingOne user list (%p)',
    async (data) => {
      request.mockResolvedValueOnce(ok(data));
      await expect(runTest()).rejects.toThrow('did not return a user list');
    }
  );

  it('fails on a rejected token', async () => {
    request.mockRejectedValueOnce(httpError(401, vendorError('INVALID_TOKEN', 'Invalid token.')));
    await expect(runTest()).rejects.toThrow('rejected the access token (401)');
  });

  it('names dir:read:user when the role is missing', async () => {
    request.mockRejectedValueOnce(httpError(403, vendorError('ACCESS_FAILED', 'No access.')));
    await expect(runTest()).rejects.toThrow('needs dir:read:user');
  });

  it('refuses an environment ID that is not a UUID before any request', async () => {
    await expect(runTest(ctxWithConfig({ environmentId: 'prod' }))).rejects.toThrow(
      'environment ID must be a UUID'
    );
    expect(request).not.toHaveBeenCalled();
  });
});
