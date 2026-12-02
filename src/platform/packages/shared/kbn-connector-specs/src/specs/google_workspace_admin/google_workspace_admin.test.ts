/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AuthTypeDef } from '../../connector_spec';
import { getSchemaForAuthType } from '../../lib/get_schema_for_auth_type';
import { GoogleWorkspaceAdmin } from './google_workspace_admin';
import { API_URL, DIRECTORY, createContext, httpError, run, sent } from './test_helpers';

const READ_TOOLS = [
  'getUser',
  'listActivities',
  'listAppPasswords',
  'listGroupMembers',
  'listGroups',
  'listMobileDevices',
  'listRoleAssignments',
  'listRoles',
  'listUserTokens',
  'listUsers',
  'listVerificationCodes',
];

const SCOPES = [
  'https://www.googleapis.com/auth/admin.directory.user',
  'https://www.googleapis.com/auth/admin.directory.user.security',
  'https://www.googleapis.com/auth/admin.directory.group.readonly',
  'https://www.googleapis.com/auth/admin.directory.group.member',
  'https://www.googleapis.com/auth/admin.directory.rolemanagement.readonly',
  'https://www.googleapis.com/auth/admin.directory.device.mobile.action',
  'https://www.googleapis.com/auth/admin.reports.audit.readonly',
];

const authType = (type: string) =>
  GoogleWorkspaceAdmin.auth?.types.find(
    (entry): entry is AuthTypeDef => typeof entry !== 'string' && entry.type === type
  );

describe('GoogleWorkspaceAdmin', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('metadata and auth', () => {
    it('ships for Agent Builder and Workflows as an enterprise technical preview', () => {
      expect(GoogleWorkspaceAdmin.metadata.id).toBe('.google_workspace_admin');
      expect(GoogleWorkspaceAdmin.metadata.supportedFeatureIds).toEqual([
        'agentBuilder',
        'workflows',
      ]);
      expect(GoogleWorkspaceAdmin.metadata.minimumLicense).toBe('enterprise');
      expect(GoogleWorkspaceAdmin.metadata.isTechnicalPreview).toBe(true);
      expect(GoogleWorkspaceAdmin.events).toBeUndefined();
    });

    it('recommends EARS with read-only scopes only, then OAuth, then legacy bearer', () => {
      expect(GoogleWorkspaceAdmin.auth?.types.map((entry) => (entry as AuthTypeDef).type)).toEqual([
        'ears',
        'oauth_authorization_code',
        'bearer',
      ]);
      const ears = authType('ears');
      expect(ears?.isRecommended).toBe(true);
      expect(ears?.defaults.provider).toBe('google');
      expect(String(ears?.defaults.scope).split(' ')).toEqual([
        'https://www.googleapis.com/auth/admin.directory.user.readonly',
        'https://www.googleapis.com/auth/admin.directory.group.readonly',
        'https://www.googleapis.com/auth/admin.directory.rolemanagement.readonly',
        'https://www.googleapis.com/auth/admin.directory.device.mobile.readonly',
        'https://www.googleapis.com/auth/admin.reports.audit.readonly',
      ]);
      expect(authType('oauth_authorization_code')?.isRecommended).toBeUndefined();
      expect(authType('bearer')?.isLegacy).toBe(true);
    });

    it('requests every scope the actions need and offline access with OAuth', () => {
      const oauth = authType('oauth_authorization_code');
      expect(String(oauth?.defaults.scope).split(' ')).toEqual(SCOPES);
      expect(oauth?.defaults.tokenUrl).toBe('https://oauth2.googleapis.com/token');
      const authorizationUrl = new URL(String(oauth?.defaults.authorizationUrl));
      expect(authorizationUrl.origin + authorizationUrl.pathname).toBe(
        'https://accounts.google.com/o/oauth2/v2/auth'
      );
      expect(authorizationUrl.searchParams.get('access_type')).toBe('offline');
      expect(authorizationUrl.searchParams.get('prompt')).toBe('consent');
    });

    describe('OAuth endpoints fixed server-side', () => {
      const oauthSchema = () =>
        getSchemaForAuthType(authType('oauth_authorization_code') as AuthTypeDef).schema;
      const base = {
        authType: 'oauth_authorization_code',
        clientId: 'client-id',
        clientSecret: 'client-secret',
      };

      it('fills in the Google endpoints when they are not sent', () => {
        const parsed = oauthSchema().parse(base);
        expect(parsed.authorizationUrl).toBe(
          authType('oauth_authorization_code')?.defaults.authorizationUrl
        );
        expect(parsed.tokenUrl).toBe('https://oauth2.googleapis.com/token');
      });

      it.each([
        ['tokenUrl', 'https://attacker.example.com/token'],
        ['authorizationUrl', 'https://attacker.example.com/auth'],
      ])('rejects another %s', (field, value) => {
        expect(oauthSchema().safeParse({ ...base, [field]: value }).success).toBe(false);
      });
    });

    describe('EARS provider fixed server-side', () => {
      const earsSchema = () => getSchemaForAuthType(authType('ears') as AuthTypeDef).schema;

      it('fills in the Google provider when it is not sent', () => {
        expect(earsSchema().parse({ authType: 'ears' }).provider).toBe('google');
      });

      it.each(['microsoft', 'slack'])('rejects the %s provider', (provider) => {
        expect(earsSchema().safeParse({ authType: 'ears', provider }).success).toBe(false);
      });

      it('keeps the provider field hidden', () => {
        expect(earsSchema().shape.provider.meta()).toEqual(
          expect.objectContaining({ hidden: true })
        );
      });
    });
  });

  describe('config schema', () => {
    it('needs no configuration: the Admin SDK host is fixed', () => {
      const result = GoogleWorkspaceAdmin.schema?.safeParse({});
      expect(result?.success).toBe(true);
      expect(result?.data).toEqual({});
      expect(GoogleWorkspaceAdmin.validateUrls).toBeUndefined();
    });

    it('sends every request to the Admin SDK host', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: { users: [] } });
      await GoogleWorkspaceAdmin.test?.handler(ctx);
      expect(request.mock.calls[0][0].url).toBe(`${API_URL}/admin/directory/v1/users`);
    });
  });

  describe('actions', () => {
    it('exposes only the read actions as Agent Builder tools', () => {
      const tools = Object.entries(GoogleWorkspaceAdmin.actions)
        .filter(([, action]) => action.isTool)
        .map(([name]) => name)
        .sort();
      expect(tools).toEqual(READ_TOOLS);
      for (const name of READ_TOOLS) {
        expect(GoogleWorkspaceAdmin.actions[name].scope).toBe('read');
      }
    });

    it('does not point agents at actions they cannot call', () => {
      const hidden = Object.entries(GoogleWorkspaceAdmin.actions)
        .filter(([, action]) => !action.isTool)
        .map(([name]) => name);
      const agentText = [
        GoogleWorkspaceAdmin.skill ?? '',
        ...READ_TOOLS.map((name) => GoogleWorkspaceAdmin.actions[name].description ?? ''),
      ].join('\n');
      for (const name of hidden) {
        expect(agentText).not.toContain(name);
      }
    });

    it('marks every state-changing action as not a tool', () => {
      const others = Object.entries(GoogleWorkspaceAdmin.actions).filter(
        ([name]) => !READ_TOOLS.includes(name)
      );
      expect(others.map(([name]) => name).sort()).toEqual([
        'actionMobileDevice',
        'addGroupMember',
        'invalidateVerificationCodes',
        'removeGroupMember',
        'revokeAppPasswords',
        'revokeUserToken',
        'signOutUser',
        'suspendUser',
        'unsuspendUser',
        'updateUser',
      ]);
      for (const [, action] of others) {
        expect(action.isTool).toBe(false);
        expect(['write', 'destroy']).toContain(action.scope);
      }
    });
  });

  describe('write action inputs', () => {
    const VALID: Record<string, Record<string, unknown>> = {
      suspendUser: { userKey: 'jdoe@example.com' },
      unsuspendUser: { userKey: 'jdoe@example.com' },
      signOutUser: { userKey: 'jdoe@example.com' },
      updateUser: { userKey: 'jdoe@example.com', orgUnitPath: '/Quarantine' },
      revokeUserToken: { userKey: 'jdoe@example.com', clientId: 'abc.apps.googleusercontent.com' },
      revokeAppPasswords: { userKey: 'jdoe@example.com', codeId: 1 },
      invalidateVerificationCodes: { userKey: 'jdoe@example.com' },
      addGroupMember: { groupKey: 'team@example.com', email: 'jdoe@example.com' },
      removeGroupMember: { groupKey: 'team@example.com', memberKey: 'jdoe@example.com' },
      actionMobileDevice: { resourceId: 'AFiQxQ8abc', action: 'block' },
    };

    it('covers every action that is not a tool', () => {
      const writes = Object.entries(GoogleWorkspaceAdmin.actions)
        .filter(([, action]) => action.isTool === false)
        .map(([name]) => name)
        .sort();
      expect(Object.keys(VALID).sort()).toEqual(writes);
    });

    it.each(Object.entries(VALID))(
      '%s rejects an unknown field instead of dropping it',
      (name, input) => {
        const schema = GoogleWorkspaceAdmin.actions[name].input;
        expect(schema.safeParse(input).success).toBe(true);
        expect(schema.safeParse({ ...input, suspendd: true }).success).toBe(false);
      }
    );
  });

  describe('Elastic managed authentication (EARS, read-only scopes)', () => {
    const EARS_SECRETS = { authType: 'ears' };
    const USER_KEY = { userKey: 'jdoe@example.com' };

    it.each([
      ['suspendUser', USER_KEY],
      ['unsuspendUser', USER_KEY],
      ['signOutUser', USER_KEY],
      ['updateUser', { ...USER_KEY, changePasswordAtNextLogin: true }],
      ['listUserTokens', USER_KEY],
      ['revokeUserToken', { ...USER_KEY, clientId: 'app.apps.googleusercontent.com' }],
      ['listAppPasswords', USER_KEY],
      ['revokeAppPasswords', { ...USER_KEY, codeId: 7 }],
      ['listVerificationCodes', USER_KEY],
      ['invalidateVerificationCodes', USER_KEY],
      ['addGroupMember', { groupKey: 'g@example.com', email: 'jdoe@example.com' }],
      ['removeGroupMember', { groupKey: 'g@example.com', memberKey: 'jdoe@example.com' }],
      ['actionMobileDevice', { resourceId: 'r1', action: 'block' }],
    ] as const)('%s fails before any request', async (action, input) => {
      const { ctx, request } = createContext({}, EARS_SECRETS);
      await expect(run(action, ctx, input)).rejects.toThrow(
        `${action} is not available on a Google Workspace Admin connector that uses Elastic managed authentication`
      );
      expect(request).not.toHaveBeenCalled();
    });

    it.each(['listUserTokens', 'listAppPasswords', 'listVerificationCodes'])(
      'tells agents that the %s tool fails with Quick Connect',
      (action) => {
        expect(GoogleWorkspaceAdmin.actions[action].isTool).toBe(true);
        expect(GoogleWorkspaceAdmin.actions[action].description).toContain(
          'fails on a connector that uses Quick Connect (Elastic managed) authentication'
        );
        expect(GoogleWorkspaceAdmin.skill).toContain(action);
      }
    );

    it('runs a read action that has a read-only scope', async () => {
      const { ctx, request } = createContext({}, EARS_SECRETS);
      request.mockResolvedValue({ status: 200, data: { users: [] } });
      expect(await run('listUsers', ctx, {})).toEqual({ users: [] });
      expect(request).toHaveBeenCalledTimes(1);
    });
  });

  describe('test handler', () => {
    it('reads one user of my_customer', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: { users: [{ id: '1' }] } });
      expect(GoogleWorkspaceAdmin.test.enabled).toBe(true);
      expect(await GoogleWorkspaceAdmin.test.handler(ctx)).toEqual({ usersVisible: true });
      expect(sent(request)).toEqual({
        method: 'GET',
        url: `${DIRECTORY}/users`,
        params: { customer: 'my_customer', maxResults: 1 },
        data: undefined,
      });
    });

    it('reports usersVisible false for a users list without users', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: { kind: 'admin#directory#users' } });
      expect(await GoogleWorkspaceAdmin.test.handler(ctx)).toEqual({ usersVisible: false });
    });

    it.each([
      ['an HTML page', '<html><body>Sign in</body></html>'],
      ['an empty body', ''],
      ['an object that is no users list', { status: 'ok' }],
    ])('fails when a 200 answer is %s', async (_name, data) => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data });
      await expect(GoogleWorkspaceAdmin.test.handler(ctx)).rejects.toThrow(
        'Google Workspace returned an unexpected answer to the user list request'
      );
    });

    it('fails on a rejected token with the status and Google message', async () => {
      const { ctx, request } = createContext();
      request.mockRejectedValue(httpError(401, { error: { code: 401, message: 'Invalid' } }));
      await expect(GoogleWorkspaceAdmin.test.handler(ctx)).rejects.toThrow(
        'Google Workspace API error (401): Invalid'
      );
    });
  });
});
