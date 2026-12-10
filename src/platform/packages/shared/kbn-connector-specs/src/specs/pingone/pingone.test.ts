/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { PingOne } from './pingone';
import { API, ctx, ENV_ID, httpError, mockClient } from './test_helpers';

const READ_TOOLS = [
  'getUser',
  'listUserSessions',
  'getUserGroups',
  'listMfaDevices',
  'searchAuditActivities',
];
const NOT_TOOLS = [
  'disableUser',
  'enableUser',
  'revokeUserSessions',
  'forcePasswordChange',
  'unlockUser',
  'addUserToGroup',
  'removeUserFromGroup',
  'deleteMfaDevice',
];

const authOverrides = () => {
  const [auth] = PingOne.auth?.types ?? [];
  return auth as unknown as {
    type: string;
    defaults: Record<string, unknown>;
    overrides: {
      fields: {
        tokenUrl: {
          safeParse: (v: string) => {
            success: boolean;
            error?: { issues: Array<{ message: string }> };
          };
        };
      };
    };
  };
};
const tokenUrl = (value: string) => authOverrides().overrides.fields.tokenUrl.safeParse(value);
const parseConfig = (config: Record<string, unknown>) => {
  return PingOne.schema?.safeParse(config);
};

describe('PingOne', () => {
  it('has the expected metadata and actions', () => {
    expect(PingOne.metadata).toMatchObject({
      id: '.pingone',
      displayName: 'PingOne',
      minimumLicense: 'enterprise',
    });
    expect(Object.keys(PingOne.actions).sort()).toEqual([...READ_TOOLS, ...NOT_TOOLS].sort());
    for (const name of READ_TOOLS)
      expect(PingOne.actions[name]).toMatchObject({ isTool: true, scope: 'read' });
    for (const name of NOT_TOOLS) expect(PingOne.actions[name].isTool).toBe(false);
  });

  it('authenticates with client credentials and HTTP Basic client auth', () => {
    expect(authOverrides()).toMatchObject({
      type: 'oauth_client_credentials',
      defaults: { tokenEndpointAuthMethod: 'client_secret_basic' },
    });
  });

  describe('region', () => {
    it('defaults to com and has no apiUrl field', () => {
      const parsed = parseConfig({ environmentId: ENV_ID });
      expect(parsed?.success).toBe(true);
      expect(parsed?.data).toEqual({ region: 'com', environmentId: ENV_ID });
    });

    it.each(['com', 'ca', 'eu', 'com.au', 'sg', 'asia'])('accepts %s', (region) => {
      expect(parseConfig({ region, environmentId: ENV_ID })?.success).toBe(true);
    });

    it('refuses an unknown region', () => {
      expect(parseConfig({ region: 'us', environmentId: ENV_ID })?.success).toBe(false);
    });

    it('refuses an environment ID that is not a UUID', () => {
      expect(parseConfig({ region: 'eu', environmentId: 'not-a-uuid' })?.success).toBe(false);
    });

    it('builds the API host from the region', async () => {
      mockClient.get.mockResolvedValueOnce({ data: {} });
      await PingOne.test?.handler({
        ...ctx,
        config: { region: 'com.au', environmentId: ENV_ID },
      } as never);
      expect(mockClient.get.mock.calls[0][0]).toBe(
        `https://api.pingone.com.au/v1/environments/${ENV_ID}/users`
      );
    });
  });

  describe('token URL', () => {
    it.each(['com', 'ca', 'eu', 'com.au', 'sg', 'asia'])('accepts the %s auth host', (code) => {
      expect(tokenUrl(`https://auth.pingone.${code}/${ENV_ID}/as/token`).success).toBe(true);
    });

    it.each([
      ['a foreign host', `https://auth.example.com/${ENV_ID}/as/token`],
      ['a look-alike host', `https://auth.pingone.com.evil.io/${ENV_ID}/as/token`],
      ['http', `http://auth.pingone.com/${ENV_ID}/as/token`],
      ['another path', `https://auth.pingone.com/${ENV_ID}/as/authorize`],
      ['a query', `https://auth.pingone.com/${ENV_ID}/as/token?x=1`],
      ['credentials', `https://user:pw@auth.pingone.com/${ENV_ID}/as/token`],
      ['an environment that is not a UUID', 'https://auth.pingone.com/env/as/token'],
    ])('refuses %s', (_name, value) => {
      const result = tokenUrl(value);
      expect(result.success).toBe(false);
      expect(result.error?.issues[0].message).toContain('The token URL must look like');
    });

    it.each(['abc', 'contract-emulator-tokenUrl', ''])(
      'refuses %j, which is not a URL, without throwing',
      (value) => {
        expect(() => tokenUrl(value)).not.toThrow();
        expect(tokenUrl(value).success).toBe(false);
      }
    );
  });

  describe('test connection', () => {
    it('reads one user of the environment', async () => {
      mockClient.get.mockResolvedValueOnce({ data: { _embedded: { users: [{ id: 'u' }] } } });
      const result = await PingOne.test?.handler(ctx);
      expect(mockClient.get).toHaveBeenCalledWith(`${API}/users`, { params: { limit: 1 } });
      expect(result).toMatchObject({ message: expect.stringContaining('1 user read') });
    });

    it('throws the platform error when the read fails', async () => {
      mockClient.get.mockRejectedValueOnce(httpError(401));
      await expect(PingOne.test?.handler(ctx)).rejects.toThrow('status code 401');
    });
  });
});
