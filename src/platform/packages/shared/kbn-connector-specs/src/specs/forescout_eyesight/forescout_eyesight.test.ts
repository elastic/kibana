/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { ForescoutEyesight } from './forescout_eyesight';

const BASE = 'https://forescout-em.example.com';
const HOSTS = [
  { hostId: 2130706433, ip: '10.0.1.20', mac: '005056a13c20' },
  { hostId: 2130706434, ip: '10.0.1.21', mac: '005056a13c21' },
  { hostId: 2130706435, ip: '10.0.1.30', mac: 'undefined' },
];
const HOST_FIELDS = [
  {
    name: 'is_logged_in',
    label: 'Logged On',
    description: 'A user is logged on.',
    type: 'boolean',
  },
  { name: 'va_netfunc', label: 'Network Function', description: '', type: 'string' },
  { name: 'nat', label: 'Device is NAT', description: 'Hides other devices', type: 'boolean' },
];

const mockClient = { get: jest.fn() };
const ctx = {
  client: mockClient,
  config: { url: BASE },
  log: { debug: jest.fn() },
} as unknown as ActionContext;

const { actions } = ForescoutEyesight;
const testConnection = async () => {
  if (!ForescoutEyesight.test) throw new Error('the connector has no test');
  return ForescoutEyesight.test.handler(ctx);
};
const run = async (name: string, input: Record<string, unknown> = {}) =>
  actions[name].handler(ctx, actions[name].input.parse(input));
const reply = (body: unknown) => ({ data: JSON.stringify(body) });
const httpError = (status: number, data = '') =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data },
  });
const rejectGet = (status: number, data = '') =>
  mockClient.get.mockImplementation(async (url: string) => {
    throw Object.assign(httpError(status, data), { config: { url } });
  });
const getCall = () => mockClient.get.mock.calls[0];

beforeEach(() => {
  jest.resetAllMocks();
});

describe('Forescout eyeSight connector', () => {
  it('exposes the four read-only agent tools', () => {
    expect(Object.keys(actions).sort()).toEqual([
      'getHost',
      'listHostFields',
      'listHosts',
      'listPolicies',
    ]);
    Object.values(actions).forEach((action) => {
      expect(action).toMatchObject({ isTool: true, scope: 'read' });
    });
    expect(ForescoutEyesight.metadata.supportedFeatureIds).toEqual(['agentBuilder', 'workflows']);
  });

  it('accepts only an https URL', () => {
    const { schema } = ForescoutEyesight;
    if (!schema) throw new Error('the connector has no config schema');
    expect(schema.safeParse({ url: BASE }).success).toBe(true);
    expect(schema.safeParse({ url: 'http://forescout-em.example.com' }).success).toBe(false);
    expect(schema.safeParse({ url: `${BASE}/${'a'.repeat(2048 - BASE.length)}` }).success).toBe(
      false
    );
  });

  it('accepts the server address only, without a path, query or fragment', () => {
    const { schema } = ForescoutEyesight;
    if (!schema) throw new Error('the connector has no config schema');
    expect(schema.safeParse({ url: `${BASE}/` }).success).toBe(true);
    expect(schema.safeParse({ url: `${BASE}:8443` }).success).toBe(true);
    expect(schema.safeParse({ url: `${BASE}/forescout` }).success).toBe(false);
    expect(schema.safeParse({ url: `${BASE}/?site=a` }).success).toBe(false);
    expect(schema.safeParse({ url: `${BASE}/#top` }).success).toBe(false);
  });

  it('tests the connection by reading the host-field index', async () => {
    mockClient.get.mockResolvedValue(reply({ hostFields: HOST_FIELDS }));

    await expect(testConnection()).resolves.toEqual({
      message: 'Connected to Forescout eyeSight (3 host fields read)',
    });
    expect(getCall()[0]).toBe(`${BASE}/api/hostfields`);
  });

  it('fails the connection test when the body has no host-field list', async () => {
    mockClient.get.mockResolvedValue(reply({ error: 'unexpected' }));

    await expect(testConnection()).rejects.toThrow('test: Forescout returned no hostFields list');
  });
});

describe('listHosts', () => {
  it('lists the hosts without their links and with no query parameters by default', async () => {
    mockClient.get.mockResolvedValue(
      reply({ hosts: HOSTS.map((item) => ({ ...item, links: [{ rel: 'self' }] })), links: [] })
    );

    await expect(run('listHosts')).resolves.toEqual({
      hosts: HOSTS,
      total: 3,
      returned: 3,
      truncated: false,
    });
    expect(getCall()[0]).toBe(`${BASE}/api/hosts`);
    expect(getCall()[1].params).toBeUndefined();
  });

  it('sends online, matchRuleId and each host-field filter as query parameters', async () => {
    mockClient.get.mockResolvedValue(reply({ hosts: [] }));

    await run('listHosts', {
      online: true,
      matchRuleId: ' 1888088576231977382 ',
      hostFieldFilters: { va_netfunc: 'Windows', nat: 'false' },
    });

    expect(getCall()[1].params).toEqual({
      va_netfunc: 'Windows',
      nat: 'false',
      online: 'true',
      matchRuleId: '1888088576231977382',
    });
  });

  it('sends online=false for offline hosts', async () => {
    mockClient.get.mockResolvedValue(reply({ hosts: [] }));

    await run('listHosts', { online: false });

    expect(getCall()[1].params).toEqual({ online: 'false' });
  });

  it('cuts the list to limit and reports the total and truncation', async () => {
    mockClient.get.mockResolvedValue(reply(HOSTS));

    await expect(run('listHosts', { limit: 2 })).resolves.toEqual({
      hosts: HOSTS.slice(0, 2),
      total: 3,
      returned: 2,
      truncated: true,
    });
  });

  it.each([
    [{ limit: 1001 }, 'Too big'],
    [{ limit: 0 }, 'Too small'],
    [{ matchRuleId: '12,13' }, 'matchRuleId must be a policy or rule id made of digits'],
    [{ hostFieldFilters: { online: 'true' } }, 'use the online and matchRuleId inputs instead'],
    [{ hostFieldFilters: { va_netfunc: '   ' } }, 'Too small'],
    [{ hostFieldFilters: { va_netfunc: 'x'.repeat(257) } }, 'Too big'],
    [
      {
        hostFieldFilters: Object.fromEntries(
          Array.from({ length: 21 }, (_, index) => [`field_${index}`, 'x'])
        ),
      },
      'at most 20 host-field filters',
    ],
  ])('rejects %j', (input, message) => {
    const result = actions.listHosts.input.safeParse(input);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].message).toContain(message);
  });

  it('accepts 20 host-field filters with values of 256 characters', () => {
    const hostFieldFilters = Object.fromEntries(
      Array.from({ length: 20 }, (_, index) => [`field_${index}`, 'x'.repeat(256)])
    );
    expect(actions.listHosts.input.safeParse({ hostFieldFilters }).success).toBe(true);
  });

  it('rethrows the 500 for an unknown host-field name unchanged', async () => {
    rejectGet(
      500,
      '{"code":500,"message":"The following host properties are invalid or not found: no_such_field"}'
    );

    await expect(
      run('listHosts', { hostFieldFilters: { no_such_field: 'x' } })
    ).rejects.toMatchObject({
      message: 'Request failed with status code 500',
      response: { status: 500 },
    });
  });
});

describe('getHost', () => {
  const host = { id: 2130706433, ip: '10.0.1.20', mac: '005056a13c20', fields: {} };

  it.each([
    [{ ip: '10.0.1.20' }, '/api/hosts/ip/10.0.1.20'],
    [{ mac: '005056a13c20' }, '/api/hosts/mac/005056a13c20'],
    [{ id: '2130706433' }, '/api/hosts/id/2130706433'],
  ])('reads %j from %s', async (input, path) => {
    mockClient.get.mockResolvedValue(reply({ host, links: [] }));

    await expect(run('getHost', input)).resolves.toEqual({ found: true, host });
    expect(getCall()[0]).toBe(`${BASE}${path}`);
  });

  it.each(['00:50:56:A1:3C:20', '00-50-56-a1-3c-20', '0050.56A1.3C20'])(
    'sends the MAC address %s as lower-case hex digits without separators',
    async (mac) => {
      mockClient.get.mockResolvedValue(reply({ host, links: [] }));

      await run('getHost', { mac });

      expect(getCall()[0]).toBe(`${BASE}/api/hosts/mac/005056a13c20`);
    }
  );

  it('returns found false when Forescout answers 404', async () => {
    rejectGet(404, 'Unable to find endpoint with IP address 10.9.9.9.');

    await expect(run('getHost', { ip: '10.9.9.9' })).resolves.toEqual({ found: false });
  });

  it('rethrows a 404 from the login request, never found false', async () => {
    const loginError = Object.assign(httpError(404), { config: { url: `${BASE}/api/login` } });
    mockClient.get.mockRejectedValue(loginError);

    await expect(run('getHost', { ip: '10.9.9.9' })).rejects.toBe(loginError);
  });

  it.each([400, 401, 403, 429, 500])('rethrows a %d unchanged, with its status', async (status) => {
    rejectGet(
      status,
      '{"message":"Unable to retrieve endpoint data by MAC address 001122334455."}'
    );

    await expect(run('getHost', { mac: '001122334455' })).rejects.toMatchObject({
      message: `Request failed with status code ${status}`,
      response: { status },
    });
  });

  it('rethrows a timeout unchanged, never found false', async () => {
    const timeout = Object.assign(new Error('timeout of 60000ms exceeded'), {
      code: 'ECONNABORTED',
    });
    mockClient.get.mockRejectedValue(timeout);

    await expect(run('getHost', { ip: '10.9.9.9' })).rejects.toBe(timeout);
  });

  it.each([
    [{}, 'getHost needs exactly one of ip, mac or id'],
    [{ ip: '10.0.1.20', id: '1' }, 'getHost needs exactly one of ip, mac or id'],
    [{ ip: '10.0.1.256' }, 'Invalid IPv4'],
    [{ mac: '..' }, 'mac must be a MAC address'],
    [{ mac: '%2e%2e' }, 'mac must be a MAC address'],
    [{ mac: 'abcd' }, 'mac must be a MAC address'],
    [{ mac: '00:50:56:a1:3c' }, 'mac must be a MAC address'],
    [{ id: '../1' }, 'id must be a Forescout object id made of digits'],
  ])('rejects %j', (input, message) => {
    const result = actions.getHost.input.safeParse(input);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].message).toContain(message);
  });
});

describe('listPolicies', () => {
  it('returns the policies with large rule ids kept as strings', async () => {
    mockClient.get.mockResolvedValue({
      data: '{"policies":[{"name":"Classification","rules":[{"ruleId":1888088576231977382,"name":"HVAC"}]}]}',
    });

    await expect(run('listPolicies')).resolves.toEqual({
      policies: [
        { name: 'Classification', rules: [{ ruleId: '1888088576231977382', name: 'HVAC' }] },
      ],
    });
    expect(getCall()[0]).toBe(`${BASE}/api/policies`);
  });
});

describe('listHostFields', () => {
  it('returns every host field without a search', async () => {
    mockClient.get.mockResolvedValue(reply({ hostFields: HOST_FIELDS }));

    await expect(run('listHostFields')).resolves.toEqual({
      hostFields: HOST_FIELDS,
      total: 3,
      matched: 3,
      returned: 3,
      truncated: false,
    });
  });

  it('cuts the matching fields to limit', async () => {
    mockClient.get.mockResolvedValue(reply({ hostFields: HOST_FIELDS }));

    await expect(run('listHostFields', { search: 'boolean', limit: 1 })).resolves.toEqual({
      hostFields: [HOST_FIELDS[0]],
      total: 3,
      matched: 2,
      returned: 1,
      truncated: true,
    });
    expect(actions.listHostFields.input.safeParse({ limit: 400 }).success).toBe(true);
    expect(actions.listHostFields.input.safeParse({ limit: 401 }).success).toBe(false);
    expect(actions.listHostFields.input.safeParse({ search: 'x'.repeat(256) }).success).toBe(true);
    expect(actions.listHostFields.input.safeParse({ search: 'x'.repeat(257) }).success).toBe(false);
  });

  it('keeps the fields whose name, label, description or type contains the term', async () => {
    mockClient.get.mockResolvedValue(reply({ hostFields: HOST_FIELDS }));

    await expect(run('listHostFields', { search: ' LOGGED ' })).resolves.toEqual({
      hostFields: [HOST_FIELDS[0]],
      total: 3,
      matched: 1,
      returned: 1,
      truncated: false,
    });
    await expect(run('listHostFields', { search: 'hides' })).resolves.toMatchObject({
      hostFields: [HOST_FIELDS[2]],
    });
  });

  it('returns an empty list when nothing matches', async () => {
    mockClient.get.mockResolvedValue(reply({ hostFields: HOST_FIELDS }));

    await expect(run('listHostFields', { search: 'zzz' })).resolves.toEqual({
      hostFields: [],
      total: 3,
      matched: 0,
      returned: 0,
      truncated: false,
    });
  });
});
