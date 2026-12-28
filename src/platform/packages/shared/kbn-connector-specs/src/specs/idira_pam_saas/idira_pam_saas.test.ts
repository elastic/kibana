/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosInstance } from 'axios';
import type { AuthContext } from '../../connector_spec';
import { OAuth } from '../../auth_types/oauth';
import { getSchemaForAuthType } from '../../lib/get_schema_for_auth_type';
import { IdiraPamSaas } from './idira_pam_saas';
import { API_URL, BASE, httpError, createContext, run, sent, ACCOUNT } from './test_helpers';

describe('Idira PAM SaaS connector', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('metadata', () => {
    it('exposes exactly the actions of the approved scope', () => {
      expect(Object.keys(IdiraPamSaas.actions).sort()).toEqual(
        [
          'listAccounts',
          'getAccountDetails',
          'getAccountActivity',
          'changeAccountPassword',
          'reconcileAccountCredentials',
          'verifyAccountCredentials',
          'setAccountPassword',
          'addAccount',
          'updateAccount',
          'listSafeMembers',
          'addSafeMember',
          'removeSafeMember',
          'disableUser',
          'enableUser',
          'getVaultUser',
          'listLiveSessions',
          'listRecordings',
          'terminateSession',
          'suspendSession',
          'resumeSession',
          'listUsers',
        ].sort()
      );
    });

    it('ships for Agent Builder and Workflows, with no events', () => {
      expect(IdiraPamSaas.metadata.supportedFeatureIds).toEqual(['workflows', 'agentBuilder']);
      expect(IdiraPamSaas.events).toBeUndefined();
    });

    // Agents get the reads and the credential check only. The other writes replace a production
    // credential, cut or grant access, or redirect where the CPM sends a credential.
    const NOT_TOOLS = [
      'changeAccountPassword',
      'reconcileAccountCredentials',
      'setAccountPassword',
      'addAccount',
      'updateAccount',
      'addSafeMember',
      'removeSafeMember',
      'disableUser',
      'enableUser',
      'terminateSession',
      'suspendSession',
      'resumeSession',
    ];
    const TOOLS = Object.keys(IdiraPamSaas.actions).filter((name) => !NOT_TOOLS.includes(name));

    it.each(Object.entries(IdiraPamSaas.actions))(
      '%s has a scope and a description',
      (_name, action) => {
        expect(['read', 'write', 'destroy']).toContain(action.scope);
        expect(action.description).toEqual(expect.any(String));
      }
    );

    it('offers agents only the reads and the credential check', () => {
      expect(TOOLS.sort()).toEqual(
        [
          'listAccounts',
          'getAccountDetails',
          'getAccountActivity',
          'listSafeMembers',
          'getVaultUser',
          'listLiveSessions',
          'listRecordings',
          'listUsers',
          'verifyAccountCredentials',
        ].sort()
      );
    });

    it.each(Object.entries(IdiraPamSaas.actions))(
      '%s is a tool only when it is allowed',
      (name, action) => {
        expect(action.isTool).toBe(!NOT_TOOLS.includes(name));
      }
    );

    it('never points agents to an action they cannot call', () => {
      const agentText = [
        IdiraPamSaas.skill,
        ...TOOLS.map((name) => IdiraPamSaas.actions[name].description),
      ];
      for (const text of agentText) {
        for (const name of NOT_TOOLS) {
          expect(text).not.toContain(name);
        }
      }
    });

    it.each([
      ['listAccounts', 'read'],
      ['getAccountDetails', 'read'],
      ['getAccountActivity', 'read'],
      ['listSafeMembers', 'read'],
      ['getVaultUser', 'read'],
      ['listLiveSessions', 'read'],
      ['listRecordings', 'read'],
      ['terminateSession', 'destroy'],
      ['suspendSession', 'destroy'],
      ['resumeSession', 'destroy'],
      ['listUsers', 'read'],
      ['changeAccountPassword', 'destroy'],
      ['reconcileAccountCredentials', 'destroy'],
      ['setAccountPassword', 'destroy'],
      ['updateAccount', 'destroy'],
      ['removeSafeMember', 'destroy'],
      ['disableUser', 'destroy'],
      // Both change existing state: a failed verification marks the account as failed, and
      // enabling a user changes the user's state.
      ['verifyAccountCredentials', 'destroy'],
      ['enableUser', 'destroy'],
      ['addAccount', 'write'],
      ['addSafeMember', 'write'],
    ] as const)('%s has scope %s', (name, scope) => {
      expect(IdiraPamSaas.actions[name].scope).toBe(scope);
    });

    it('sends the token as "Bearer" through hidden OAuth client-credentials defaults', () => {
      const [authType] = IdiraPamSaas.auth?.types ?? [];
      if (typeof authType !== 'object') {
        throw new Error('the connector defines no configurable auth type');
      }
      expect(authType.type).toBe('oauth_client_credentials');
      expect(authType.defaults).toEqual({
        tokenEndpointAuthMethod: 'client_secret_post',
        tokenType: 'Bearer',
      });
      expect(authType.overrides?.meta?.tokenType).toEqual({ hidden: true });
      expect(authType.overrides?.meta?.tokenEndpointAuthMethod).toEqual({ hidden: true });
    });

    it.each([
      [API_URL, true],
      ['https://acme.privilegecloud.cyberark.com', true],
      ['http://acme.privilegecloud.cyberark.cloud', false],
      ['http://localhost:18080', false],
      ['https://evil.example.com', false],
      ['https://acme.privilegecloud.cyberark.cloud.evil.example.com', false],
    ])('accepts the Privilege Cloud URL %s: %s', (apiUrl, accepted) => {
      const schema = IdiraPamSaas.schema;
      if (!schema) {
        throw new Error('the connector defines no config schema');
      }
      expect(schema.safeParse({ apiUrl }).success).toBe(accepted);
    });

    describe('token URL, checked when the connector is saved', () => {
      // Kibana requests the token, with the client secret, before an action handler runs.
      const [authType] = IdiraPamSaas.auth?.types ?? [];
      const secretsSchema = getSchemaForAuthType(authType);
      const secrets = {
        authType: 'oauth_client_credentials',
        tokenUrl: 'https://abc1234.id.cyberark.cloud/oauth2/platformtoken',
        clientId: 'svc-kibana@acme',
        clientSecret: 'client-secret',
      };

      it('accepts the https token URL of an identity tenant', () => {
        expect(
          secretsSchema.schema.safeParse({
            ...secrets,
            tokenUrl: 'https://abc1234.id.cyberark.cloud/oauth2/platformtoken',
          }).success
        ).toBe(true);
      });

      it('caps the token URL at 2048 characters', () => {
        const base = 'https://abc1234.id.cyberark.cloud/oauth2/platformtoken?x=';
        const atLimit = `${base}${'a'.repeat(2048 - base.length)}`;
        expect(atLimit).toHaveLength(2048);
        expect(secretsSchema.schema.safeParse({ ...secrets, tokenUrl: atLimit }).success).toBe(
          true
        );
        expect(
          secretsSchema.schema.safeParse({ ...secrets, tokenUrl: `${atLimit}a` }).success
        ).toBe(false);
      });

      it.each([
        'http://abc1234.id.cyberark.cloud/oauth2/platformtoken',
        'http://localhost:18080/oauth2/platformtoken',
        'https://token.example.com/oauth2/platformtoken',
        'https://acme.privilegecloud.cyberark.cloud/oauth2/platformtoken',
      ])('rejects the token URL %s and says why', (tokenUrl) => {
        const result = secretsSchema.schema.safeParse({ ...secrets, tokenUrl });
        expect(result.success).toBe(false);
        expect(JSON.stringify(result.error?.issues)).toContain(
          'The token URL must be an https address on id.cyberark.cloud'
        );
      });

      it('keeps the help text and the allowed-hosts check of the token URL field', () => {
        expect(secretsSchema.schema.shape.tokenUrl.meta()).toMatchObject({
          validate: { allowedHosts: true },
          placeholder: 'https://your-tenant-id.id.cyberark.cloud/oauth2/platformtoken',
        });
      });
    });

    it('caps the Privilege Cloud URL at 2048 characters', () => {
      const schema = IdiraPamSaas.schema;
      if (!schema) {
        throw new Error('the connector defines no config schema');
      }
      const atLimit = `${API_URL}/${'a'.repeat(2048 - API_URL.length - 1)}`;
      expect(atLimit).toHaveLength(2048);
      expect(schema.safeParse({ apiUrl: atLimit }).success).toBe(true);
      expect(schema.safeParse({ apiUrl: `${atLimit}a` }).success).toBe(false);
    });
  });

  describe('token expiry', () => {
    const secret = {
      tokenUrl: 'https://abc1234.id.cyberark.cloud/oauth2/platformtoken',
      clientId: 'svc-kibana@acme',
      clientSecret: 'client-secret',
      tokenEndpointAuthMethod: 'client_secret_post' as const,
      tokenType: 'Bearer',
    };
    const configuredClient = async (getToken: jest.Mock, request: jest.Mock) => {
      const client = { defaults: { headers: { common: {} } }, request } as unknown as AxiosInstance;
      const authCtx = {
        getCustomHostSettings: () => undefined,
        getToken,
        logger: { debug: jest.fn() },
        sslSettings: {},
      } as unknown as AuthContext;
      return OAuth.configure(authCtx, client, secret);
    };

    it('fails a 401 with an auth error without replaying it; the next call uses a new token', async () => {
      // Kibana caches the token until it expires and deletes it after a 4xx answer; the next
      // execution then asks getToken again and receives a new token. ActionContext offers no
      // refresh hook, so the connector cannot replay the failed request with a new token.
      const getToken = jest
        .fn()
        .mockResolvedValueOnce('Bearer expired-token')
        .mockResolvedValueOnce('Bearer new-token');

      const first = jest
        .fn()
        .mockRejectedValue(httpError(401, { ErrorCode: 'ITATS401E', ErrorMessage: 'expired' }));
      const firstCtx = { ...createContext().ctx, client: await configuredClient(getToken, first) };
      expect(firstCtx.client.defaults.headers.common.Authorization).toBe('Bearer expired-token');
      await expect(run('listAccounts', firstCtx, {})).rejects.toThrow(
        'Request failed with status code 401: expired'
      );
      expect(first).toHaveBeenCalledTimes(1);

      const second = jest
        .fn()
        .mockResolvedValue({ status: 200, data: { value: [ACCOUNT], count: 1 } });
      const secondCtx = {
        ...createContext().ctx,
        client: await configuredClient(getToken, second),
      };
      expect(getToken).toHaveBeenCalledTimes(2);
      expect(secondCtx.client.defaults.headers.common.Authorization).toBe('Bearer new-token');
      await expect(run('listAccounts', secondCtx, {})).resolves.toMatchObject({
        value: [{ id: '12_3' }],
        count: 1,
      });
      expect(second).toHaveBeenCalledTimes(1);
    });
  });

  describe('test handler', () => {
    it('lists one account and reports success', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: { value: [], count: 0 } });

      await expect(IdiraPamSaas.test.handler(ctx)).resolves.toEqual({
        message: 'Connected to Idira PAM SaaS.',
      });
      expect(sent(request)).toEqual({
        method: 'GET',
        url: `${BASE}/Accounts`,
        params: { limit: 1 },
      });
    });

    it('fails when the API refuses the request', async () => {
      const { ctx, request } = createContext();
      request.mockRejectedValue(httpError(403, { ErrorMessage: 'denied' }));

      await expect(IdiraPamSaas.test.handler(ctx)).rejects.toThrow('status code 403: denied');
    });
  });
});
