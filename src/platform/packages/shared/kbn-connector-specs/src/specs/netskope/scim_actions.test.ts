/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { httpError, mockClient, parse, run, TENANT } from './test_helpers';

const GROUP = `${TENANT}/api/v2/scim/Groups/grp-1`;
const group = (members: string[]) => ({
  data: { id: 'grp-1', displayName: 'Quarantine', members: members.map((value) => ({ value })) },
});

describe('SCIM actions', () => {
  describe('listScimUsers', () => {
    it('sends the filter and SCIM paging', async () => {
      mockClient.get.mockResolvedValueOnce({ data: { totalResults: 1, Resources: [] } });
      await run('listScimUsers', {
        filter: 'userName eq "a@example.com"',
        startIndex: 1,
        count: 50,
      });
      expect(mockClient.get).toHaveBeenCalledWith(`${TENANT}/api/v2/scim/Users`, {
        params: { filter: 'userName eq "a@example.com"', startIndex: 1, count: 50 },
      });
    });

    it.each([
      ['keeps the first count users when Netskope returns more', { count: 1 }, 1],
      ['returns the answer as is when it has fewer users than count', { count: 5 }, 3],
      ['returns the answer as is without count', {}, 3],
    ])('%s', async (_name, input, returned) => {
      const users = [{ id: 'u-1' }, { id: 'u-2' }, { id: 'u-3' }];
      mockClient.get.mockResolvedValueOnce({
        data: { totalResults: 3, itemsPerPage: 3, startIndex: 1, Resources: users },
      });
      const result = await run('listScimUsers', input);
      expect(result).toEqual({
        totalResults: 3,
        itemsPerPage: returned,
        startIndex: 1,
        Resources: users.slice(0, returned),
      });
    });

    it('refuses a startIndex of 0', () => {
      expect(parse('listScimUsers', { startIndex: 0 }).success).toBe(false);
    });
  });

  describe('updateScimGroupMembership', () => {
    it('reads the members, writes the group back with the user added and confirms it', async () => {
      const order: string[] = [];
      mockClient.get.mockImplementation(async () => {
        order.push('GET');
        return group(order.length === 1 ? ['u-1'] : ['u-1', 'u-2']);
      });
      mockClient.put.mockImplementationOnce(async () => {
        order.push('PUT');
        return { data: {} };
      });
      const result = await run('updateScimGroupMembership', {
        groupId: 'grp-1',
        userId: 'u-2',
        operation: 'add',
      });
      expect(order).toEqual(['GET', 'PUT', 'GET']);
      expect(mockClient.get.mock.calls).toEqual([
        [GROUP, { params: { attributes: 'displayName,externalId,members' } }],
        [GROUP, { params: { attributes: 'displayName,externalId,members' } }],
      ]);
      expect(mockClient.put).toHaveBeenCalledWith(GROUP, {
        schemas: ['urn:ietf:params:scim:schemas:core:2.0:Group'],
        displayName: 'Quarantine',
        members: [{ value: 'u-1' }, { value: 'u-2' }],
      });
      expect(result).toEqual({
        groupId: 'grp-1',
        userId: 'u-2',
        operation: 'add',
        outcome: 'added',
        memberCount: 2,
      });
    });

    it('removes the user, keeps the externalId and confirms it', async () => {
      mockClient.get
        .mockResolvedValueOnce({
          data: { displayName: 'Quarantine', externalId: 'ext-9', members: [{ value: 'u-1' }] },
        })
        .mockResolvedValueOnce(group([]));
      mockClient.put.mockResolvedValueOnce({ data: {} });
      const result = await run('updateScimGroupMembership', {
        groupId: 'grp-1',
        userId: 'u-1',
        operation: 'remove',
      });
      expect(mockClient.put.mock.calls[0][1]).toEqual({
        schemas: ['urn:ietf:params:scim:schemas:core:2.0:Group'],
        displayName: 'Quarantine',
        externalId: 'ext-9',
        members: [],
      });
      expect(mockClient.get).toHaveBeenCalledTimes(2);
      expect(result).toMatchObject({ outcome: 'removed', memberCount: 0 });
    });

    it.each([
      ['add', ['u-1'], ['u-1'], 1],
      ['remove', ['u-1', 'u-2'], ['u-1', 'u-2'], 2],
    ])(
      '%s reports pending when the confirming read does not show the change',
      async (operation, before, after, memberCount) => {
        mockClient.get
          .mockResolvedValueOnce(group(before as string[]))
          .mockResolvedValueOnce(group(after as string[]));
        mockClient.put.mockResolvedValueOnce({ data: {} });
        const result = await run('updateScimGroupMembership', {
          groupId: 'grp-1',
          userId: 'u-2',
          operation,
        });
        expect(result).toEqual({
          groupId: 'grp-1',
          userId: 'u-2',
          operation,
          outcome: 'pending',
          memberCount,
          message:
            'Netskope accepted the change, but the group does not show it yet; a concurrent change to the group or a delay can cause this. Run the action again to check; it returns alreadyMember or notMember once the group shows the change.',
        });
      }
    );

    it('says the change was sent when the confirming read fails', async () => {
      mockClient.get
        .mockResolvedValueOnce(group([]))
        .mockRejectedValueOnce(httpError(503, { message: 'Service busy' }));
      mockClient.put.mockResolvedValueOnce({ data: {} });
      await expect(
        run('updateScimGroupMembership', { groupId: 'grp-1', userId: 'u-1', operation: 'add' })
      ).rejects.toMatchObject({
        message:
          'Netskope updateScimGroupMembership sent the change to group grp-1, but the read that confirms it failed (status 503): Service busy',
        response: { status: 503 },
      });
    });

    it('says the change was sent when the confirming read fails without an HTTP answer', async () => {
      mockClient.get
        .mockResolvedValueOnce(group([]))
        .mockRejectedValueOnce(new Error('socket hang up'));
      mockClient.put.mockResolvedValueOnce({ data: {} });
      await expect(
        run('updateScimGroupMembership', { groupId: 'grp-1', userId: 'u-1', operation: 'add' })
      ).rejects.toThrow(
        'Netskope updateScimGroupMembership sent the change to group grp-1, but the read that confirms it failed: socket hang up'
      );
    });

    it.each([
      ['add', ['u-1'], 'alreadyMember'],
      ['remove', [], 'notMember'],
    ])(
      '%s sends no write when the user is already in that state',
      async (operation, members, outcome) => {
        mockClient.get.mockResolvedValueOnce(group(members as string[]));
        const result = await run('updateScimGroupMembership', {
          groupId: 'grp-1',
          userId: 'u-1',
          operation,
        });
        expect(mockClient.put).not.toHaveBeenCalled();
        expect(result).toMatchObject({ outcome, memberCount: members.length });
      }
    );

    it('a repeated add finds the user already a member and writes nothing', async () => {
      mockClient.get
        .mockResolvedValueOnce(group([]))
        .mockResolvedValueOnce(group(['u-1']))
        .mockResolvedValueOnce(group(['u-1']));
      mockClient.put.mockResolvedValueOnce({ data: {} });
      const input = { groupId: 'grp-1', userId: 'u-1', operation: 'add' };
      expect(await run('updateScimGroupMembership', input)).toMatchObject({ outcome: 'added' });
      expect(await run('updateScimGroupMembership', input)).toMatchObject({
        outcome: 'alreadyMember',
      });
      expect(mockClient.put).toHaveBeenCalledTimes(1);
    });

    it('does not write a group read without a displayName', async () => {
      mockClient.get.mockResolvedValueOnce({ data: { members: [] } });
      await expect(
        run('updateScimGroupMembership', { groupId: 'grp-1', userId: 'u-1', operation: 'add' })
      ).rejects.toThrow(
        'Netskope updateScimGroupMembership failed: group grp-1 was read without a displayName, so it is not written back'
      );
      expect(mockClient.put).not.toHaveBeenCalled();
    });

    it('fails for an unknown group', async () => {
      mockClient.get.mockRejectedValueOnce(httpError(404));
      await expect(
        run('updateScimGroupMembership', { groupId: 'nope', userId: 'u-1', operation: 'add' })
      ).rejects.toThrow('status code 404');
    });

    it.each(['..', 'a/b', '%2e', ' '])('refuses the group id %j', (groupId) => {
      expect(
        parse('updateScimGroupMembership', { groupId, userId: 'u-1', operation: 'add' }).success
      ).toBe(false);
    });

    it.each(['groupId', 'userId'])('accepts a %s of 128 characters and refuses 129', (field) => {
      const inputOf = (length: number) =>
        parse('updateScimGroupMembership', {
          groupId: 'grp-1',
          userId: 'u-1',
          operation: 'add',
          [field]: 'g'.repeat(length),
        });
      expect(inputOf(128).success).toBe(true);
      expect(inputOf(129).error?.issues.map((issue) => issue.message)).toEqual([
        'Too big: expected string to have <=128 characters',
      ]);
    });
  });
});
