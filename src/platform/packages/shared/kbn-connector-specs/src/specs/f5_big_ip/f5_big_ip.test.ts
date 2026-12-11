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
import { JsonLoginTokenAuth } from '../../auth_types/json_login_token';
import { ctx, httpError, mockClient, ORIGIN, run } from './test_helpers';

const DEVICE_URL = `${ORIGIN}/mgmt/tm/cm/device`;
const DEVICE_PARAMS = {
  $select: 'name,hostname,version,build,platformId,marketingName,edition,failoverState',
};
const device = { name: 'bigip1', hostname: 'bigip1.example.com', version: '17.1.0.1' };

/** The secrets schema of a spec that uses json_login_token with these auth `defaults`. */
const normalize = (defaults: Record<string, unknown>) => {
  if (!JsonLoginTokenAuth.normalizeSchema) throw new Error('normalizeSchema is not defined');
  return JsonLoginTokenAuth.normalizeSchema(defaults);
};

const runTest = async () => {
  if (!F5BigIp.test) throw new Error('missing test handler');
  return F5BigIp.test.handler(ctx as ActionContext);
};

describe('F5 BIG-IP connector', () => {
  it('exposes the actions of the design, with only the reads and two reversible writes as tools', () => {
    const actions = F5BigIp.actions;
    expect(Object.keys(actions).sort()).toEqual([
      'addAsmIpException',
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
    ).toEqual(['addAsmIpException', 'createAddressList', 'enablePoolMember', 'unblockIp']);
    expect(F5BigIp.metadata.supportedFeatureIds).toEqual(['agentBuilder', 'workflows']);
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

  it('signs in through the json_login_token auth type at the BIG-IP login path', () => {
    expect(F5BigIp.auth?.types[0]).toMatchObject({
      type: 'json_login_token',
      isRecommended: true,
      defaults: {
        loginPath: '/mgmt/shared/authn/login',
        tokenHeader: 'X-F5-Auth-Token',
        loginProviderName: 'tmos',
      },
    });
  });

  it('accepts no other login path, token header or login provider in the secrets', () => {
    const { defaults } = F5BigIp.auth?.types[0] as { defaults: Record<string, unknown> };
    const schema = normalize(defaults);
    const secrets = { username: 'soc-user', password: 'secret' };

    expect(schema.parse(secrets)).toEqual({ ...secrets, ...defaults });
    expect(schema.safeParse({ ...secrets, tokenHeader: 'Cookie' }).success).toBe(false);
    expect(schema.safeParse({ ...secrets, loginPath: '/mgmt/other' }).success).toBe(false);
    expect(schema.safeParse({ ...secrets, loginProviderName: 'local' }).success).toBe(false);
  });

  it('sends each call to the management URL and does not sign in itself', async () => {
    mockClient.get.mockResolvedValueOnce({ data: { items: [device] } });
    const result = await run('getDeviceInfo', {});
    expect(mockClient.get).toHaveBeenCalledWith(DEVICE_URL, { params: DEVICE_PARAMS });
    expect(mockClient.post).not.toHaveBeenCalled();
    expect(result).toEqual({ items: [device] });
  });

  it('adds the BIG-IP message when a call fails', async () => {
    mockClient.get.mockRejectedValueOnce(
      httpError(404, {
        code: 404,
        message: '01020036:3: The requested Pool (/Common/x) was not found.',
      })
    );
    await expect(run('listPoolMembers', { pool: 'x' })).rejects.toThrow(
      'listPoolMembers failed: Request failed with status code 404: 01020036:3: The requested Pool (/Common/x) was not found.'
    );
  });

  it('keeps the status on the error and adds nothing for an HTML 401 page', async () => {
    const error = httpError(401, '<html>401 Unauthorized</html>');
    mockClient.get.mockRejectedValueOnce(error);
    await expect(run('getDeviceInfo', {})).rejects.toThrow(
      /^getDeviceInfo failed: Request failed with status code 401$/
    );
    expect(error.response.status).toBe(401);
  });

  it('adds the message of a refused sign-in, for example an expired password', async () => {
    mockClient.get.mockRejectedValueOnce(
      httpError(401, {
        message:
          'Authentication failed: Password expired. Update password via /mgmt/shared/authz/users.',
      })
    );
    await expect(run('getDeviceInfo', {})).rejects.toThrow(
      'getDeviceInfo failed: Request failed with status code 401: Authentication failed: Password expired.'
    );
  });

  it('sends a read that fails with a 4xx once, without a retry', async () => {
    mockClient.get.mockRejectedValueOnce(httpError(429));
    await expect(run('getDeviceInfo', {})).rejects.toThrow(
      'getDeviceInfo failed: Request failed with status code 429'
    );
    expect(mockClient.get).toHaveBeenCalledTimes(1);
  });

  it('sends a write that fails once, without a retry', async () => {
    mockClient.patch.mockRejectedValueOnce(httpError(503));
    await expect(run('blockIp', { name: 'blocklist', ip: '198.51.100.7' })).rejects.toThrow(
      'blockIp failed: Request failed with status code 503'
    );
    expect(mockClient.get).not.toHaveBeenCalled();
    expect(mockClient.patch).toHaveBeenCalledTimes(1);
  });

  describe('test', () => {
    it('reports the device it connected to', async () => {
      mockClient.get.mockResolvedValueOnce({ data: { items: [device] } });
      await expect(runTest()).resolves.toEqual({
        message: 'Connected to BIG-IP bigip1.example.com (version 17.1.0.1)',
      });
    });

    it('fails when the answer has no device', async () => {
      mockClient.get.mockResolvedValueOnce({ data: '<html>login</html>' });
      await expect(runTest()).rejects.toThrow('test failed: BIG-IP returned no device');
    });
  });
});
