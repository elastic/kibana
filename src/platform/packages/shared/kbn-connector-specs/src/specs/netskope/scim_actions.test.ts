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
      [{ count: 5 }, { startIndex: 1, count: 5 }],
      [
        { startIndex: 3, count: 2 },
        { startIndex: 3, count: 2 },
      ],
      [{}, { startIndex: 1 }],
    ])('always sends startIndex, so Netskope applies count (%j)', async (input, params) => {
      mockClient.get.mockResolvedValueOnce({ data: { totalResults: 0, Resources: [] } });
      await run('listScimUsers', input);
      expect(mockClient.get).toHaveBeenCalledWith(`${TENANT}/api/v2/scim/Users`, { params });
    });

    it('returns the answer as Netskope sends it, without trimming it', async () => {
      const answer = {
        totalResults: 3,
        itemsPerPage: 3,
        startIndex: 1,
        Resources: [{ id: 'u-1' }, { id: 'u-2' }, { id: 'u-3' }],
      };
      mockClient.get.mockResolvedValueOnce({ data: answer });
      expect(await run('listScimUsers', { count: 1 })).toEqual(answer);
    });

    it('refuses a startIndex of 0', () => {
      expect(parse('listScimUsers', { startIndex: 0 }).success).toBe(false);
    });
  });

  describe('updateScimGroupMembership', () => {
    it.each([
      ['add', 'u-2', { op: 'add', path: 'members', value: [{ value: 'u-2' }] }],
      ['remove', 'u-2', { op: 'remove', path: 'members[value eq "u-2"]' }],
      ['remove', 'a"b\\c', { op: 'remove', path: 'members[value eq "a\\"b\\\\c"]' }],
    ])('%s of user %j is one SCIM PatchOp on the group members', async (operation, userId, op) => {
      mockClient.patch.mockResolvedValueOnce({ status: 204, data: '' });
      const result = await run('updateScimGroupMembership', {
        groupId: 'grp-1',
        userId,
        operation,
      });
      // toStrictEqual: a remove must not carry a value key at all.
      expect(mockClient.patch.mock.calls).toStrictEqual([
        [
          GROUP,
          { schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'], Operations: [op] },
          { headers: { 'Content-Type': 'application/scim+json;charset=utf-8' } },
        ],
      ]);
      expect(mockClient.get).not.toHaveBeenCalled();
      expect(mockClient.put).not.toHaveBeenCalled();
      expect(result).toEqual({ groupId: 'grp-1', userId, operation, ok: true });
    });

    it.each([
      [400, 'Invalid member'],
      [404, 'Group not found'],
    ])('fails with the status and message Netskope returns (%i)', async (status, message) => {
      mockClient.patch.mockRejectedValueOnce(httpError(status, { message }));
      await expect(
        run('updateScimGroupMembership', { groupId: 'grp-1', userId: 'u-1', operation: 'add' })
      ).rejects.toMatchObject({
        message: `Netskope updateScimGroupMembership failed (status ${status}): ${message}`,
        response: { status },
      });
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
