/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { withoutLinks } from './client';
import {
  API,
  GROUP_ID,
  OBJECT_ID,
  OTHER_DOMAIN,
  httpError,
  mockClient,
  ok,
  parse,
  run,
  sent,
} from './test_helpers';

const MEMBER_ID = '005056B9-1A2B-0ed3-0000-004294967555';

const group = (overrides: Record<string, unknown> = {}) => ({
  id: GROUP_ID,
  name: 'soar-blocklist',
  type: 'NetworkGroup',
  description: 'Blocked by SOAR',
  overridable: false,
  objects: [{ id: MEMBER_ID, type: 'Host', name: 'bad-host' }],
  literals: [{ type: 'Host', value: '198.51.100.7' }],
  links: { self: 'https://fmc.example.com/self' },
  metadata: { readOnly: { state: false } },
  ...overrides,
});

describe('getNetworkObject and getNetworkGroup', () => {
  it('reads an object from the collection of its type, without links', async () => {
    mockClient.request.mockResolvedValue(
      ok({
        id: OBJECT_ID,
        name: 'n',
        type: 'FQDN',
        value: 'bad.example',
        links: {},
      })
    );
    const result = await run('getNetworkObject', {
      objectType: 'fqdn',
      objectId: OBJECT_ID,
    });
    expect(sent()).toMatchObject({
      method: 'GET',
      url: `${API}/object/fqdns/${OBJECT_ID}`,
    });
    expect(result).toEqual({
      id: OBJECT_ID,
      name: 'n',
      type: 'FQDN',
      value: 'bad.example',
    });
  });

  it('returns the group as FMC returns it, without links', async () => {
    mockClient.request.mockResolvedValue(ok(group()));
    const result = await run('getNetworkGroup', {
      groupId: GROUP_ID,
      domainUUID: OTHER_DOMAIN,
    });
    expect(sent()).toMatchObject({
      method: 'GET',
      url: expect.stringContaining(`/domain/${OTHER_DOMAIN}/object/networkgroups/${GROUP_ID}`),
    });
    expect(result).toEqual({
      id: GROUP_ID,
      name: 'soar-blocklist',
      type: 'NetworkGroup',
      description: 'Blocked by SOAR',
      overridable: false,
      objects: [{ id: MEMBER_ID, type: 'Host', name: 'bad-host' }],
      literals: [{ type: 'Host', value: '198.51.100.7' }],
      metadata: { readOnly: { state: false } },
    });
  });

  it('throws a 404 with its status', async () => {
    mockClient.request.mockRejectedValue(httpError(404));
    await expect(run('getNetworkGroup', { groupId: GROUP_ID })).rejects.toMatchObject({
      response: { status: 404 },
    });
  });

  it('rejects an id that is not an FMC id', () => {
    expect(parse('getNetworkGroup', { groupId: '../networks' }).success).toBe(false);
  });
});

describe('createNetworkObject', () => {
  it('posts a host object to the hosts collection', async () => {
    mockClient.request.mockResolvedValue(
      ok({ id: OBJECT_ID, name: 'h', type: 'Host', value: '198.51.100.7' })
    );
    const result = await run('createNetworkObject', {
      objectType: 'host',
      name: 'h',
      value: '198.51.100.7',
      description: 'from SOAR',
      overridable: true,
    });
    expect(sent()).toMatchObject({
      method: 'POST',
      url: `${API}/object/hosts`,
      data: {
        type: 'Host',
        name: 'h',
        value: '198.51.100.7',
        description: 'from SOAR',
        overridable: true,
      },
    });
    expect(result).toEqual({
      id: OBJECT_ID,
      name: 'h',
      type: 'Host',
      value: '198.51.100.7',
    });
  });

  it('sends dnsResolution IPV4_AND_IPV6 for an fqdn when it is omitted', async () => {
    mockClient.request.mockResolvedValue(ok({ id: OBJECT_ID }));
    await run('createNetworkObject', {
      objectType: 'fqdn',
      name: 'd',
      value: 'bad.example',
    });
    expect(sent().data).toEqual({
      type: 'FQDN',
      name: 'd',
      value: 'bad.example',
      dnsResolution: 'IPV4_AND_IPV6',
    });
  });

  it('rejects dnsResolution for a type other than fqdn', () => {
    const result = parse('createNetworkObject', {
      objectType: 'network',
      name: 'n',
      value: '198.51.100.0/24',
      dnsResolution: 'IPV4_ONLY',
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].message).toBe(
      'dnsResolution is accepted only with objectType fqdn'
    );
  });

  it('throws the duplicate-name 400 of FMC and sends it once', async () => {
    mockClient.request.mockRejectedValue(
      httpError(400, { error: { messages: [{ description: 'duplicate' }] } })
    );
    await expect(
      run('createNetworkObject', {
        objectType: 'range',
        name: 'r',
        value: '198.51.100.1-198.51.100.9',
      })
    ).rejects.toMatchObject({ response: { status: 400 } });
    expect(mockClient.request).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['host', '198.51.100.0/24', 'value must be an IPv4 or IPv6 address for objectType host'],
    ['network', '198.51.100.7', 'value must be an IPv4 or IPv6 CIDR for objectType network'],
    [
      'range',
      '198.51.100.1-2001:db8::1',
      'value must be start-end with two addresses of the same family for objectType range',
    ],
    ['fqdn', 'bad example', 'value must be a domain name for objectType fqdn'],
    ['fqdn', '198.51.100.7', 'value must be a domain name for objectType fqdn'],
    ['fqdn', 'localhost', 'value must be a domain name for objectType fqdn'],
  ])('rejects a %s value in the wrong format (%s)', (objectType, value, message) => {
    const result = parse('createNetworkObject', {
      objectType,
      name: 'n',
      value,
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([expect.objectContaining({ path: ['value'], message })]);
  });

  it('accepts the FMC length limits and rejects one character more', () => {
    const input = (name: string, description: string) =>
      parse('createNetworkObject', {
        objectType: 'host',
        name,
        value: '198.51.100.7',
        description,
      });
    expect(input('n'.repeat(64), 'd'.repeat(1024)).success).toBe(true);
    expect(input('n'.repeat(65), 'd').error?.issues).toEqual([
      expect.objectContaining({ path: ['name'], code: 'too_big', maximum: 64 }),
    ]);
    expect(input('n', 'd'.repeat(1025)).error?.issues).toEqual([
      expect.objectContaining({
        path: ['description'],
        code: 'too_big',
        maximum: 1024,
      }),
    ]);
  });

  it('rejects an unknown input field', () => {
    expect(
      parse('createNetworkObject', {
        objectType: 'host',
        name: 'h',
        value: '198.51.100.7',
        extra: 1,
      }).success
    ).toBe(false);
  });
});

describe.each([
  ['addToNetworkGroup', 'add'],
  ['removeFromNetworkGroup', 'remove'],
])('%s', (name, change) => {
  it(`sends one PUT with action=${change} and only the object`, async () => {
    mockClient.request.mockResolvedValue(ok(group()));
    await run(name, {
      groupId: GROUP_ID,
      objectId: OBJECT_ID,
      objectType: 'Network',
    });
    expect(mockClient.request).toHaveBeenCalledTimes(1);
    expect(sent()).toEqual({
      method: 'PUT',
      url: `${API}/object/networkgroups/${GROUP_ID}`,
      params: { action: change },
      data: {
        id: GROUP_ID,
        type: 'NetworkGroup',
        objects: [{ id: OBJECT_ID, type: 'Network' }],
      },
    });
  });

  it('sends a CIDR literal as type Network and an address as type Host', async () => {
    mockClient.request.mockResolvedValue(ok(group()));
    await run(name, { groupId: GROUP_ID, literalValue: '203.0.113.0/24' });
    await run(name, { groupId: GROUP_ID, literalValue: ' 203.0.113.5 ' });
    await run(name, { groupId: GROUP_ID, literalValue: '2001:db8::/32' });
    await run(name, { groupId: GROUP_ID, literalValue: '2001:db8::7' });
    expect(mockClient.request.mock.calls.map(([config]) => config.data)).toEqual(
      [
        { type: 'Network', value: '203.0.113.0/24' },
        { type: 'Host', value: '203.0.113.5' },
        { type: 'Network', value: '2001:db8::/32' },
        { type: 'Host', value: '2001:db8::7' },
      ].map((literal) => ({
        id: GROUP_ID,
        type: 'NetworkGroup',
        literals: [literal],
      }))
    );
  });

  it('returns the group FMC returns, without links', async () => {
    mockClient.request.mockResolvedValue(ok(group()));
    const result = await run(name, {
      groupId: GROUP_ID,
      literalValue: '198.51.100.7',
    });
    expect(result).toEqual(withoutLinks(group()));
  });

  it('uses the domainUUID input', async () => {
    mockClient.request.mockResolvedValue(ok(group()));
    await run(name, {
      groupId: GROUP_ID,
      literalValue: '198.51.100.7',
      domainUUID: OTHER_DOMAIN,
    });
    expect(sent().url).toContain(`/domain/${OTHER_DOMAIN}/object/networkgroups/${GROUP_ID}`);
  });

  it.each([['203.0.113.1-203.0.113.9'], ['bad.example'], ['203.0.113.0/33']])(
    'rejects a literalValue that is not an address or CIDR (%s)',
    (literalValue) => {
      expect(parse(name, { groupId: GROUP_ID, literalValue }).error?.issues).toEqual([
        expect.objectContaining({
          path: ['literalValue'],
          message: 'literalValue must be an IPv4 or IPv6 address or CIDR',
        }),
      ]);
    }
  );

  it('requires exactly one of objectId or literalValue, and objectType with objectId', () => {
    expect(parse(name, { groupId: GROUP_ID }).error?.issues[0].message).toBe(
      'Give exactly one of objectId or literalValue'
    );
    expect(parse(name, { groupId: GROUP_ID, objectId: OBJECT_ID }).error?.issues[0].message).toBe(
      'objectType is required with objectId and used only with objectId'
    );
    expect(
      parse(name, {
        groupId: GROUP_ID,
        literalValue: '198.51.100.7',
        objectType: 'Host',
      }).error?.issues[0].message
    ).toBe('objectType is required with objectId and used only with objectId');
    expect(parse(name, { groupId: GROUP_ID, literalValue: 'x'.repeat(65) }).success).toBe(false);
  });

  it('throws a failed write with its status and the FMC description, and sends it once', async () => {
    mockClient.request.mockRejectedValue(
      httpError(400, {
        error: { messages: [{ description: 'Invalid member.' }] },
      })
    );
    await expect(
      run(name, { groupId: GROUP_ID, literalValue: '198.51.100.7' })
    ).rejects.toMatchObject({
      message: `Cisco FMC ${name} failed (status 400: Invalid member.): Request failed with status code 400`,
      response: { status: 400 },
    });
    expect(mockClient.request).toHaveBeenCalledTimes(1);
  });
});
