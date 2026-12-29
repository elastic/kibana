/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { F5BigIp } from './f5_big_ip';
import { ctx, HEADERS, httpError, mockClient, ORIGIN, run, signIn, TOKEN } from './test_helpers';

const DEVICE_URL = `${ORIGIN}/mgmt/tm/cm/device`;
const DEVICE_PARAMS = {
  $select: 'name,hostname,version,build,platformId,marketingName,edition,failoverState',
};
const device = { name: 'bigip1', hostname: 'bigip1.example.com', version: '17.1.0.1' };

const runTest = async () => {
  if (!F5BigIp.test) throw new Error('missing test handler');
  return F5BigIp.test.handler(ctx as ActionContext);
};

describe('F5 BIG-IP connector', () => {
  it('exposes the actions of the design, with only the reads and two reversible writes as tools', () => {
    const actions = F5BigIp.actions;
    expect(Object.keys(actions).sort()).toEqual([
      'addAsmIpException',
      'applyAsmPolicy',
      'blockIp',
      'createAddressList',
      'disablePoolMember',
      'enablePoolMember',
      'getAddressList',
      'getDeviceInfo',
      'getPoolMemberStatus',
      'listAddressLists',
      'listAsmIpExceptions',
      'listAsmPolicies',
      'listFirewallRules',
      'listPoolMembers',
      'listPools',
      'unblockIp',
    ]);
    expect(
      Object.entries(actions)
        .filter(([, action]) => !action.isTool)
        .map(([name]) => name)
        .sort()
    ).toEqual([
      'addAsmIpException',
      'applyAsmPolicy',
      'createAddressList',
      'enablePoolMember',
      'unblockIp',
    ]);
    expect(F5BigIp.metadata.supportedFeatureIds).toEqual(['agentBuilder', 'workflows']);
  });

  it.each([
    ['listAddressLists', {}],
    ['listFirewallRules', { policy: 'edge' }],
    ['listPools', {}],
    ['listPoolMembers', { pool: 'web-pool' }],
    ['listAsmPolicies', {}],
    ['listAsmIpExceptions', { policyId: 'v5rFB_3hzD8yWTKNIPIT_g' }],
  ])('%s asks for a page of 100 items by default', async (name, input) => {
    signIn();
    mockClient.get.mockResolvedValueOnce({ data: { items: [] } });
    await run(name, input);
    expect(mockClient.get.mock.calls[0][1].params).toMatchObject({ $top: 100 });
  });

  it('accepts only an https management URL', () => {
    const schema = F5BigIp.schema;
    if (!schema) throw new Error('missing schema');
    expect(schema.safeParse({ url: 'https://bigip.example.com:8443' }).success).toBe(true);
    expect(schema.safeParse({ url: 'http://bigip.example.com' }).success).toBe(false);
    const urlOfLength = (n: number) => `https://${'a'.repeat(n - 12)}.com`;
    expect(schema.safeParse({ url: urlOfLength(2048) }).success).toBe(true);
    expect(schema.safeParse({ url: urlOfLength(2049) }).success).toBe(false);
  });

  it('recommends the basic with TLS authentication', () => {
    expect(F5BigIp.auth?.types[0]).toMatchObject({
      type: 'basic_with_tls',
      isRecommended: true,
    });
  });

  it('signs in, sends the token on the call and ends the token', async () => {
    signIn();
    mockClient.get.mockResolvedValueOnce({ data: { items: [device] } });
    const result = await run('getDeviceInfo', {});
    expect(mockClient.post).toHaveBeenCalledWith(
      `${ORIGIN}/mgmt/shared/authn/login`,
      { username: 'soc-user', password: 'secret', loginProviderName: 'tmos' },
      { maxRedirects: 0 }
    );
    expect(mockClient.get).toHaveBeenCalledWith(DEVICE_URL, { ...HEADERS, params: DEVICE_PARAMS });
    expect(mockClient.delete).toHaveBeenCalledWith(
      `${ORIGIN}/mgmt/shared/authz/tokens/${TOKEN}`,
      HEADERS
    );
    expect(result).toEqual({ items: [device] });
  });

  it('ends the token and adds the BIG-IP message when a call fails', async () => {
    signIn();
    mockClient.get.mockRejectedValueOnce(
      httpError(404, {
        code: 404,
        message: '01020036:3: The requested Pool (/Common/x) was not found.',
      })
    );
    await expect(run('listPoolMembers', { pool: 'x' })).rejects.toThrow(
      'listPoolMembers failed: Request failed with status code 404: 01020036:3: The requested Pool (/Common/x) was not found.'
    );
    expect(mockClient.delete).toHaveBeenCalledTimes(1);
  });

  it('keeps the status on the error and adds nothing for an HTML 401 page', async () => {
    signIn();
    const error = httpError(401, '<html>401 Unauthorized</html>');
    mockClient.get.mockRejectedValueOnce(error);
    await expect(run('getDeviceInfo', {})).rejects.toThrow(
      /^getDeviceInfo failed: Request failed with status code 401$/
    );
    expect(error.response.status).toBe(401);
  });

  it('surfaces the sign-in message, for example an expired password, and sends nothing else', async () => {
    mockClient.post.mockRejectedValueOnce(
      httpError(401, {
        message:
          'Authentication failed: Password expired. Update password via /mgmt/shared/authz/users.',
      })
    );
    await expect(run('getDeviceInfo', {})).rejects.toThrow(
      'getDeviceInfo failed: Request failed with status code 401: Authentication failed: Password expired.'
    );
    expect(mockClient.get).not.toHaveBeenCalled();
    expect(mockClient.delete).not.toHaveBeenCalled();
  });

  it('fails when the sign-in returns no token', async () => {
    mockClient.post.mockResolvedValueOnce({ data: { token: {} } });
    await expect(run('getDeviceInfo', {})).rejects.toThrow(
      'getDeviceInfo failed: BIG-IP sign-in returned no token'
    );
    expect(mockClient.get).not.toHaveBeenCalled();
  });

  it('fails on a redirected sign-in without following it or sending other calls', async () => {
    mockClient.post.mockRejectedValueOnce(httpError(307));
    await expect(run('getDeviceInfo', {})).rejects.toThrow(
      'getDeviceInfo failed: Request failed with status code 307'
    );
    expect(mockClient.post).toHaveBeenCalledTimes(1);
    expect(mockClient.post.mock.calls[0][2]).toEqual({ maxRedirects: 0 });
    expect(mockClient.get).not.toHaveBeenCalled();
  });

  it('sends a read that fails with a 4xx once, without a retry', async () => {
    signIn();
    mockClient.get.mockRejectedValueOnce(httpError(429));
    await expect(run('getDeviceInfo', {})).rejects.toThrow(
      'getDeviceInfo failed: Request failed with status code 429'
    );
    expect(mockClient.post).toHaveBeenCalledTimes(1);
    expect(mockClient.get).toHaveBeenCalledTimes(1);
    expect(mockClient.delete).toHaveBeenCalledTimes(1);
  });

  it('sends a write that fails once, without a retry', async () => {
    signIn();
    mockClient.patch.mockRejectedValueOnce(httpError(503));
    await expect(run('blockIp', { name: 'blocklist', ip: '198.51.100.7' })).rejects.toThrow(
      'blockIp failed: Request failed with status code 503'
    );
    expect(mockClient.get).not.toHaveBeenCalled();
    expect(mockClient.patch).toHaveBeenCalledTimes(1);
    expect(mockClient.delete).toHaveBeenCalledTimes(1);
  });

  it('returns the result when ending the token fails', async () => {
    signIn();
    mockClient.get.mockResolvedValueOnce({ data: { items: [device] } });
    mockClient.delete.mockRejectedValueOnce(httpError(500));
    await expect(run('getDeviceInfo', {})).resolves.toEqual({ items: [device] });
  });

  describe('with the connector session cache', () => {
    const sessionCache = { get: jest.fn(), set: jest.fn(), delete: jest.fn() };
    const cachedCtx = { ...ctx, sessionCache } as ActionContext;
    const runCached = async (name: string, input: Record<string, unknown>) => {
      const action = F5BigIp.actions[name];
      return action.handler(cachedCtx, action.input.parse(input));
    };

    it('uses the cached token without signing in or ending it', async () => {
      sessionCache.get.mockResolvedValueOnce(TOKEN);
      mockClient.get.mockResolvedValueOnce({ data: { items: [device] } });
      await expect(runCached('getDeviceInfo', {})).resolves.toEqual({ items: [device] });
      expect(mockClient.post).not.toHaveBeenCalled();
      expect(mockClient.get).toHaveBeenCalledWith(DEVICE_URL, {
        ...HEADERS,
        params: DEVICE_PARAMS,
      });
      expect(sessionCache.set).not.toHaveBeenCalled();
      expect(mockClient.delete).not.toHaveBeenCalled();
    });

    it('signs in when no token is cached, caches it for 15 minutes and keeps it', async () => {
      sessionCache.get.mockResolvedValueOnce(null);
      signIn();
      mockClient.get.mockResolvedValueOnce({ data: { items: [device] } });
      await runCached('getDeviceInfo', {});
      expect(mockClient.post).toHaveBeenCalledTimes(1);
      expect(sessionCache.set).toHaveBeenCalledWith(TOKEN, { expiresInSec: 900 });
      expect(mockClient.get).toHaveBeenCalledWith(DEVICE_URL, {
        ...HEADERS,
        params: DEVICE_PARAMS,
      });
      expect(mockClient.delete).not.toHaveBeenCalled();
    });

    it('drops the rejected token on a 401 and throws it as is', async () => {
      sessionCache.get.mockResolvedValueOnce(TOKEN);
      mockClient.get.mockRejectedValueOnce(httpError(401, '<html>401 Unauthorized</html>'));
      await expect(runCached('getDeviceInfo', {})).rejects.toThrow(
        /^getDeviceInfo failed: Request failed with status code 401$/
      );
      expect(sessionCache.delete).toHaveBeenCalledWith(TOKEN);
      expect(mockClient.post).not.toHaveBeenCalled();
      expect(mockClient.get).toHaveBeenCalledTimes(1);
    });

    it('drops the token on a 401 with another BIG-IP message', async () => {
      sessionCache.get.mockResolvedValueOnce(TOKEN);
      mockClient.get.mockRejectedValueOnce(
        httpError(401, { code: 401, message: 'X-F5-Auth-Token does not exist.' })
      );
      await expect(runCached('getDeviceInfo', {})).rejects.toThrow(
        'status code 401: X-F5-Auth-Token does not exist.'
      );
      expect(sessionCache.delete).toHaveBeenCalledWith(TOKEN);
    });

    it('keeps the token on a 401 for a role the account does not have', async () => {
      const message =
        'Authorization failed: user=https://localhost/mgmt/shared/authz/users/guest resource=/mgmt/tm/security/firewall/address-list/~Common~blocklist verb=PATCH';
      sessionCache.get.mockResolvedValueOnce(TOKEN);
      mockClient.patch.mockRejectedValueOnce(httpError(401, { code: 401, message }));
      await expect(runCached('blockIp', { name: 'blocklist', ip: '198.51.100.7' })).rejects.toThrow(
        `blockIp failed: Request failed with status code 401: ${message}`
      );
      expect(sessionCache.delete).not.toHaveBeenCalled();
      expect(mockClient.post).not.toHaveBeenCalled();
      expect(mockClient.patch).toHaveBeenCalledTimes(1);
    });

    it('keeps the token on other errors', async () => {
      sessionCache.get.mockResolvedValueOnce(TOKEN);
      mockClient.get.mockRejectedValueOnce(httpError(404));
      await expect(runCached('getDeviceInfo', {})).rejects.toThrow('status code 404');
      expect(sessionCache.delete).not.toHaveBeenCalled();
    });

    it('caches nothing when the sign-in is refused', async () => {
      sessionCache.get.mockResolvedValueOnce(null);
      mockClient.post.mockRejectedValueOnce(httpError(401));
      await expect(runCached('getDeviceInfo', {})).rejects.toThrow('status code 401');
      expect(sessionCache.set).not.toHaveBeenCalled();
      expect(sessionCache.delete).not.toHaveBeenCalled();
    });
  });

  describe('test', () => {
    it('reports the device it connected to', async () => {
      signIn();
      mockClient.get.mockResolvedValueOnce({ data: { items: [device] } });
      await expect(runTest()).resolves.toEqual({
        message: 'Connected to BIG-IP bigip1.example.com (version 17.1.0.1)',
      });
      expect(mockClient.delete).toHaveBeenCalledTimes(1);
    });

    it('fails when the answer has no device', async () => {
      signIn();
      mockClient.get.mockResolvedValueOnce({ data: '<html>login</html>' });
      await expect(runTest()).rejects.toThrow('test failed: BIG-IP returned no device');
    });
  });
});
