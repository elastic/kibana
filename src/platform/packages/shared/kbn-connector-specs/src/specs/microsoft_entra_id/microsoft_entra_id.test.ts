/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { getConnectorSpec } from '../../..';
import { generateSecretsSchemaFromSpec } from '../../lib/generate_secrets_schema_from_spec';
import { MicrosoftEntraId } from './microsoft_entra_id';

const READ_TOOLS = [
  'getUser',
  'listUsers',
  'getUserAuthMethods',
  'getUserGroups',
  'listGroupMembers',
  'listGroups',
  'listRiskyUsers',
  'listUserAppRoleAssignments',
];

const STATE_CHANGING = [
  'disableUser',
  'enableUser',
  'revokeSignInSessions',
  'resetUserPassword',
  'deleteAuthMethod',
  'resetUserMfa',
  'confirmCompromisedUser',
  'dismissRiskyUser',
  'addUserToGroup',
  'removeUserFromGroup',
  'revokeUserAppAssignment',
  'createUser',
  'updateUser',
  'deleteUser',
  'request',
];

const makeContext = (config: Record<string, unknown> = {}) => {
  const request = jest.fn();
  const ctx = {
    client: { request },
    config,
    secrets: { authType: 'oauth_client_credentials' },
    log: { debug: jest.fn(), error: jest.fn() },
  } as unknown as ActionContext;
  return { ctx, request };
};

const configSchema = () => MicrosoftEntraId.schema as NonNullable<typeof MicrosoftEntraId.schema>;

describe('MicrosoftEntraId', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('is registered under its id', () => {
    expect(getConnectorSpec('.microsoft_entra_id')).toBe(MicrosoftEntraId);
  });

  it('ships for Agent Builder and Workflows, with an enterprise licence and no inbound events', () => {
    expect(MicrosoftEntraId.metadata.displayName).toBe('Microsoft Entra ID');
    expect(MicrosoftEntraId.metadata.supportedFeatureIds).toEqual(['agentBuilder', 'workflows']);
    expect(MicrosoftEntraId.metadata.minimumLicense).toBe('enterprise');
    expect(MicrosoftEntraId.events).toBeUndefined();
  });

  it('is marked as technical preview', () => {
    expect(MicrosoftEntraId.metadata.isTechnicalPreview).toBe(true);
  });

  it('keeps the Test connector button enabled', () => {
    expect(MicrosoftEntraId.test.enabled).toBe(true);
  });

  it('offers client secret and certificate auth, with the Graph .default scope as a placeholder', () => {
    const types = MicrosoftEntraId.auth?.types as Array<{
      type: string;
      defaults?: Record<string, unknown>;
      overrides?: { meta?: Record<string, { hidden?: boolean; placeholder?: string }> };
    }>;
    expect(types.map((t) => t.type)).toEqual([
      'oauth_client_credentials',
      'oauth_client_credentials_private_key_jwt',
    ]);
    for (const t of types) {
      // A visible field with a default would overwrite a national-cloud scope on edit.
      expect(t.defaults?.scope).toBeUndefined();
      expect(t.overrides?.meta?.scope?.placeholder).toBe('https://graph.microsoft.com/.default');
      for (const field of Object.keys(t.defaults ?? {})) {
        expect(t.overrides?.meta?.[field]?.hidden).toBe(true);
      }
    }
    expect(types[1].defaults).toEqual({ algorithm: 'PS256', certificateBinding: 'x5t#S256' });
  });

  it('exposes exactly the read actions as agent tools', () => {
    const actions = MicrosoftEntraId.actions;
    expect(Object.keys(actions).sort()).toEqual([...READ_TOOLS, ...STATE_CHANGING].sort());
    for (const name of READ_TOOLS) {
      expect({ name, isTool: actions[name].isTool, scope: actions[name].scope }).toEqual({
        name,
        isTool: true,
        scope: 'read',
      });
    }
    for (const name of STATE_CHANGING) {
      expect({ name, isTool: actions[name].isTool }).toEqual({ name, isTool: false });
      expect(['write', 'destroy']).toContain(actions[name].scope);
    }
  });

  describe('config', () => {
    it('defaults to the global cloud and useBeta false', () => {
      expect(configSchema().parse({})).toEqual({ cloud: 'global', useBeta: 'false' });
    });

    it.each(['global', 'usGovL4', 'usGovL5', 'china'])('accepts the cloud %s', (cloud) => {
      expect(configSchema().safeParse({ cloud }).success).toBe(true);
    });

    it.each(['https://graph.microsoft.com', 'gcchigh', 'Global', ''])(
      'refuses the cloud %j',
      (cloud) => {
        expect(configSchema().safeParse({ cloud }).success).toBe(false);
      }
    );

    it('has no free Graph URL field: a graphBaseUrl in the config is dropped', () => {
      expect(configSchema().parse({ graphBaseUrl: 'https://evil.example' })).toEqual({
        cloud: 'global',
        useBeta: 'false',
      });
    });

    it('offers the cloud as a select with one option per Graph host', () => {
      const meta = (
        configSchema() as unknown as {
          shape: { cloud: { meta: () => { widget?: string; options?: unknown[] } } };
        }
      ).shape.cloud.meta();
      expect(meta.widget).toBe('select');
      expect(meta.options).toEqual([
        { value: 'global', label: 'Global (graph.microsoft.com)' },
        { value: 'usGovL4', label: 'US Government L4 (graph.microsoft.us)' },
        { value: 'usGovL5', label: 'US Government L5 (dod-graph.microsoft.us)' },
        { value: 'china', label: 'China (microsoftgraph.chinacloudapi.cn)' },
      ]);
    });

    it('accepts useBeta false and true only', () => {
      expect(configSchema().safeParse({ useBeta: 'true' }).success).toBe(true);
      expect(configSchema().safeParse({ useBeta: 'false' }).success).toBe(true);
      expect(configSchema().safeParse({ useBeta: true }).success).toBe(false);
      expect(configSchema().safeParse({ useBeta: 'beta' }).success).toBe(false);
    });
  });

  describe('auth', () => {
    const CERT = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----';
    const KEY = '-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY-----';
    const secretsSchema = () => generateSecretsSchemaFromSpec(MicrosoftEntraId.auth);
    const secret = {
      authType: 'oauth_client_credentials',
      clientId: 'client',
      clientSecret: 'soar-test-invalid-credential-0000',
      scope: 'https://graph.microsoft.com/.default',
    };
    const certificate = {
      authType: 'oauth_client_credentials_private_key_jwt',
      clientId: 'client',
      scope: 'https://graph.microsoft.com/.default',
      privateKey: KEY,
      certificate: CERT,
    };
    const TOKEN_URL = 'https://login.microsoftonline.com/tenant/oauth2/v2.0/token';

    it.each([
      [undefined, false],
      ['', false],
      ['   ', false],
      ['https://graph.microsoft.com/.default', true],
      ['https://graph.microsoft.us/.default', true],
    ])('scope %j accepted in both OAuth modes: %s', (scope, ok) => {
      const withToken = { tokenUrl: TOKEN_URL };
      expect(secretsSchema().safeParse({ ...secret, ...withToken, scope }).success).toBe(ok);
      expect(secretsSchema().safeParse({ ...certificate, ...withToken, scope }).success).toBe(ok);
    });

    it.each([
      [TOKEN_URL, true],
      ['http://localhost:18080/tenant/oauth2/v2.0/token', true],
      ['http://login.microsoftonline.com/tenant/oauth2/v2.0/token', false],
      ['ftp://login.microsoftonline.com/token', false],
    ])('token URL %s accepted in both OAuth modes: %s', (tokenUrl, ok) => {
      expect(secretsSchema().safeParse({ ...secret, tokenUrl }).success).toBe(ok);
      expect(secretsSchema().safeParse({ ...certificate, tokenUrl }).success).toBe(ok);
    });
  });

  describe('test handler', () => {
    it('reads one user id from the Graph host of the configured cloud', async () => {
      const { ctx, request } = makeContext({ cloud: 'usGovL4' });
      request.mockResolvedValue({ status: 200, data: { value: [{ id: '1' }] } });
      await expect(MicrosoftEntraId.test.handler(ctx)).resolves.toEqual({});
      expect(request.mock.calls[0][0]).toMatchObject({
        method: 'GET',
        url: 'https://graph.microsoft.us/v1.0/users?$top=1&$select=id',
      });
    });

    it('fails when the credential is rejected', async () => {
      const { ctx, request } = makeContext();
      request.mockRejectedValue(
        Object.assign(new Error('401'), {
          response: { status: 401, data: { error: { code: 'InvalidAuthenticationToken' } } },
        })
      );
      await expect(MicrosoftEntraId.test.handler(ctx)).rejects.toThrow(/authentication failed/);
    });

    it('fails when the permission is missing', async () => {
      const { ctx, request } = makeContext();
      request.mockRejectedValue(Object.assign(new Error('403'), { response: { status: 403 } }));
      await expect(MicrosoftEntraId.test.handler(ctx)).rejects.toThrow(/access denied/);
    });
  });

  it('keeps action descriptions short and free of routes', () => {
    const text = Object.values(MicrosoftEntraId.actions)
      .map((a) => a.description ?? '')
      .join(' ');
    expect(text.length).toBeLessThan(8_000);
    expect(text).not.toMatch(/\b(GET|POST|PATCH|DELETE) \//);
  });
});
