/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { omit } from 'lodash';
import { StormshieldSmc } from './stormshield_smc';
import { API_URL, answer, httpError, mockCtx } from './test_helpers';

/** Runs an action the way the framework does: input through the schema, then the handler. */
const run = async (name: string, request: jest.Mock, input: unknown) => {
  const action = StormshieldSmc.actions[name];
  return action.handler(mockCtx(request), action.input.parse(input));
};

/** The arguments of a read request. */
const get = (path: string) => [{ method: 'GET', url: `${API_URL}${path}`, maxRedirects: 0 }];

const FIREWALLS = [
  {
    uuid: 'a23e0871-a76c-423f-a9bf-1f31f6618719',
    name: 'fw-paris',
    status: 'Operational',
    ipAddress: '192.0.2.1',
    version: '5.1.5',
    model: 'SN-S-Series-320',
    serial: 'SNS320A0000001',
    ha: false,
    confRevision: '00041',
    lastActivity: '2026-12-26T10:00:00.000Z',
    comment: 'Head office',
    rulesCount: 120,
    license: { industrial: '2027-01-01T00:00:00.000Z' },
  },
  { uuid: 'c3d8c204-bd2b-4ffe-9686-bb3443a07c5c', name: 'fw-lyon', status: 'Disconnected' },
];

const HOST_UUID = '93a6a0a3-aa28-4a71-b6b1-59f956057780';
const SETTINGS = { resolve: 'static', deployment: 'all' };
const OBJECTS = {
  hosts: [
    {
      uuid: HOST_UUID,
      name: 'blocked-203.0.113.10',
      ip: '203.0.113.10',
      comment: 'Alert 42',
      ...SETTINGS,
    },
    { uuid: '2', name: 'Mail-Server', ip: '192.0.2.25', ipV6: '2001:db8::25', ...SETTINGS },
  ],
  groups: [
    {
      uuid: '3',
      name: 'soc-blocklist',
      elements: [{ uuid: HOST_UUID, name: 'blocked-203.0.113.10' }],
    },
  ],
};

const GROUP = { uuid: '3', name: 'soc-blocklist' };
const RULES = [
  { uuid: '10', separator: true, comment: 'Blocks' },
  { uuid: '11', enabled: true, action: 'block', name: 'Block sources', fromSrc: [GROUP] },
  { uuid: '12', enabled: true, action: 'pass', name: 'Web', toDest: [{ uuid: '2', name: 'web' }] },
  { uuid: '13', enabled: true, action: 'block', name: 'Block destinations', toDest: [GROUP] },
];
const RULE_UUID = '15fa884e-5498-49c7-8f96-fc6b971103f7';

describe('StormshieldSmc', () => {
  it('lets agents read and keeps every change for workflows', () => {
    const rows = Object.entries(StormshieldSmc.actions).map(([name, action]) => [
      name,
      action.isTool,
      action.scope,
    ]);
    expect(rows).toEqual([
      ['listFirewalls', true, 'read'],
      ['getFirewall', true, 'read'],
      ['listObjects', true, 'read'],
      ['createHost', false, 'write'],
      ['addGroupMembers', false, 'destroy'],
      ['removeGroupMembers', false, 'destroy'],
      ['listFolders', true, 'read'],
      ['listFilterRules', true, 'read'],
      ['createFilterRule', false, 'write'],
      ['deleteFilterRule', false, 'destroy'],
      ['deployConfiguration', false, 'destroy'],
      ['getDeploymentStatus', true, 'read'],
    ]);
    expect(StormshieldSmc.metadata).toMatchObject({
      id: '.stormshield_smc',
      minimumLicense: 'enterprise',
      isTechnicalPreview: true,
      supportedFeatureIds: ['workflows', 'agentBuilder'],
    });
  });

  it('asks for an https URL', () => {
    const check = (apiUrl: string) =>
      StormshieldSmc.schema?.safeParse({ apiUrl }).error?.issues.map(({ message }) => message);
    expect(check('https://smc.example.com:8443')).toBeUndefined();
    expect(check('http://smc.example.com')).toEqual(['Use an https:// URL.']);
    expect(check('smc.example.com')).toEqual(['Use an https:// URL.']);
    expect(StormshieldSmc.validateUrls).toEqual({ fields: ['apiUrl'] });
  });

  it('lists the firewalls with the fields that identify them', async () => {
    const request = jest.fn().mockResolvedValue(answer(FIREWALLS));
    await expect(run('listFirewalls', request, { limit: 1 })).resolves.toEqual({
      total: 2,
      truncated: true,
      items: [omit(FIREWALLS[0], ['rulesCount', 'license'])],
    });
    expect(request.mock.calls).toEqual([get('/firewalls')]);
  });

  it.each([
    ['the next page', { limit: 1, offset: 1 }, 2],
    ['only the firewalls with a status', { status: 'Disconnected' }, 1],
  ])('lists %s', async (_label, input, total) => {
    const request = jest.fn().mockResolvedValue(answer(FIREWALLS));
    const result = await run('listFirewalls', request, input);
    expect(result).toMatchObject({ total, truncated: false, items: [{ name: 'fw-lyon' }] });
  });

  it('gets a firewall by name, in one path segment', async () => {
    const request = jest.fn().mockResolvedValue(answer(FIREWALLS[0]));
    await expect(run('getFirewall', request, { name: 'a/../b c?d' })).resolves.toEqual(
      FIREWALLS[0]
    );
    expect(request.mock.calls).toEqual([get('/firewalls/byname/a%2F..%2Fb%20c%3Fd')]);
  });

  it.each([
    ['every host', { objectType: 'hosts' }, OBJECTS.hosts],
    ['an address', { objectType: 'hosts', search: '203.0.113.10' }, [OBJECTS.hosts[0]]],
    ['a name in another case', { objectType: 'hosts', search: 'MAIL' }, [OBJECTS.hosts[1]]],
    ['a comment', { objectType: 'hosts', search: 'alert 42' }, [OBJECTS.hosts[0]]],
    ['a UUID', { objectType: 'hosts', search: '93a6a0a3' }, [OBJECTS.hosts[0]]],
    ['no host from a setting', { objectType: 'hosts', search: 'static' }, []],
    ['a group with its members', { objectType: 'groups', search: 'soc' }, OBJECTS.groups],
    ['no group from a member', { objectType: 'groups', search: '203.0.113.10' }, []],
    ['a type that SMC leaves out', { objectType: 'ranges' }, []],
  ])('lists %s', async (_label, input, items) => {
    const request = jest.fn().mockResolvedValue(answer(OBJECTS));
    await expect(run('listObjects', request, input)).resolves.toEqual({
      total: items.length,
      truncated: false,
      items,
    });
    expect(request.mock.calls).toEqual([get('/objects')]);
  });

  it('returns the next page of objects', async () => {
    const request = jest.fn().mockResolvedValue(answer(OBJECTS));
    await expect(
      run('listObjects', request, { objectType: 'hosts', limit: 1, offset: 1 })
    ).resolves.toEqual({ total: 2, truncated: false, items: [OBJECTS.hosts[1]] });
  });

  it.each([
    ['203.0.113.10', { ip: '203.0.113.10' }],
    ['2001:db8::10', { ipV6: '2001:db8::10' }],
  ])('creates a static host for %s', async (address, fields) => {
    const created = { uuid: '4', name: 'blocked', ...fields };
    const request = jest.fn().mockResolvedValue(answer(created));
    await expect(
      run('createHost', request, { name: 'blocked', address, comment: 'Alert 42' })
    ).resolves.toEqual(created);
    expect(request.mock.calls).toEqual([
      [
        {
          method: 'POST',
          url: `${API_URL}/objects/hosts`,
          data: { name: 'blocked', ...fields, resolve: 'static', comment: 'Alert 42' },
          maxRedirects: 0,
        },
      ],
    ]);
  });

  it.each([
    ['addGroupMembers', 'POST'],
    ['removeGroupMembers', 'DELETE'],
  ])('%s sends only the members to change', async (name, method) => {
    const request = jest.fn().mockResolvedValue(answer(OBJECTS.groups[0]));
    await expect(
      run(name, request, { group: 'soc%blocklist', members: ['host-a', 'host-b'] })
    ).resolves.toEqual(OBJECTS.groups[0]);
    expect(request.mock.calls).toEqual([
      [
        {
          method,
          url: `${API_URL}/objects/groups/soc%25blocklist/members`,
          data: { elements: [{ name: 'host-a' }, { name: 'host-b' }] },
          maxRedirects: 0,
        },
      ],
    ]);
  });

  it('lists the folders with their firewalls', async () => {
    const root = { uuid: '6', name: 'MySMC', firewalls: [] };
    const parentFolder = { uuid: '6', name: 'MySMC' };
    const paris = {
      uuid: '7',
      name: 'Paris',
      parentFolder,
      firewalls: [{ uuid: '5', name: 'fw' }],
    };
    const request = jest.fn().mockResolvedValue(answer([root, paris]));
    await expect(run('listFolders', request, { limit: 1, offset: 1 })).resolves.toEqual({
      total: 2,
      truncated: false,
      items: [paris],
    });
    expect(request.mock.calls).toEqual([get('/folders')]);
  });

  it('lists the rules of a firewall in order', async () => {
    const request = jest.fn().mockResolvedValue(answer(RULES));
    await expect(
      run('listFilterRules', request, { ownerType: 'firewall', owner: 'fw/paris', limit: 2 })
    ).resolves.toEqual({
      total: 4,
      truncated: true,
      items: [
        { index: 1, ...RULES[0] },
        { index: 2, ...RULES[1] },
      ],
    });
    expect(request.mock.calls).toEqual([get('/firewalls/fw%2Fparis/filter-policy')]);
  });

  it('lists the high priority rules of a folder before the low priority ones', async () => {
    const policy = { lowPriority: [RULES[2]], highPriority: [RULES[1], RULES[3]] };
    const request = jest.fn().mockResolvedValue(answer(policy));
    await expect(
      run('listFilterRules', request, { ownerType: 'folder', owner: 'MySMC' })
    ).resolves.toEqual({
      total: 3,
      truncated: false,
      items: [
        { index: 1, priority: 'high', ...RULES[1] },
        { index: 2, priority: 'high', ...RULES[3] },
        { index: 3, priority: 'low', ...RULES[2] },
      ],
    });
    expect(request.mock.calls).toEqual([get('/folders/MySMC/filter-policy')]);
  });

  it.each([
    ['a name in another case', 'SOC-Blocklist', [2, 4]],
    ['a UUID', '3', [2, 4]],
    ['a part of a name', 'soc', []],
  ])('finds the rules that use an object from %s', async (_label, object, places) => {
    const request = jest.fn().mockResolvedValue(answer(RULES));
    const input = { ownerType: 'firewall', owner: 'fw-paris', object };
    const { total, items } = (await run('listFilterRules', request, input)) as {
      total: number;
      items: Array<{ index: number }>;
    };
    expect(total).toBe(places.length);
    expect(items.map(({ index }) => index)).toEqual(places);
  });

  it.each(['folder', 'firewall'])(
    'fails when SMC leaves out the policy of a %s, which is not an empty policy',
    async (ownerType) => {
      const request = jest.fn().mockResolvedValue(answer());
      await expect(run('listFilterRules', request, { ownerType, owner: 'MySMC' })).rejects.toThrow(
        TypeError
      );
    }
  );

  it('creates an enabled rule at the given place of a folder', async () => {
    const request = jest.fn().mockResolvedValue(answer(RULES[1]));
    await expect(
      run('createFilterRule', request, {
        ownerType: 'folder',
        owner: 'Head office',
        name: 'Block sources',
        action: 'block',
        sources: [GROUP],
        position: 'first',
        priority: 'high',
        logLevel: 'log',
        comment: 'Alert 42',
      })
    ).resolves.toEqual(RULES[1]);
    expect(request.mock.calls).toEqual([
      [
        {
          method: 'POST',
          url: `${API_URL}/folders/Head%20office/filter-policy/rules`,
          params: { position: 'first', priority: 'high' },
          data: {
            enabled: true,
            action: 'block',
            name: 'Block sources',
            fromSrc: [GROUP],
            logLevel: 'log',
            comment: 'Alert 42',
          },
          maxRedirects: 0,
        },
      ],
    ]);
  });

  it('creates a disabled rule on a firewall and leaves its place to SMC', async () => {
    const request = jest.fn().mockResolvedValue(answer());
    await expect(
      run('createFilterRule', request, {
        ownerType: 'firewall',
        owner: 'fw-paris',
        name: 'Block destinations',
        action: 'reset',
        destinations: [GROUP],
        enabled: false,
      })
    ).resolves.toEqual({});
    expect(request.mock.calls).toEqual([
      [
        {
          method: 'POST',
          url: `${API_URL}/firewalls/fw-paris/filter-policy/rules`,
          params: {},
          data: { enabled: false, action: 'reset', name: 'Block destinations', toDest: [GROUP] },
          maxRedirects: 0,
        },
      ],
    ]);
  });

  it('deletes a rule by its UUID', async () => {
    const request = jest.fn().mockResolvedValue(answer());
    await expect(run('deleteFilterRule', request, { uuid: RULE_UUID })).resolves.toEqual({});
    expect(request.mock.calls).toEqual([
      [{ method: 'DELETE', url: `${API_URL}/rules/${RULE_UUID}`, maxRedirects: 0 }],
    ]);
  });

  it('deploys to the given firewalls only', async () => {
    const request = jest.fn().mockResolvedValue(answer({ revision: '00042' }));
    await expect(
      run('deployConfiguration', request, { firewalls: ['fw-paris'], comment: 'Alert 42' })
    ).resolves.toEqual({ revision: '00042' });
    expect(request.mock.calls).toEqual([
      [
        {
          method: 'POST',
          url: `${API_URL}/deployment`,
          data: { firewalls: ['fw-paris'], comment: 'Alert 42' },
          maxRedirects: 0,
        },
      ],
    ]);
  });

  it('returns the deployment status as SMC gives it', async () => {
    const progress = {
      user: 'soc',
      comment: 'Alert 42',
      summary: { total: 1, ongoing: 0, success: 1 },
      firewalls: [{ uuid: '5', name: 'fw-paris', state: 'success', revision: '00042' }],
    };
    const request = jest.fn().mockResolvedValue(answer(progress));
    await expect(run('getDeploymentStatus', request, {})).resolves.toEqual(progress);
    expect(request.mock.calls).toEqual([get('/deployment')]);
  });

  it('tests the connection with one small read', async () => {
    const request = jest.fn().mockResolvedValue(answer([{ uuid: '6', name: 'MySMC' }]));
    await StormshieldSmc.test?.handler(mockCtx(request));
    expect(request.mock.calls).toEqual([get('/folders')]);
  });

  it('fails the connection test when the key is refused', async () => {
    const refused = httpError(401, { success: false, errors: [{ message: 'Invalid API key' }] });
    await expect(
      StormshieldSmc.test?.handler(mockCtx(jest.fn().mockRejectedValue(refused)))
    ).rejects.toThrow('Request failed with status code 401: Invalid API key');
  });
});
