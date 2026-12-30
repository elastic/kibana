/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import { CheckPointFirewall } from './check_point_firewall';
import { defaultObjectName } from './object_actions';
import {
  API,
  commandCalls,
  httpError,
  mockClient,
  parse,
  replies,
  run,
  SESSION_HEADERS,
  SID,
} from './test_helpers';

const group = { uid: 'g-1', name: 'soar-block', members: [{ name: 'block_192.0.2.7' }] };

describe('address helpers', () => {
  it.each([
    ['192.0.2.7', 'block_192.0.2.7'],
    ['192.0.2.0/24', 'block_192.0.2.0_24'],
    ['2001:db8::1', 'block_2001_db8__1'],
  ])('default object name of %s is %s', (ip, name) => {
    expect(defaultObjectName(ip)).toBe(name);
  });
});

describe('blockIp', () => {
  const blockGroup = { uid: 'g-1', name: 'soar-block', type: 'group' };

  it('adds a host that is a member of the block group in one request without set-if-exists', async () => {
    const host = {
      uid: 'h-1',
      name: 'block_192.0.2.7',
      type: 'host',
      groups: [{ uid: 'g-0', name: 'other' }, blockGroup],
    };
    replies(host);
    await expect(run('blockIp', { ip: '192.0.2.7', groupName: 'soar-block' })).resolves.toEqual(
      host
    );
    expect(mockClient.post).toHaveBeenCalledTimes(2);
    expect(commandCalls()).toEqual([
      [
        `${API}/add-host`,
        {
          name: 'block_192.0.2.7',
          'ip-address': '192.0.2.7',
          groups: ['soar-block'],
        },
      ],
    ]);
    expect(mockClient.post.mock.calls[1][2]).toEqual(SESSION_HEADERS);
  });

  it.each([
    ['198.51.100.0/24', '198.51.100.0', 24],
    ['2001:db8::/32', '2001:db8::', 32],
  ])('adds a network object for the CIDR subnet %s', async (ip, subnet, maskLength) => {
    replies({ uid: 'n-1', type: 'network', groups: [blockGroup] });
    await expect(run('blockIp', { ip, groupName: 'g-1', hostName: 'soar-net' })).resolves.toEqual({
      uid: 'n-1',
      type: 'network',
      groups: [blockGroup],
    });
    expect(commandCalls()).toEqual([
      [
        `${API}/add-network`,
        {
          name: 'soar-net',
          subnet,
          'mask-length': maskLength,
          groups: ['g-1'],
        },
      ],
    ]);
  });

  it('builds the default name of an IPv6 address', async () => {
    replies({});
    await expect(run('blockIp', { ip: '2001:db8::1', groupName: 'soar-block' })).resolves.toEqual(
      {}
    );
    expect(commandCalls()[0][1]).toMatchObject({ name: 'block_2001_db8__1' });
  });

  it('throws the server error and sends nothing after it', async () => {
    mockClient.post
      .mockResolvedValueOnce({ data: { sid: SID } })
      .mockRejectedValueOnce(
        httpError(404, { code: 'generic_err_object_not_found', message: 'group not found' })
      );
    await expect(run('blockIp', { ip: '192.0.2.7', groupName: 'missing' })).rejects.toThrow(
      'Check Point blockIp failed: Request failed with status code 404 (generic_err_object_not_found: group not found)'
    );
    expect(mockClient.post).toHaveBeenCalledTimes(2);
  });

  it('passes the server error through when an object with the name already exists', async () => {
    mockClient.post.mockResolvedValueOnce({ data: { sid: SID } }).mockRejectedValueOnce(
      httpError(400, {
        code: 'err_validation_failed',
        message: 'Validation failed with 1 warning and 1 error',
      })
    );
    await expect(run('blockIp', { ip: '192.0.2.7', groupName: 'soar-block' })).rejects.toThrow(
      'Check Point blockIp failed: Request failed with status code 400 (err_validation_failed: Validation failed with 1 warning and 1 error)'
    );
    expect(commandCalls()).toEqual([
      [
        `${API}/add-host`,
        { name: 'block_192.0.2.7', 'ip-address': '192.0.2.7', groups: ['soar-block'] },
      ],
    ]);
  });

  it.each([
    [{ ip: '192.0.2.300', groupName: 'g' }, 'an invalid address'],
    [{ ip: 'example.com', groupName: 'g' }, 'a host name'],
    [{ ip: '192.0.2.7', groupName: '   ' }, 'a blank group'],
    [{ ip: '192.0.2.7', groupName: 'g'.repeat(1025) }, 'a group name over 1024 characters'],
    [{ ip: '192.0.2.7', groupName: 'g', extra: true }, 'an unknown field'],
  ])('rejects %j (%s)', (input: Record<string, unknown>, reason: string) => {
    expect({ reason, success: parse('blockIp', input).success }).toEqual({
      reason,
      success: false,
    });
  });

  it('accepts the longest IPv4 CIDR and publishes its 18-character limit', () => {
    expect(parse('blockIp', { ip: '255.255.255.255/32', groupName: 'g' }).success).toBe(true);
    // No valid IPv4 CIDR is longer, so the limit is seen only in the input schema agents receive.
    const { properties } = z.toJSONSchema(CheckPointFirewall.actions.blockIp.input, {
      io: 'input',
    });
    expect(properties?.ip).toMatchObject({
      anyOf: expect.arrayContaining([expect.objectContaining({ format: 'cidrv4', maxLength: 18 })]),
    });
  });
});

describe('unblockIp', () => {
  it('removes the default object name from the group', async () => {
    replies(group);
    await expect(
      run('unblockIp', { ip: '192.0.2.0/24', groupName: 'soar-block' })
    ).resolves.toEqual(group);
    expect(commandCalls()).toEqual([
      [`${API}/set-group`, { name: 'soar-block', members: { remove: ['block_192.0.2.0_24'] } }],
    ]);
  });

  it('removes the given hostName instead', async () => {
    replies(group);
    await run('unblockIp', { ip: '192.0.2.7', groupName: 'soar-block', hostName: 'soar-host' });
    expect(commandCalls()[0][1]).toEqual({
      name: 'soar-block',
      members: { remove: ['soar-host'] },
    });
  });
});

describe('updateGroupMembers', () => {
  it('sends only the lists that are given', async () => {
    replies(group);
    await run('updateGroupMembers', { name: 'soar-block', addMembers: ['a', 'b'] });
    expect(commandCalls()).toEqual([
      [`${API}/set-group`, { name: 'soar-block', members: { add: ['a', 'b'] } }],
    ]);
  });

  it('sends the group uid as uid, not as name', async () => {
    replies(group);
    await run('updateGroupMembers', { uid: 'g-uid-1', addMembers: ['a'] });
    expect(commandCalls()).toEqual([
      [`${API}/set-group`, { uid: 'g-uid-1', members: { add: ['a'] } }],
    ]);
  });

  it.each([[{ addMembers: ['a'] }], [{ name: 'g', uid: 'g-uid-1', addMembers: ['a'] }]])(
    'rejects %j without exactly one of name or uid',
    (input) => {
      const result = parse('updateGroupMembers', input);
      expect(result.success).toBe(false);
      expect(result.error?.issues.map((issue) => issue.message)).toEqual([
        'Give exactly one of name or uid',
      ]);
    }
  );

  it('drops an empty list', async () => {
    replies(group);
    await run('updateGroupMembers', { name: 'g', addMembers: [], removeMembers: ['c'] });
    expect(commandCalls()).toEqual([
      [`${API}/set-group`, { name: 'g', members: { remove: ['c'] } }],
    ]);
  });

  it('rejects addMembers and removeMembers together, which the server refuses in one call', () => {
    const result = parse('updateGroupMembers', {
      name: 'g',
      addMembers: ['a'],
      removeMembers: ['c'],
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.message)).toEqual([
      'Give addMembers or removeMembers, not both: the server accepts one change of members per call, so run two calls',
    ]);
  });

  it.each([{ name: 'g' }, { name: 'g', addMembers: [], removeMembers: [] }])(
    'rejects %j without a member',
    (input) => {
      const result = parse('updateGroupMembers', input);
      expect(result.success).toBe(false);
      expect(result.error?.issues[0].message).toBe(
        'Give at least one member in addMembers or removeMembers'
      );
    }
  );

  it('rejects more than 1000 members', () => {
    const many = Array.from({ length: 1001 }, (_, i) => `m${i}`);
    expect(parse('updateGroupMembers', { name: 'g', addMembers: many }).success).toBe(false);
    expect(parse('updateGroupMembers', { name: 'g', addMembers: many.slice(1) }).success).toBe(
      true
    );
  });
});

describe('addNetwork', () => {
  it('sends the subnet with a mask length and setIfExists', async () => {
    const network = { uid: 'n-1', name: 'soar-net', subnet4: '192.0.2.0', 'mask-length4': 24 };
    replies(network);
    await expect(
      run('addNetwork', {
        name: 'soar-net',
        subnet: '192.0.2.0',
        maskLength: 24,
        setIfExists: true,
        comments: 'SOC',
      })
    ).resolves.toEqual(network);
    expect(commandCalls()).toEqual([
      [
        `${API}/add-network`,
        {
          name: 'soar-net',
          subnet: '192.0.2.0',
          'mask-length': 24,
          'set-if-exists': true,
          comments: 'SOC',
        },
      ],
    ]);
  });

  it('sends a subnet mask and an explicit setIfExists false', async () => {
    replies({});
    await run('addNetwork', {
      name: 'n',
      subnet: '192.0.2.0',
      subnetMask: '255.255.255.0',
      setIfExists: false,
    });
    expect(commandCalls()[0][1]).toEqual({
      name: 'n',
      subnet: '192.0.2.0',
      'subnet-mask': '255.255.255.0',
      'set-if-exists': false,
    });
  });

  it.each([
    [{ name: 'n', subnet: '192.0.2.0' }],
    [{ name: 'n', subnet: '192.0.2.0', maskLength: 24, subnetMask: '255.255.255.0' }],
  ])('rejects %j without exactly one mask', (input) => {
    expect(parse('addNetwork', input).error?.issues[0].message).toBe(
      'Give exactly one of maskLength or subnetMask'
    );
  });

  it('accepts mask length 128 and rejects 129', () => {
    expect(parse('addNetwork', { name: 'n', subnet: '2001:db8::', maskLength: 128 }).success).toBe(
      true
    );
    expect(parse('addNetwork', { name: 'n', subnet: '2001:db8::', maskLength: 129 }).success).toBe(
      false
    );
  });
});

describe('deleteHost', () => {
  it('deletes by uid', async () => {
    replies({ message: 'OK' });
    await expect(run('deleteHost', { uid: 'h-1' })).resolves.toEqual({ message: 'OK' });
    expect(commandCalls()).toEqual([[`${API}/delete-host`, { uid: 'h-1' }]]);
  });

  it.each([{}, { name: 'a', uid: 'b' }, { name: '  ' }])('rejects %j', (input) => {
    expect(parse('deleteHost', input).success).toBe(false);
  });
});

describe.each([
  ['showGroup', 'show-group'],
  ['showHost', 'show-host'],
  ['showNetwork', 'show-network'],
])('%s', (action, command) => {
  it('reads by name with the default details level', async () => {
    replies({ uid: 'o-1', name: 'obj' });
    await expect(run(action, { name: 'obj' })).resolves.toEqual({ uid: 'o-1', name: 'obj' });
    expect(commandCalls()).toEqual([
      [`${API}/${command}`, { name: 'obj', 'details-level': 'standard' }],
    ]);
  });

  it('reads by uid with full details', async () => {
    replies({});
    await run(action, { uid: 'o-1', detailsLevel: 'full' });
    expect(commandCalls()[0][1]).toEqual({ uid: 'o-1', 'details-level': 'full' });
  });

  it('rejects both name and uid', () => {
    expect(parse(action, { name: 'a', uid: 'b' }).error?.issues[0].message).toBe(
      'Give exactly one of name or uid'
    );
  });
});
