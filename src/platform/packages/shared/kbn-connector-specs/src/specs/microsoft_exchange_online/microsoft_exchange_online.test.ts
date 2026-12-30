/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { MicrosoftExchangeOnline } from './microsoft_exchange_online';

const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';

describe('MicrosoftExchangeOnline', () => {
  const mockClient = { get: jest.fn() };
  const mockContext = { client: mockClient, log: { debug: jest.fn() } } as unknown as ActionContext;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('metadata', () => {
    it('ships for Agent Builder and Workflows with an enterprise license', () => {
      expect(MicrosoftExchangeOnline.metadata.id).toBe('.microsoft_exchange_online');
      expect(MicrosoftExchangeOnline.metadata.minimumLicense).toBe('enterprise');
      expect(MicrosoftExchangeOnline.metadata.isTechnicalPreview).toBe(true);
      expect([...MicrosoftExchangeOnline.metadata.supportedFeatureIds].sort()).toEqual([
        'agentBuilder',
        'workflows',
      ]);
    });

    it('exposes the 17 actions and keeps the state-changing risky ones away from agents', () => {
      const { actions } = MicrosoftExchangeOnline;
      expect(Object.keys(actions)).toHaveLength(17);
      const notTools = Object.keys(actions).filter((name) => !actions[name].isTool);
      expect(notTools.sort()).toEqual([
        'deleteMessage',
        'disableMailboxRule',
        'reportMessage',
        'sendMessage',
      ]);
    });
  });

  describe('auth', () => {
    it('uses the Graph .default scope, hidden, for both app-only auth types', () => {
      const types = MicrosoftExchangeOnline.auth?.types ?? [];
      expect(types.map((t) => (typeof t === 'object' ? t.type : t))).toEqual([
        'oauth_client_credentials',
        'oauth_client_credentials_private_key_jwt',
      ]);
      for (const t of types) {
        if (typeof t === 'object') {
          expect(t.defaults).toEqual(
            expect.objectContaining({ scope: 'https://graph.microsoft.com/.default' })
          );
          expect(t.overrides?.meta?.scope).toEqual({ hidden: true });
        }
      }
    });

    it('signs the private key JWT with PS256 and binds the certificate with x5t#S256', () => {
      const jwt = MicrosoftExchangeOnline.auth?.types.find(
        (t) => typeof t === 'object' && t.type === 'oauth_client_credentials_private_key_jwt'
      );
      expect(typeof jwt === 'object' && jwt.defaults).toEqual(
        expect.objectContaining({ algorithm: 'PS256', certificateBinding: 'x5t#S256' })
      );
      const meta = typeof jwt === 'object' ? jwt.overrides?.meta : undefined;
      expect(meta?.algorithm).toEqual({ hidden: true });
      expect(meta?.certificateBinding).toEqual({ hidden: true });
      expect(meta?.keyId).toEqual({ hidden: true });
    });

    it('refuses a non-HTTPS token URL in both auth types', () => {
      for (const t of MicrosoftExchangeOnline.auth?.types ?? []) {
        if (typeof t !== 'object') continue;
        const schema = t.overrides?.fields?.tokenUrl;
        expect(schema).toBeDefined();
        const parse = (value: string) => (schema as { safeParse: Function }).safeParse(value);
        expect(parse('https://login.microsoftonline.com/t/oauth2/v2.0/token').success).toBe(true);
        expect(parse('http://login.microsoftonline.com/t/oauth2/v2.0/token').success).toBe(false);
      }
    });

    it('recommends the client secret auth type', () => {
      const recommended = (MicrosoftExchangeOnline.auth?.types ?? []).filter(
        (t) => typeof t === 'object' && t.isRecommended
      );
      expect(recommended.map((t) => typeof t === 'object' && t.type)).toEqual([
        'oauth_client_credentials',
      ]);
    });
  });

  describe('test', () => {
    it('lists one user id and fails with the Graph error', async () => {
      expect(MicrosoftExchangeOnline.test?.enabled).toBe(true);
      mockClient.get.mockResolvedValue({ data: { value: [{ id: 'u1' }] } });
      await expect(MicrosoftExchangeOnline.test?.handler(mockContext)).resolves.toEqual({});
      expect(mockClient.get).toHaveBeenCalledWith(`${GRAPH_BASE}/users`, {
        params: { $top: 1, $select: 'id' },
      });
      mockClient.get.mockRejectedValue(
        Object.assign(new Error('Request failed with status code 403'), {
          isAxiosError: true,
          response: { status: 403, data: { error: { code: 'Authorization_RequestDenied' } } },
        })
      );
      await expect(MicrosoftExchangeOnline.test?.handler(mockContext)).rejects.toThrow(
        'Request failed with status code 403: Authorization_RequestDenied'
      );
    });
  });
});
