/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { withoutBookkeeping } from './client';
import { DIRECTORY, accepts, createContext, googleError, run, sent } from './test_helpers';

const GROUP = {
  kind: 'admin#directory#group',
  etag: '"g"',
  id: '03abc',
  email: 'security-team@example.com',
  name: 'Security team',
  description: 'SOC',
  directMembersCount: '3',
  adminCreated: true,
};

const MEMBER = {
  kind: 'admin#directory#member',
  etag: '"m"',
  id: '104512345678901234567',
  email: 'jdoe@example.com',
  role: 'MEMBER',
  type: 'USER',
  status: 'ACTIVE',
};

describe('Google Workspace Admin group actions', () => {
  beforeEach(() => {});

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('listGroups', () => {
    it('sends my_customer and page size 100 by default and returns groups and the next token', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: { groups: [GROUP], nextPageToken: 'n' } });
      const result = await run('listGroups', ctx, {});
      expect(sent(request)).toEqual({
        method: 'GET',
        url: `${DIRECTORY}/groups`,
        params: { customer: 'my_customer', maxResults: 100 },
        data: undefined,
      });
      const group = withoutBookkeeping(GROUP);
      expect(result).toEqual({ groups: [group], nextPageToken: 'n' });
    });

    it('sends userKey without a customer for the groups of one user', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: {} });
      expect(await run('listGroups', ctx, { userKey: 'jdoe@example.com', query: ' ' })).toEqual({
        groups: [],
      });
      expect(sent(request).params).toEqual({ userKey: 'jdoe@example.com', maxResults: 100 });
    });

    it('sends a domain without a customer', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: {} });
      await run('listGroups', ctx, { domain: 'example.com', query: 'email:admins*' });
      expect(sent(request).params).toEqual({
        domain: 'example.com',
        query: 'email:admins*',
        maxResults: 100,
      });
    });

    it.each([
      [{ maxResults: 101 }, false],
      [{ maxResults: 100 }, true],
    ])('input %j is accepted: %s', (input, expected) => {
      expect(accepts('listGroups', input)).toBe(expected);
    });
  });

  describe('listGroupMembers', () => {
    it('sends the roles as one comma-separated value', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: { members: [MEMBER] } });
      const result = await run('listGroupMembers', ctx, {
        groupKey: 'security-team@example.com',
        roles: ['OWNER', 'MANAGER'],
        includeDerivedMembership: true,
        maxResults: 50,
        pageToken: 'p2',
      });
      expect(sent(request)).toEqual({
        method: 'GET',
        url: `${DIRECTORY}/groups/security-team%40example.com/members`,
        params: {
          roles: 'OWNER,MANAGER',
          includeDerivedMembership: true,
          maxResults: 50,
          pageToken: 'p2',
        },
        data: undefined,
      });
      const member = withoutBookkeeping(MEMBER);
      expect(result).toEqual({ members: [member] });
    });

    it('accepts includeDerivedMembership and maxResults rendered as text by a workflow template', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: { members: [MEMBER] } });
      await run('listGroupMembers', ctx, {
        groupKey: 'security-team@example.com',
        includeDerivedMembership: 'true',
        maxResults: '50',
      });
      expect(sent(request).params).toEqual({ includeDerivedMembership: true, maxResults: 50 });
    });

    it.each([{ maxResults: '201' }, { maxResults: '' }, { includeDerivedMembership: 'yes' }])(
      'rejects %j before any request',
      (input) => {
        expect(accepts('listGroupMembers', { groupKey: 'g@example.com', ...input })).toBe(false);
      }
    );

    it('returns an empty list for a group without members', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: { kind: 'admin#directory#members' } });
      expect(await run('listGroupMembers', ctx, { groupKey: 'empty@example.com' })).toEqual({
        members: [],
      });
      expect(sent(request).params).toEqual({ maxResults: 100 });
    });

    it.each([
      [{ groupKey: 'g@example.com', roles: ['ADMIN'] }, false],
      [{ groupKey: 'g@example.com', roles: ['member'] }, false],
      [{ groupKey: 'g@example.com', roles: [] }, false],
      [{ groupKey: 'g@example.com', roles: ['OWNER', 'MANAGER', 'MEMBER'] }, true],
    ])('input %j is accepted: %s', (input, expected) => {
      expect(accepts('listGroupMembers', input)).toBe(expected);
    });
  });

  describe('removeGroupMember', () => {
    const input = { groupKey: 'security-team@example.com', memberKey: 'jdoe@example.com' };

    it('deletes the member and reports removed', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 204, data: '' });
      expect(await run('removeGroupMember', ctx, input)).toEqual({ ...input, status: 'removed' });
      expect(sent(request)).toEqual({
        method: 'DELETE',
        url: `${DIRECTORY}/groups/security-team%40example.com/members/jdoe%40example.com`,
        params: undefined,
        data: undefined,
      });
    });

    it.each([
      [404, 'Resource Not Found: memberKey'],
      [503, 'Backend Error'],
    ])(
      "throws Google's %s with its message and sends no other request",
      async (status, message) => {
        const { ctx, request } = createContext();
        request.mockRejectedValue(googleError(status, message));
        await expect(run('removeGroupMember', ctx, input)).rejects.toThrow(
          `Google Workspace API error (${status}): ${message}`
        );
        expect(request).toHaveBeenCalledTimes(1);
      }
    );
  });

  describe('addGroupMember', () => {
    it('adds the member with role MEMBER by default and reports added', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: MEMBER });
      const result = await run('addGroupMember', ctx, {
        groupKey: 'investigation@example.com',
        email: 'jdoe@example.com',
      });
      expect(sent(request)).toEqual({
        method: 'POST',
        url: `${DIRECTORY}/groups/investigation%40example.com/members`,
        params: undefined,
        data: { email: 'jdoe@example.com', role: 'MEMBER' },
      });
      expect(result).toEqual({
        groupKey: 'investigation@example.com',
        email: 'jdoe@example.com',
        role: 'MEMBER',
        requestedRole: 'MEMBER',
        id: MEMBER.id,
        type: 'USER',
        status: 'added',
      });
    });

    it('sends the requested role', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: { ...MEMBER, role: 'OWNER' } });
      const result = await run('addGroupMember', ctx, {
        groupKey: 'investigation@example.com',
        email: 'jdoe@example.com',
        role: 'OWNER',
      });
      expect(sent(request).data).toEqual({ email: 'jdoe@example.com', role: 'OWNER' });
      expect(result).toMatchObject({ role: 'OWNER', status: 'added' });
    });

    it('reports alreadyMember with the same keys when Google answers 409', async () => {
      const { ctx, request } = createContext();
      request.mockRejectedValue(googleError(409, 'Member already exists.', 'duplicate'));
      expect(
        await run('addGroupMember', ctx, {
          groupKey: 'investigation@example.com',
          email: 'jdoe@example.com',
          role: 'OWNER',
        })
      ).toEqual({
        groupKey: 'investigation@example.com',
        email: 'jdoe@example.com',
        role: null,
        requestedRole: 'OWNER',
        id: null,
        type: null,
        status: 'alreadyMember',
      });
      expect(request).toHaveBeenCalledTimes(1);
    });

    it('shows that a different requested role is not applied to an existing member', async () => {
      const { ctx, request } = createContext();
      request.mockRejectedValue(googleError(409, 'Member already exists.', 'duplicate'));
      const result = await run('addGroupMember', ctx, {
        groupKey: 'investigation@example.com',
        email: 'jdoe@example.com',
        role: 'MANAGER',
      });
      expect(result).toMatchObject({
        status: 'alreadyMember',
        role: null,
        requestedRole: 'MANAGER',
      });
      expect(request).toHaveBeenCalledTimes(1);
    });

    it('reports alreadyMember on a repeated add', async () => {
      const { ctx, request } = createContext();
      request
        .mockResolvedValueOnce({ status: 200, data: MEMBER })
        .mockRejectedValueOnce(googleError(409, 'Member already exists.', 'duplicate'));
      const input = { groupKey: 'investigation@example.com', email: 'jdoe@example.com' };
      expect((await run('addGroupMember', ctx, input)).status).toBe('added');
      expect((await run('addGroupMember', ctx, input)).status).toBe('alreadyMember');
    });

    it('fails for an unknown group', async () => {
      const { ctx, request } = createContext();
      request.mockRejectedValue(googleError(404, 'Resource Not Found: groupKey', 'notFound'));
      await expect(
        run('addGroupMember', ctx, { groupKey: 'nope@example.com', email: 'jdoe@example.com' })
      ).rejects.toThrow('Google Workspace API error (404): Resource Not Found: groupKey');
    });

    it.each([
      [{ groupKey: 'g@example.com', email: 'not-an-email' }, false],
      [{ groupKey: 'g@example.com', email: 'a@example.com', role: 'ADMIN' }, false],
    ])('input %j is accepted: %s', (input, expected) => {
      expect(accepts('addGroupMember', input)).toBe(expected);
    });
  });
});
