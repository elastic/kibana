/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parseBanList } from './client';
import { StormshieldSns } from './stormshield_sns';
import { BAN_LIST_URL, envelope, httpError, mockCtx } from './test_helpers';

/** Runs an action the way the framework does: input through the schema, then the handler. */
const run = async (name: string, request: jest.Mock, input: unknown) => {
  const action = StormshieldSns.actions[name];
  return action.handler(mockCtx(request), action.input.parse(input));
};

const end = '2024-12-31T23:50:00Z';

describe('StormshieldSns', () => {
  it('declares who can run what', () => {
    const rows = Object.entries(StormshieldSns.actions).map(([name, action]) => [
      name,
      action.isTool,
      action.scope,
    ]);
    expect(rows).toEqual([
      ['listBannedIps', true, 'read'],
      ['getIpBanStatus', true, 'read'],
      ['banIp', false, 'destroy'],
      ['unbanIp', false, 'destroy'],
    ]);
    expect(StormshieldSns.metadata).toMatchObject({
      id: '.stormshield_sns',
      minimumLicense: 'enterprise',
      isTechnicalPreview: true,
      supportedFeatureIds: ['workflows', 'agentBuilder'],
    });
    expect(StormshieldSns.test?.enabled).toBe(true);
  });

  it.each([
    ['https://fw.example.com', true],
    ['https://fw.example.com:8443', true],
    ['http://fw.example.com', false],
    ['fw.example.com', false],
  ])('checks the firewall URL %s', (apiUrl, accepted) => {
    expect(StormshieldSns.schema?.safeParse({ apiUrl }).success).toBe(accepted);
  });

  it.each(['http://fw.example.com', 'fw.example.com'])('asks for https instead of %s', (apiUrl) => {
    const issues = StormshieldSns.schema?.safeParse({ apiUrl }).error?.issues;
    expect(issues?.map((issue) => issue.message)).toEqual(['Use an https:// URL.']);
  });

  it('bans one address for the given time', async () => {
    const request = jest.fn().mockResolvedValue({ status: 201, data: envelope('Entry added.') });
    const result = await run('banIp', request, { address: '2001:db8::10', durationSeconds: 300 });
    expect(request.mock.calls).toEqual([
      [
        {
          method: 'PUT',
          url: `${BAN_LIST_URL}/2001:db8::10`,
          data: { duration_s: 300 },
          maxRedirects: 0,
        },
      ],
    ]);
    expect(result).toEqual({ address: '2001:db8::10', durationSeconds: 300, banned: true });
  });

  it.each(['203.0.113.10', '203.0.113.20-203.0.113.30'])(
    'unbans %s without a body',
    async (address) => {
      const request = jest.fn().mockResolvedValue({ status: 204, data: '' });
      const result = await run('unbanIp', request, { address });
      expect(request.mock.calls).toEqual([
        [{ method: 'DELETE', url: `${BAN_LIST_URL}/${address}`, maxRedirects: 0 }],
      ]);
      expect(result).toEqual({ address, deleteAccepted: true });
    }
  );

  it.each([
    [
      'its own entry',
      '203.0.113.10',
      { dynamic: [{ ip: '203.0.113.10', duration_s: 60, end }], static: [] },
      true,
    ],
    [
      'a range around it',
      '203.0.113.25',
      {
        dynamic: [{ start_ip: '203.0.113.20', end_ip: '203.0.113.30', duration_s: 60, end }],
        static: [],
      },
      true,
    ],
    ['a permanent entry', '203.0.113.10', { dynamic: [], static: [{ ip: '203.0.113.10' }] }, true],
    [
      'the same IPv6 written differently',
      '2001:DB8:0::10',
      { dynamic: [{ ip: '2001:db8::10', duration_s: 60, end }], static: [] },
      true,
    ],
    ['empty lists', '203.0.113.10', { dynamic: [], static: [] }, false],
  ])('reads the ban status from %s', async (_label, address, value, banned) => {
    const request = jest.fn().mockResolvedValue({ status: 200, data: envelope(value) });
    const result = await run('getIpBanStatus', request, { address });
    expect(request.mock.calls).toEqual([
      [{ method: 'GET', url: `${BAN_LIST_URL}/${address}`, maxRedirects: 0 }],
    ]);
    expect(result).toEqual({ address, banned, ...parseBanList(value) });
  });

  it('reports ENOTFOUND as not banned and keeps any other 404 as an error', async () => {
    const notBanned = httpError(404, {
      success: false,
      result: { code: 'ENOTFOUND', message: 'The given address is not banned.' },
    });
    await expect(
      run('getIpBanStatus', jest.fn().mockRejectedValue(notBanned), { address: '203.0.113.10' })
    ).resolves.toEqual({ address: '203.0.113.10', banned: false, dynamic: [], static: [] });

    const noApi = httpError(404, '<html>Not found</html>');
    await expect(
      run('getIpBanStatus', jest.fn().mockRejectedValue(noApi), { address: '203.0.113.10' })
    ).rejects.toThrow(/404/);
  });

  it.each([
    ['getIpBanStatus', { address: '203.0.113.10' }],
    ['banIp', { address: '203.0.113.10', durationSeconds: 300 }],
  ])('fails %s when an HTML page is answered with status 200', async (name, input) => {
    const request = jest.fn().mockResolvedValue({ status: 200, data: '<html>Login</html>' });
    await expect(run(name, request, input)).rejects.toThrow(/not with an SNS API response/);
  });

  it('lists the bans, and tests the connection with the same read', async () => {
    const value = { dynamic: [{ ip: '203.0.113.10', duration_s: 60, end }], static: [] };
    const request = jest.fn().mockResolvedValue({ status: 200, data: envelope(value) });
    await expect(run('listBannedIps', request, {})).resolves.toEqual(parseBanList(value));
    await StormshieldSns.test?.handler(mockCtx(request));
    expect(request.mock.calls).toEqual([
      [{ method: 'GET', url: BAN_LIST_URL, maxRedirects: 0 }],
      [{ method: 'GET', url: BAN_LIST_URL, maxRedirects: 0 }],
    ]);
  });

  it('fails the connection test when the key is refused', async () => {
    const refused = httpError(401, {
      success: false,
      result: { code: 'EINVALIDKEY', message: 'Failed authentication' },
    });
    await expect(
      StormshieldSns.test?.handler(mockCtx(jest.fn().mockRejectedValue(refused)))
    ).rejects.toThrow(/EINVALIDKEY/);
  });
});
