/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { MicrosoftGraph } from './microsoft_graph';

const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';
const USER_ID = '11111111-1111-4111-8111-111111111111';
const SP_ID = '11111111-2222-3333-4444-555555555555';
const APP_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const GROUP_ID = '99999999-8888-7777-6666-555555555555';
const DEVICE_ID = '22222222-2222-4222-8222-222222222222';

const getUri = ({ url, params }: { url?: string; params?: Record<string, string> }) => {
  const u = new URL(url ?? '');
  Object.entries(params ?? {}).forEach(([k, v]) => u.searchParams.set(k, v));
  return u.href;
};

describe('MicrosoftGraph', () => {
  const mockClient = {
    get: jest.fn(),
    post: jest.fn(),
    patch: jest.fn(),
    delete: jest.fn(),
    getUri,
  };
  const ctx = {
    client: mockClient,
    log: { debug: jest.fn(), warn: jest.fn() },
  } as unknown as ActionContext;

  const run = (action: string, input: unknown) => {
    const def = MicrosoftGraph.actions[action];
    return def.handler(ctx, def.input.parse(input));
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('metadata and auth', () => {
    it('has the expected id and features', () => {
      expect(MicrosoftGraph.metadata.id).toBe('.microsoft_graph');
      expect(MicrosoftGraph.metadata.supportedFeatureIds).toEqual(['workflows', 'agentBuilder']);
    });

    it('offers client secret and certificate client credentials with a hidden Graph scope', () => {
      const types = MicrosoftGraph.auth?.types ?? [];
      expect(types.map((t) => (typeof t === 'string' ? t : t.type))).toEqual([
        'oauth_client_credentials',
        'oauth_client_credentials_private_key_jwt',
      ]);
      for (const t of types) {
        if (typeof t === 'object') {
          expect(t.defaults?.scope).toBe('https://graph.microsoft.com/.default');
          expect(t.overrides?.meta?.scope?.hidden).toBe(true);
        }
      }
    });

    it('gives every tool action a scope', () => {
      for (const [name, def] of Object.entries(MicrosoftGraph.actions)) {
        if (def.isTool) {
          expect({ name, scope: def.scope }).toEqual({ name, scope: expect.any(String) });
        }
      }
    });

    it('does not expose grant deletion to agents', () => {
      expect(MicrosoftGraph.actions.deleteOAuth2PermissionGrant.isTool).toBe(false);
    });
  });

  describe('test handler', () => {
    it('returns the tenant', async () => {
      mockClient.get.mockResolvedValueOnce({
        data: { value: [{ id: 'fb83355b', displayName: 'Elastic-TRADE' }] },
      });
      await expect(MicrosoftGraph.test.handler(ctx)).resolves.toEqual({
        tenantId: 'fb83355b',
        tenantDisplayName: 'Elastic-TRADE',
      });
      expect(mockClient.get).toHaveBeenCalledWith(`${GRAPH_BASE}/organization`, {
        params: { $select: 'id,displayName' },
      });
    });

    it('fails when Graph rejects the credential', async () => {
      mockClient.get.mockRejectedValueOnce(new Error('Request failed with status code 401'));
      await expect(MicrosoftGraph.test.handler(ctx)).rejects.toThrow('401');
    });
  });

  describe('reads', () => {
    it('getUser encodes a userPrincipalName', async () => {
      mockClient.get.mockResolvedValueOnce({ data: { id: USER_ID } });
      await expect(run('getUser', { userId: 'alice@contoso.com' })).resolves.toEqual({
        id: USER_ID,
      });
      expect(mockClient.get.mock.calls[0][0]).toBe(`${GRAPH_BASE}/users/alice%40contoso.com`);
    });

    it('getServicePrincipal resolves by appId with key syntax', async () => {
      mockClient.get.mockResolvedValueOnce({ data: { id: SP_ID, appId: APP_ID } });
      await run('getServicePrincipal', { appId: APP_ID });
      expect(mockClient.get.mock.calls[0][0]).toBe(
        `${GRAPH_BASE}/servicePrincipals(appId='${APP_ID}')`
      );
    });

    it('getServicePrincipal resolves by object id', async () => {
      mockClient.get.mockResolvedValueOnce({ data: { id: SP_ID } });
      await run('getServicePrincipal', { servicePrincipalId: SP_ID });
      expect(mockClient.get.mock.calls[0][0]).toBe(`${GRAPH_BASE}/servicePrincipals/${SP_ID}`);
    });

    it.each([
      [{}],
      [{ appId: APP_ID, servicePrincipalId: SP_ID }],
      [{ appId: "x') or true or ('" }],
    ])('getServicePrincipal rejects %j', (input) => {
      expect(() => MicrosoftGraph.actions.getServicePrincipal.input.parse(input)).toThrow();
    });

    it('listOAuth2PermissionGrants combines filters and returns all pages', async () => {
      mockClient.get.mockResolvedValueOnce({ data: { value: [{ id: 'g1' }] } });
      await expect(
        run('listOAuth2PermissionGrants', { principalId: USER_ID, clientId: SP_ID })
      ).resolves.toEqual({ value: [{ id: 'g1' }], truncated: false });
      expect(mockClient.get).toHaveBeenCalledWith(`${GRAPH_BASE}/oauth2PermissionGrants`, {
        params: { $filter: `principalId eq '${USER_ID}' and clientId eq '${SP_ID}'` },
      });
    });

    it.each([[{}], [{ principalId: "x' or 1 eq 1 or 'a" }]])(
      'listOAuth2PermissionGrants rejects %j',
      (input) => {
        expect(() =>
          MicrosoftGraph.actions.listOAuth2PermissionGrants.input.parse(input)
        ).toThrow();
      }
    );

    it('listUserRegisteredDevices calls the user registeredDevices route', async () => {
      mockClient.get.mockResolvedValueOnce({ data: { value: [{ id: DEVICE_ID }] } });
      await expect(run('listUserRegisteredDevices', { userId: USER_ID })).resolves.toEqual({
        value: [{ id: DEVICE_ID }],
        truncated: false,
      });
      expect(mockClient.get.mock.calls[0][0]).toBe(
        `${GRAPH_BASE}/users/${USER_ID}/registeredDevices`
      );
    });
  });

  describe('containment', () => {
    it('revokeUserSignInSessions posts a JSON empty object', async () => {
      mockClient.post.mockResolvedValueOnce({ data: { value: true } });
      await expect(run('revokeUserSignInSessions', { userId: USER_ID })).resolves.toEqual({
        value: true,
      });
      expect(mockClient.post).toHaveBeenCalledWith(
        `${GRAPH_BASE}/users/${USER_ID}/revokeSignInSessions`,
        {},
        { headers: { 'Content-Type': 'application/json' } }
      );
    });

    it('setUserAccountEnabled patches accountEnabled only', async () => {
      mockClient.patch.mockResolvedValueOnce({ status: 204 });
      await expect(
        run('setUserAccountEnabled', { userId: USER_ID, accountEnabled: false })
      ).resolves.toEqual({ userId: USER_ID, accountEnabled: false });
      expect(mockClient.patch).toHaveBeenCalledWith(`${GRAPH_BASE}/users/${USER_ID}`, {
        accountEnabled: false,
      });
    });

    it('confirmUsersCompromised posts userIds', async () => {
      mockClient.post.mockResolvedValueOnce({ status: 204 });
      await run('confirmUsersCompromised', { userIds: [USER_ID] });
      expect(mockClient.post).toHaveBeenCalledWith(
        `${GRAPH_BASE}/identityProtection/riskyUsers/confirmCompromised`,
        { userIds: [USER_ID] }
      );
    });

    it('confirmUsersCompromised rejects more than 100 users', () => {
      expect(() =>
        MicrosoftGraph.actions.confirmUsersCompromised.input.parse({
          userIds: Array(101).fill(USER_ID),
        })
      ).toThrow();
    });

    it('addGroupMember posts a directoryObjects reference', async () => {
      mockClient.post.mockResolvedValueOnce({ status: 204 });
      await run('addGroupMember', { groupId: GROUP_ID, memberId: USER_ID });
      expect(mockClient.post).toHaveBeenCalledWith(
        `${GRAPH_BASE}/groups/${GROUP_ID}/members/$ref`,
        {
          '@odata.id': `${GRAPH_BASE}/directoryObjects/${USER_ID}`,
        }
      );
    });

    it('removeGroupMember deletes the member reference', async () => {
      mockClient.delete.mockResolvedValueOnce({ status: 204 });
      await run('removeGroupMember', { groupId: GROUP_ID, memberId: USER_ID });
      expect(mockClient.delete).toHaveBeenCalledWith(
        `${GRAPH_BASE}/groups/${GROUP_ID}/members/${USER_ID}/$ref`
      );
    });

    it('setServicePrincipalAccountEnabled patches the service principal', async () => {
      mockClient.patch.mockResolvedValueOnce({ status: 204 });
      await expect(
        run('setServicePrincipalAccountEnabled', {
          servicePrincipalId: SP_ID,
          accountEnabled: false,
        })
      ).resolves.toEqual({ servicePrincipalId: SP_ID, accountEnabled: false });
      expect(mockClient.patch).toHaveBeenCalledWith(`${GRAPH_BASE}/servicePrincipals/${SP_ID}`, {
        accountEnabled: false,
      });
    });

    it('setDeviceAccountEnabled patches the device by object id', async () => {
      mockClient.patch.mockResolvedValueOnce({ status: 204 });
      await run('setDeviceAccountEnabled', { deviceObjectId: DEVICE_ID, accountEnabled: false });
      expect(mockClient.patch).toHaveBeenCalledWith(`${GRAPH_BASE}/devices/${DEVICE_ID}`, {
        accountEnabled: false,
      });
    });

    it('deleteOAuth2PermissionGrant deletes by grant id', async () => {
      mockClient.delete.mockResolvedValueOnce({ status: 204 });
      await expect(run('deleteOAuth2PermissionGrant', { grantId: 'AbCd-_123' })).resolves.toEqual({
        grantId: 'AbCd-_123',
        deleted: true,
      });
      expect(mockClient.delete).toHaveBeenCalledWith(
        `${GRAPH_BASE}/oauth2PermissionGrants/AbCd-_123`
      );
    });

    it('deleteOAuth2PermissionGrant rejects a path in the grant id', () => {
      expect(() =>
        MicrosoftGraph.actions.deleteOAuth2PermissionGrant.input.parse({ grantId: '../users' })
      ).toThrow();
    });
  });
});
