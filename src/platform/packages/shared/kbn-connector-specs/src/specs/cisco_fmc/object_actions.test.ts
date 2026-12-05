/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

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
      ok({ id: OBJECT_ID, name: 'n', type: 'FQDN', value: 'bad.example', links: {} })
    );
    const result = await run('getNetworkObject', { objectType: 'fqdn', objectId: OBJECT_ID });
    expect(sent()).toMatchObject({ method: 'GET', url: `${API}/object/fqdns/${OBJECT_ID}` });
    expect(result).toEqual({ id: OBJECT_ID, name: 'n', type: 'FQDN', value: 'bad.example' });
  });

  it('returns the members of a group', async () => {
    mockClient.request.mockResolvedValue(ok(group()));
    const result = await run('getNetworkGroup', { groupId: GROUP_ID, domainUUID: OTHER_DOMAIN });
    expect(sent().url).toContain(`/domain/${OTHER_DOMAIN}/object/networkgroups/${GROUP_ID}`);
    expect(result).toEqual({
      id: GROUP_ID,
      name: 'soar-blocklist',
      objects: [{ id: MEMBER_ID, type: 'Host', name: 'bad-host' }],
      literals: [{ type: 'Host', value: '198.51.100.7' }],
      description: 'Blocked by SOAR',
      overridable: false,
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
    expect(result).toEqual({ id: OBJECT_ID, name: 'h', type: 'Host', value: '198.51.100.7' });
  });

  it('sends dnsResolution IPV4_AND_IPV6 for an fqdn when it is omitted', async () => {
    mockClient.request.mockResolvedValue(ok({ id: OBJECT_ID }));
    await run('createNetworkObject', { objectType: 'fqdn', name: 'd', value: 'bad.example' });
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
    const result = parse('createNetworkObject', { objectType, name: 'n', value });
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
      expect.objectContaining({ path: ['description'], code: 'too_big', maximum: 1024 }),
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

describe('addToNetworkGroup', () => {
  it('writes the whole group back with the new object', async () => {
    mockClient.request.mockResolvedValueOnce(ok(group())).mockResolvedValueOnce(ok(group()));
    await run('addToNetworkGroup', {
      groupId: GROUP_ID,
      objectId: OBJECT_ID,
      objectType: 'Network',
    });
    expect(sent(1)).toMatchObject({
      method: 'PUT',
      url: `${API}/object/networkgroups/${GROUP_ID}`,
      data: {
        id: GROUP_ID,
        name: 'soar-blocklist',
        type: 'NetworkGroup',
        objects: [
          { id: MEMBER_ID, type: 'Host' },
          { id: OBJECT_ID, type: 'Network' },
        ],
        literals: [{ type: 'Host', value: '198.51.100.7' }],
        description: 'Blocked by SOAR',
        overridable: false,
      },
    });
    expect(sent(1).data).not.toHaveProperty('links');
    expect(sent(1).data).not.toHaveProperty('metadata');
  });

  it('returns the members FMC wrote and does not read the group again', async () => {
    const written = [
      { id: MEMBER_ID, type: 'Host', name: 'bad-host' },
      { id: OBJECT_ID, type: 'Network', name: 'new-net' },
    ];
    mockClient.request
      .mockResolvedValueOnce(ok(group()))
      .mockResolvedValueOnce(ok(group({ objects: written })));
    const result = await run('addToNetworkGroup', {
      groupId: GROUP_ID,
      objectId: OBJECT_ID,
      objectType: 'Network',
    });
    expect(mockClient.request).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ objects: written, alreadyMember: false });
  });

  it('adds a CIDR literal as type Network and an address as type Host', async () => {
    mockClient.request.mockResolvedValue(ok(group({ literals: undefined })));
    await run('addToNetworkGroup', { groupId: GROUP_ID, literalValue: '203.0.113.0/24' });
    expect(sent(1).data.literals).toEqual([{ type: 'Network', value: '203.0.113.0/24' }]);
    await run('addToNetworkGroup', { groupId: GROUP_ID, literalValue: ' 203.0.113.5 ' });
    expect(sent(3).data.literals).toEqual([{ type: 'Host', value: '203.0.113.5' }]);
    await run('addToNetworkGroup', { groupId: GROUP_ID, literalValue: '2001:db8::/32' });
    expect(sent(5).data.literals).toEqual([{ type: 'Network', value: '2001:db8::/32' }]);
    await run('addToNetworkGroup', { groupId: GROUP_ID, literalValue: '2001:db8::7' });
    expect(sent(7).data.literals).toEqual([{ type: 'Host', value: '2001:db8::7' }]);
  });

  it.each([['203.0.113.1-203.0.113.9'], ['bad.example'], ['203.0.113.0/33']])(
    'rejects a literalValue that is not an address or CIDR (%s)',
    (literalValue) => {
      for (const name of ['addToNetworkGroup', 'removeFromNetworkGroup']) {
        expect(parse(name, { groupId: GROUP_ID, literalValue }).error?.issues).toEqual([
          expect.objectContaining({
            path: ['literalValue'],
            message: 'literalValue must be an IPv4 or IPv6 address or CIDR',
          }),
        ]);
      }
    }
  );

  it.each([
    ['198.51.100.7/32', '198.51.100.7'],
    ['198.51.100.7', '198.51.100.7/32'],
    ['2001:db8::7/128', '2001:DB8:0:0:0:0:0:7'],
  ])(
    'treats the stored literal %s and the input %s as one member',
    async (stored, literalValue) => {
      mockClient.request.mockResolvedValue(
        ok(group({ literals: [{ type: 'Host', value: stored }] }))
      );
      const result = await run('addToNetworkGroup', { groupId: GROUP_ID, literalValue });
      expect(mockClient.request).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({ alreadyMember: true });
    }
  );

  it('adds the same address with another prefix as a new literal', async () => {
    mockClient.request.mockResolvedValue(ok(group()));
    await run('addToNetworkGroup', { groupId: GROUP_ID, literalValue: '198.51.100.7/31' });
    expect(sent(1).data.literals).toEqual([
      { type: 'Host', value: '198.51.100.7' },
      { type: 'Network', value: '198.51.100.7/31' },
    ]);
  });

  it('writes nothing when the member is already present', async () => {
    mockClient.request.mockResolvedValue(ok(group()));
    const result = await run('addToNetworkGroup', {
      groupId: GROUP_ID,
      objectId: MEMBER_ID.toLowerCase(),
      objectType: 'Host',
    });
    expect(mockClient.request).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ alreadyMember: true, id: GROUP_ID });
  });

  it('returns the group from the write with alreadyMember false', async () => {
    mockClient.request
      .mockResolvedValueOnce(ok(group({ literals: [] })))
      .mockResolvedValueOnce(ok(group({ literals: [{ type: 'Host', value: '203.0.113.5' }] })));
    const result = await run('addToNetworkGroup', {
      groupId: GROUP_ID,
      literalValue: '203.0.113.5',
    });
    expect(result).toEqual({
      id: GROUP_ID,
      name: 'soar-blocklist',
      objects: [{ id: MEMBER_ID, type: 'Host', name: 'bad-host' }],
      literals: [{ type: 'Host', value: '203.0.113.5' }],
      alreadyMember: false,
    });
  });

  it('requires exactly one of objectId or literalValue, and objectType with objectId', () => {
    expect(parse('addToNetworkGroup', { groupId: GROUP_ID }).error?.issues[0].message).toBe(
      'Give exactly one of objectId or literalValue'
    );
    expect(
      parse('addToNetworkGroup', { groupId: GROUP_ID, objectId: OBJECT_ID }).error?.issues[0]
        .message
    ).toBe('objectType is required with objectId and used only with objectId');
    expect(
      parse('addToNetworkGroup', { groupId: GROUP_ID, literalValue: 'x'.repeat(65) }).success
    ).toBe(false);
  });
});

describe('removeFromNetworkGroup', () => {
  it('writes the group back without the object', async () => {
    mockClient.request.mockResolvedValue(ok(group()));
    const result = await run('removeFromNetworkGroup', { groupId: GROUP_ID, objectId: MEMBER_ID });
    expect(result).toMatchObject({ id: GROUP_ID, removed: true });
    expect(sent(1).method).toBe('PUT');
    // The emptied objects list is still sent, so a merging FMC drops the member too.
    expect(sent(1).data.objects).toEqual([]);
    expect(sent(1).data.literals).toEqual([{ type: 'Host', value: '198.51.100.7' }]);
  });

  it('writes nothing and returns removed false when the member is not in the group', async () => {
    mockClient.request.mockResolvedValue(ok(group()));
    const result = await run('removeFromNetworkGroup', {
      groupId: GROUP_ID,
      literalValue: '203.0.113.5',
    });
    expect(mockClient.request).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      id: GROUP_ID,
      name: 'soar-blocklist',
      objects: [{ id: MEMBER_ID, type: 'Host', name: 'bad-host' }],
      literals: [{ type: 'Host', value: '198.51.100.7' }],
      removed: false,
    });
  });

  it.each([
    ['198.51.100.7', '198.51.100.7/32'],
    ['2001:db8::7/128', '2001:DB8::7'],
  ])('removes the stored literal %s given as %s', async (stored, literalValue) => {
    mockClient.request.mockResolvedValue(
      ok(group({ literals: [{ type: 'Host', value: stored }] }))
    );
    const result = await run('removeFromNetworkGroup', { groupId: GROUP_ID, literalValue });
    expect(result).toMatchObject({ removed: true });
    expect(sent(1).data.literals).toEqual([]);
  });

  it('fails without writing when the group would be left empty', async () => {
    mockClient.request.mockResolvedValue(ok(group({ literals: [] })));
    await expect(
      run('removeFromNetworkGroup', { groupId: GROUP_ID, objectId: MEMBER_ID })
    ).rejects.toThrow(
      `removeFromNetworkGroup: removing ${MEMBER_ID} would leave group ${GROUP_ID} empty; nothing was changed.`
    );
    expect(mockClient.request).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['addToNetworkGroup', 404, { literalValue: '203.0.113.5' }],
    ['removeFromNetworkGroup', 500, { literalValue: '198.51.100.7' }],
  ])('%s throws a failed group read (%s) and writes nothing', async (name, status, member) => {
    mockClient.request.mockRejectedValue(httpError(status));
    await expect(run(name, { groupId: GROUP_ID, ...member })).rejects.toMatchObject({
      response: { status },
    });
    expect(mockClient.request).toHaveBeenCalledTimes(1);
    expect(sent(0).method).toBe('GET');
  });

  it('throws a failed write with its status and sends it once', async () => {
    mockClient.request.mockResolvedValueOnce(ok(group())).mockRejectedValueOnce(httpError(429));
    await expect(
      run('removeFromNetworkGroup', { groupId: GROUP_ID, literalValue: '198.51.100.7' })
    ).rejects.toMatchObject({ response: { status: 429 } });
    expect(mockClient.request).toHaveBeenCalledTimes(2);
  });
});
