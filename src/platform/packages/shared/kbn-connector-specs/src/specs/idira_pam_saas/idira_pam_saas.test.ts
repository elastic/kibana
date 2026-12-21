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
import { describeUnexpectedBody, isListBody } from './client';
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

    // Agents get the reads and the protective CPM operations only. The other writes cut or grant
    // access, carry a credential the caller chooses, or redirect where the CPM sends a credential.
    const NOT_TOOLS = [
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

    it('offers agents only the reads and the protective CPM operations', () => {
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
          'changeAccountPassword',
          'reconcileAccountCredentials',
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

    it.each(['?tenant=acme', '#portal', '?'])(
      'rejects a Privilege Cloud URL with a query string or fragment (%s)',
      (suffix) => {
        const schema = IdiraPamSaas.schema;
        if (!schema) {
          throw new Error('the connector defines no config schema');
        }
        expect(schema.safeParse({ apiUrl: `${API_URL}/${suffix}` }).success).toBe(false);
      }
    );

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
        'Authentication failed for GET /PasswordVault/API/Accounts (HTTP 401 ITATS401E: expired). Check the token URL (your identity tenant), the client ID and the client secret. The cached token was discarded, so the next call requests a new one.'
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

  describe('test-connection body check helpers', () => {
    it.each([
      [{ value: [], count: 0 }, true],
      [{ value: [{ id: '12_3' }] }, true],
      [{}, false],
      [{ value: 'x' }, false],
      ['', false],
      ['<html></html>', false],
      [null, false],
      [undefined, false],
    ])('isListBody(%p) -> %p', (data, expected) => {
      expect(isListBody(data)).toBe(expected);
    });

    it.each([
      ['', 'an empty body'],
      ['   ', 'an empty body'],
      [undefined, 'an empty body'],
      [null, 'an empty body'],
      [
        '<!DOCTYPE html><html><head><title> Sign In </title></head></html>',
        'an HTML page titled "Sign In"',
      ],
      ['<html><body>portal</body></html>', 'an HTML page'],
      ['Service is starting', 'the text "Service is starting"'],
      [
        { ErrorCode: 'PASWS006E', ErrorMessage: 'Unauthorized' },
        'the error PASWS006E: Unauthorized',
      ],
      [{ ErrorMessage: 'Bad host' }, 'the error Bad host'],
      [{ accounts: [] }, 'a JSON body without the value list'],
    ])('describeUnexpectedBody(%p) -> %p', (data, expected) => {
      expect(describeUnexpectedBody(data)).toBe(expected);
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
        data: undefined,
      });
    });

    it.each([
      [
        'an HTML sign-in page',
        '<html><head><title>Privilege Cloud Sign In</title></head></html>',
        'an HTML page titled "Privilege Cloud Sign In"',
      ],
      ['an empty body', '', 'an empty body'],
      ['a JSON body without the value list', {}, 'a JSON body without the value list'],
      [
        'a vendor error with status 200',
        { ErrorCode: 'PASWS006E', ErrorMessage: 'Session expired' },
        'the error PASWS006E: Session expired',
      ],
    ])('fails on %s returned with HTTP 200 and quotes it', async (_name, data, quoted) => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data });

      await expect(IdiraPamSaas.test.handler(ctx)).rejects.toThrow(
        `Privilege Cloud answered GET /PasswordVault/API/Accounts with HTTP 200 and ${quoted} instead of an accounts list. Check the Privilege Cloud URL`
      );
    });

    it('fails when the credentials are rejected', async () => {
      const { ctx, request } = createContext();
      request.mockRejectedValue(httpError(401, { ErrorCode: 'ITATS401E' }));

      await expect(IdiraPamSaas.test.handler(ctx)).rejects.toThrow('Authentication failed');
    });

    it('fails when the service user has no API access', async () => {
      const { ctx, request } = createContext();
      request.mockRejectedValue(httpError(403));

      await expect(IdiraPamSaas.test.handler(ctx)).rejects.toThrow('Forbidden');
    });
  });
});
