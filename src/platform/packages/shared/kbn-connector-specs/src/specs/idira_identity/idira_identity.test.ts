/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { isIdentityTokenUrl } from './client';
import { IdiraIdentity } from './idira_identity';

const TENANT = 'https://abc1234.id.cyberark.cloud';
const USER_ID = 'a3e5bab3-9104-49cb-b4a8-3b6d3e5d0c11';
const ROLE_ID = '612e41e0-0d6c-46d3-ad55-c3a28afa26ab';

const createContext = () => {
  const post = jest.fn();
  const ctx = {
    client: { post },
    config: {},
    secrets: {
      authType: 'oauth_client_credentials',
      tokenUrl: `${TENANT}/oauth2/platformtoken`,
      clientId: 'svc-kibana@acme',
      clientSecret: 'client-secret',
    },
    log: { debug: jest.fn(), error: jest.fn(), warn: jest.fn(), info: jest.fn() },
  } as unknown as ActionContext;
  return { ctx, post };
};

const run = (name: keyof typeof IdiraIdentity.actions, ctx: ActionContext, input: unknown) => {
  const action = IdiraIdentity.actions[name];
  return action.handler(ctx, action.input.parse(input));
};

const ok = (Result: unknown) => ({ status: 200, data: { success: true, Result } });

const httpError = (status: number, data: unknown = {}, headers: Record<string, string> = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data, headers },
  });

describe('Idira Identity connector', () => {
  it('exposes the approved actions; only reads are agent tools', () => {
    const tools = Object.entries(IdiraIdentity.actions)
      .filter(([, action]) => action.isTool)
      .map(([name]) => name)
      .sort();
    expect(Object.keys(IdiraIdentity.actions).sort()).toEqual(
      [
        'getUser',
        'searchUsers',
        'closeUserSessions',
        'disableUser',
        'enableUser',
        'lockUser',
        'unlockUser',
        'getUserLockState',
        'expirePassword',
        'addUserToRole',
        'removeUserFromRole',
        'listRoles',
        'listRoleMembers',
      ].sort()
    );
    expect(tools).toEqual([
      'getUser',
      'getUserLockState',
      'listRoleMembers',
      'listRoles',
      'searchUsers',
    ]);
    expect(IdiraIdentity.metadata.isTechnicalPreview).toBe(true);
    expect(IdiraIdentity.metadata.supportedFeatureIds).toEqual(['workflows', 'agentBuilder']);
  });

  it.each([
    ['https://abc1234.id.cyberark.cloud/oauth2/platformtoken', true],
    ['https://abc1234.my.idaptive.app/oauth2/platformtoken', true],
    ['http://abc1234.id.cyberark.cloud/oauth2/platformtoken', false],
    ['http://abc1234.my.idaptive.app/oauth2/platformtoken', false],
    ['https://my.idaptive.app/oauth2/platformtoken', false],
    ['https://abc.idaptive.app/oauth2/platformtoken', false],
    ['https://abc.my.idaptive.app.evil.com/oauth2/platformtoken', false],
    ['https://id.cyberark.cloud/oauth2/platformtoken', false],
    ['https://evil.example.com/oauth2/platformtoken', false],
    ['https://abc.id.cyberark.cloud.evil.com/oauth2/platformtoken', false],
    ['https://abc.id.cyberark.cloud:8443/oauth2/platformtoken', false],
    ['https://user:pw@abc.id.cyberark.cloud/oauth2/platformtoken', false],
  ])('token URL %s is accepted: %s', (url, accepted) => {
    expect(isIdentityTokenUrl(url)).toBe(accepted);
  });

  it('calls the API on the host of the token URL, without following redirects', async () => {
    const { ctx, post } = createContext();
    post.mockResolvedValue(ok({ Uuid: USER_ID, Name: 'jsmith@acme', State: 'None' }));

    await expect(run('getUser', ctx, { userId: USER_ID })).resolves.toEqual({
      Uuid: USER_ID,
      Name: 'jsmith@acme',
      State: 'None',
    });
    expect(post).toHaveBeenCalledWith(
      `${TENANT}/CDirectoryService/GetUser`,
      { ID: USER_ID },
      { params: undefined, maxRedirects: 0 }
    );
  });

  it('getUser fails for an unknown user, which Identity answers with a null Result', async () => {
    const { ctx, post } = createContext();
    post.mockResolvedValue(ok(null));

    await expect(run('getUser', ctx, { userId: USER_ID })).rejects.toThrow(
      `Idira Identity user ${USER_ID} not found`
    );
  });

  it('throws an HTTP 200 answer with success false, with the vendor message', async () => {
    const { ctx, post } = createContext();
    post.mockResolvedValue({
      status: 200,
      data: { success: false, Message: 'User not found', ErrorID: 'InvalidUserId' },
    });

    await expect(run('getUser', ctx, { userId: USER_ID })).rejects.toThrow(
      'Idira Identity rejected /CDirectoryService/GetUser: User not found (InvalidUserId)'
    );
  });

  it('keeps the HTTP error and adds the vendor text and the Retry-After wait', async () => {
    const { ctx, post } = createContext();
    post.mockRejectedValue(
      httpError(429, { Message: 'Too many requests' }, { 'retry-after': '30' })
    );

    await expect(run('getUser', ctx, { userId: USER_ID })).rejects.toThrow(
      'Request failed with status code 429: Too many requests: Retry after 30 s.'
    );
  });

  describe('searchUsers and listRoles', () => {
    const rows = { Results: [{ Row: { ID: USER_ID, Username: 'jsmith@acme' } }], FullCount: 120 };

    it('runs a Redrock query and returns value, count and nextPage', async () => {
      const { ctx, post } = createContext();
      post.mockResolvedValue(ok(rows));

      await expect(run('searchUsers', ctx, { search: 'jsmith', pageSize: 50 })).resolves.toEqual({
        value: [{ ID: USER_ID, Username: 'jsmith@acme' }],
        count: 120,
        nextPage: 2,
      });
      expect(post.mock.calls[0][0]).toBe(`${TENANT}/Redrock/query`);
      expect(post.mock.calls[0][1]).toEqual({
        Script:
          "Select ID, Username, DisplayName, Email, MobileNumber, LastLogin from User WHERE Username LIKE '%jsmith%' OR DisplayName LIKE '%jsmith%' OR Email LIKE '%jsmith%' ORDER BY Username",
        Args: { PageNumber: 1, PageSize: 50, Limit: 50, Caching: -1 },
      });
    });

    it('leaves out nextPage on the last page', async () => {
      const { ctx, post } = createContext();
      post.mockResolvedValue(ok(rows));

      const result = await run('searchUsers', ctx, { page: 3, pageSize: 50 });
      expect(result).toEqual(expect.not.objectContaining({ nextPage: expect.anything() }));
    });

    it('lists roles with an optional name search', async () => {
      const { ctx, post } = createContext();
      post.mockResolvedValue(
        ok({ Results: [{ Row: { ID: ROLE_ID, Name: 'Restricted' } }], FullCount: 1 })
      );

      await expect(run('listRoles', ctx, { search: 'Restr' })).resolves.toEqual({
        value: [{ ID: ROLE_ID, Name: 'Restricted' }],
        count: 1,
      });
      expect(post.mock.calls[0][1].Script).toBe(
        "Select ID, Name, Description from Role WHERE Name LIKE '%Restr%' ORDER BY Name"
      );
    });

    it.each(["x' OR '1'='1", 'a\\b', 'a\nb', ''])('refuses the search %j', (search) => {
      expect(IdiraIdentity.actions.searchUsers.input.safeParse({ search }).success).toBe(false);
    });
  });

  describe('containment actions', () => {
    it.each([
      [
        'closeUserSessions',
        '/UserMgmt/SignOutEverywhere',
        undefined,
        { id: USER_ID },
        { closed: true },
      ],
      [
        'disableUser',
        '/CDirectoryService/ChangeUserState',
        { uuid: USER_ID, state: false },
        undefined,
        { enabled: false },
      ],
      [
        'enableUser',
        '/CDirectoryService/ChangeUserState',
        { uuid: USER_ID, state: true },
        undefined,
        { enabled: true },
      ],
      [
        'lockUser',
        '/UserMgmt/SetCloudLock',
        undefined,
        { user: USER_ID, lockUser: true },
        { locked: true },
      ],
      [
        'unlockUser',
        '/UserMgmt/SetCloudLock',
        undefined,
        { user: USER_ID, lockUser: false },
        { locked: false },
      ],
      [
        'expirePassword',
        '/CDirectoryService/ChangeUser',
        { ID: USER_ID, ForcePasswordChangeNext: true },
        undefined,
        { expired: true },
      ],
    ] as const)('%s calls %s', async (name, path, data, params, extra) => {
      const { ctx, post } = createContext();
      post.mockResolvedValue(ok(null));

      await expect(run(name, ctx, { userId: USER_ID })).resolves.toEqual({
        userId: USER_ID,
        ...extra,
      });
      expect(post).toHaveBeenCalledWith(`${TENANT}${path}`, data, { params, maxRedirects: 0 });
    });

    it.each([
      ['addUserToRole', '/SaasManage/AddUsersAndGroupsToRole'],
      ['removeUserFromRole', '/SaasManage/RemoveUsersAndGroupsFromRole'],
    ] as const)('%s calls %s', async (name, path) => {
      const { ctx, post } = createContext();
      post.mockResolvedValue(ok(null));

      await expect(run(name, ctx, { userId: USER_ID, roleId: ROLE_ID })).resolves.toEqual({
        userId: USER_ID,
        roleId: ROLE_ID,
      });
      expect(post).toHaveBeenCalledWith(
        `${TENANT}${path}`,
        { Name: ROLE_ID, Users: [USER_ID] },
        { params: undefined, maxRedirects: 0 }
      );
    });

    it('refuses a user ID that is not a UUID', () => {
      expect(IdiraIdentity.actions.disableUser.input.safeParse({ userId: '../x' }).success).toBe(
        false
      );
    });
  });

  it.each([
    [true, true],
    ['True', true],
    [false, false],
    ['False', false],
  ])('getUserLockState reads Result %p as locked %p', async (result, locked) => {
    const { ctx, post } = createContext();
    post.mockResolvedValue(ok(result));

    await expect(run('getUserLockState', ctx, { userId: USER_ID })).resolves.toEqual({
      userId: USER_ID,
      locked,
    });
    expect(post.mock.calls[0][2].params).toEqual({ user: USER_ID });
  });

  it('listRoleMembers sends the role as Name and returns every member', async () => {
    const { ctx, post } = createContext();
    post.mockResolvedValue(
      ok({ Results: [{ Row: { Guid: USER_ID, Name: 'jsmith@acme' } }], FullCount: 1 })
    );

    await expect(run('listRoleMembers', ctx, { roleId: ROLE_ID })).resolves.toEqual({
      value: [{ Guid: USER_ID, Name: 'jsmith@acme' }],
      count: 1,
    });
    expect(post.mock.calls[0][1]).toEqual({ Name: ROLE_ID });
  });

  it('the connection test reads the service user', async () => {
    const { ctx, post } = createContext();
    post.mockResolvedValue(ok({ Name: 'svc-kibana@acme' }));

    await expect(IdiraIdentity.test?.handler(ctx)).resolves.toEqual({
      message: 'Connected to Idira Identity.',
    });
    expect(post.mock.calls[0][0]).toBe(`${TENANT}/UserMgmt/GetUserInfo`);
  });
});
