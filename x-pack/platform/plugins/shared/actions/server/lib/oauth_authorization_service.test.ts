/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SLACK_CONNECTOR_TYPE_ID } from '@kbn/connector-specs/src/specs/slack/constants';
import { OAuthAuthorizationService } from './oauth_authorization_service';
import { actionsClientMock } from '../actions_client/actions_client.mock';
import { createMockConnector } from '../application/connector/mocks';
import { OUTBOUND_ACTIONS_DISABLED_MESSAGE } from './outbound_actions_enabled';

const mockActionsClient = actionsClientMock.create();

const mockEncryptedSavedObjectsClient = {
  getDecryptedAsInternalUser: jest.fn(),
};

const createService = () =>
  new OAuthAuthorizationService({
    actionsClient: mockActionsClient as never,
    encryptedSavedObjectsClient: mockEncryptedSavedObjectsClient as never,
  });

describe('OAuthAuthorizationService', () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  describe('getOAuthConfig', () => {
    it('returns OAuth config from decrypted secrets', async () => {
      const service = createService();
      const getResult = createMockConnector({
        id: 'connector-1',
        config: { authType: 'oauth_authorization_code' },
      });
      mockActionsClient.get.mockResolvedValue(getResult);
      mockEncryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValue({
        attributes: {
          secrets: {
            authorizationUrl: 'https://provider.example.com/authorize',
            tokenUrl: 'https://provider.example.com/token',
            clientId: 'secret-client-id',
            scope: 'openid email',
          },
          config: {},
        },
      });

      const result = await service.getOAuthConfig('connector-1', undefined);

      expect(result).toEqual({
        authTypeId: 'oauth_authorization_code',
        authorizationUrl: 'https://provider.example.com/authorize',
        tokenUrl: 'https://provider.example.com/token',
        clientId: 'secret-client-id',
        scope: 'openid email',
        scopeParamName: undefined,
      });
      expect(mockActionsClient.get).toHaveBeenCalledWith({ id: 'connector-1' });
      expect(mockEncryptedSavedObjectsClient.getDecryptedAsInternalUser).toHaveBeenCalledWith(
        'action',
        'connector-1',
        { namespace: undefined }
      );
    });

    it('returns scopeParamName from decrypted secrets', async () => {
      const service = createService();
      const getResult = createMockConnector({
        id: 'connector-1',
        config: { authType: 'oauth_authorization_code' },
      });
      mockActionsClient.get.mockResolvedValue(getResult);
      mockEncryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValue({
        attributes: {
          secrets: {
            authorizationUrl: 'https://slack.com/oauth/v2/authorize',
            tokenUrl: 'https://slack.com/api/oauth.v2.access',
            clientId: 'slack-client-id',
            scope: 'channels:read',
            scopeParamName: 'user_scope',
          },
          config: {},
        },
      });

      const result = await service.getOAuthConfig('connector-1', undefined);

      expect(result).toEqual({
        authTypeId: 'oauth_authorization_code',
        authorizationUrl: 'https://slack.com/oauth/v2/authorize',
        tokenUrl: 'https://slack.com/api/oauth.v2.access',
        clientId: 'slack-client-id',
        scope: 'channels:read',
        scopeParamName: 'user_scope',
      });
    });

    it('falls back to config when secrets are missing fields', async () => {
      const service = createService();
      const getResult = createMockConnector({
        id: 'connector-1',
        config: {
          authType: 'oauth_authorization_code',
          authorizationUrl: 'https://config-provider.example.com/authorize',
          tokenUrl: 'https://config-provider.example.com/token',
          clientId: 'config-client-id',
          scope: 'profile',
        },
      });
      mockActionsClient.get.mockResolvedValue(getResult);
      mockEncryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValue({
        attributes: {
          secrets: {},
          config: {
            authorizationUrl: 'https://config-provider.example.com/authorize',
            tokenUrl: 'https://config-provider.example.com/token',
            clientId: 'config-client-id',
            scope: 'profile',
          },
        },
      });

      const result = await service.getOAuthConfig('connector-1', undefined);

      expect(result).toEqual({
        authTypeId: 'oauth_authorization_code',
        authorizationUrl: 'https://config-provider.example.com/authorize',
        tokenUrl: 'https://config-provider.example.com/token',
        clientId: 'config-client-id',
        scope: 'profile',
        scopeParamName: undefined,
      });
    });

    it('passes namespace when provided', async () => {
      const service = createService();
      const getResult = createMockConnector({
        id: 'connector-1',
        config: { authType: 'oauth_authorization_code' },
      });
      mockActionsClient.get.mockResolvedValue(getResult);
      mockEncryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValue({
        attributes: {
          secrets: {
            authorizationUrl: 'https://provider.example.com/authorize',
            tokenUrl: 'https://provider.example.com/token',
            clientId: 'client-id',
          },
          config: {},
        },
      });

      await service.getOAuthConfig('connector-1', 'custom-namespace');

      expect(mockEncryptedSavedObjectsClient.getDecryptedAsInternalUser).toHaveBeenCalledWith(
        'action',
        'connector-1',
        { namespace: 'custom-namespace' }
      );
    });

    it('validates via authMode per-user for API-created spec connectors', async () => {
      const service = createService();
      const getResult = createMockConnector({
        id: 'connector-1',
        config: {},
        authMode: 'per-user',
      });
      mockActionsClient.get.mockResolvedValue(getResult);
      mockEncryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValue({
        attributes: {
          secrets: {
            authorizationUrl: 'https://provider.example.com/authorize',
            tokenUrl: 'https://provider.example.com/token',
            clientId: 'client-id',
          },
          config: {},
        },
      });

      const result = await service.getOAuthConfig('connector-1', undefined);

      expect(result).toEqual({
        authTypeId: 'oauth_authorization_code',
        authorizationUrl: 'https://provider.example.com/authorize',
        tokenUrl: 'https://provider.example.com/token',
        clientId: 'client-id',
        scope: undefined,
      });
    });

    it('resolves authType from secrets when config has none', async () => {
      const service = createService();
      const getResult = createMockConnector({ id: 'connector-1', config: {} });
      mockActionsClient.get.mockResolvedValue(getResult);
      mockEncryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValue({
        attributes: {
          secrets: {
            authType: 'oauth_authorization_code',
            authorizationUrl: 'https://provider.example.com/authorize',
            tokenUrl: 'https://provider.example.com/token',
            clientId: 'client-id',
          },
          config: {},
        },
      });

      const result = await service.getOAuthConfig('connector-1', undefined);

      expect(result).toEqual({
        authTypeId: 'oauth_authorization_code',
        authorizationUrl: 'https://provider.example.com/authorize',
        tokenUrl: 'https://provider.example.com/token',
        clientId: 'client-id',
        scope: undefined,
        scopeParamName: undefined,
      });
    });

    it('rejects with the outbound-off error before reading secrets when outbound is off', async () => {
      const service = createService();
      mockActionsClient.get.mockResolvedValue(
        createMockConnector({
          id: 'connector-1',
          // A real dual type id: only dual types can have outbound turned off.
          actionTypeId: SLACK_CONNECTOR_TYPE_ID,
          config: { authType: 'oauth_authorization_code', outboundEnabled: false },
        })
      );

      await expect(service.getOAuthConfig('connector-1', undefined)).rejects.toThrow(
        OUTBOUND_ACTIONS_DISABLED_MESSAGE
      );
      expect(mockEncryptedSavedObjectsClient.getDecryptedAsInternalUser).not.toHaveBeenCalled();
    });

    it('rejects when outbound was turned off between reading the connector and its secrets', async () => {
      const service = createService();
      mockActionsClient.get.mockResolvedValue(
        createMockConnector({
          id: 'connector-1',
          actionTypeId: SLACK_CONNECTOR_TYPE_ID,
          config: { authType: 'oauth_authorization_code' },
        })
      );
      mockEncryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValue({
        attributes: {
          actionTypeId: SLACK_CONNECTOR_TYPE_ID,
          config: { authType: 'oauth_authorization_code', outboundEnabled: false },
          secrets: { clientId: 'client-id' },
        },
      });

      await expect(service.getOAuthConfig('connector-1', undefined)).rejects.toThrow(
        OUTBOUND_ACTIONS_DISABLED_MESSAGE
      );
    });

    it('throws when connector does not use OAuth Authorization Code flow', async () => {
      const service = createService();
      const getResult = createMockConnector({
        id: 'connector-1',
        config: { authType: 'basic' },
      });
      mockActionsClient.get.mockResolvedValue(getResult);
      mockEncryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValue({
        attributes: { secrets: {}, config: {} },
      });

      await expect(service.getOAuthConfig('connector-1', undefined)).rejects.toThrow(
        'Connector does not use OAuth Authorization Code or EARS flow'
      );
    });

    it('throws when authMode is shared and config has no OAuth auth type', async () => {
      const service = createService();
      const getResult = createMockConnector({
        id: 'connector-1',
        config: {},
        authMode: 'shared',
      });
      mockActionsClient.get.mockResolvedValue(getResult);
      mockEncryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValue({
        attributes: { secrets: {}, config: {} },
      });

      await expect(service.getOAuthConfig('connector-1', undefined)).rejects.toThrow(
        'Connector does not use OAuth Authorization Code or EARS flow'
      );
    });

    it.each([
      [
        'authorizationUrl',
        { tokenUrl: 'https://provider.example.com/token', clientId: 'client-id' },
      ],
      [
        'tokenUrl',
        { authorizationUrl: 'https://provider.example.com/authorize', clientId: 'client-id' },
      ],
      [
        'clientId',
        {
          authorizationUrl: 'https://provider.example.com/authorize',
          tokenUrl: 'https://provider.example.com/token',
        },
      ],
    ])('throws when missing required OAuth config (%s)', async (_, secrets) => {
      const service = createService();
      const getResult = createMockConnector({
        id: 'connector-1',
        config: { authType: 'oauth_authorization_code' },
      });
      mockActionsClient.get.mockResolvedValue(getResult);
      mockEncryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValue({
        attributes: {
          secrets,
          config: {},
        },
      });

      await expect(service.getOAuthConfig('connector-1', undefined)).rejects.toThrow(
        'Connector missing required OAuth configuration (authorizationUrl, tokenUrl, clientId)'
      );
    });
  });

  describe('getRedirectUri', () => {
    it('returns the correct redirect URI', () => {
      expect(OAuthAuthorizationService.getRedirectUri('https://kibana.example.com')).toBe(
        'https://kibana.example.com/api/actions/connector/_oauth_callback'
      );
    });

    it.each([[''], [undefined]])('throws when publicBaseUrl is %j', (publicBaseUrl) => {
      expect(() => OAuthAuthorizationService.getRedirectUri(publicBaseUrl)).toThrow(
        'Kibana public URL not configured. Please set server.publicBaseUrl in kibana.yml'
      );
    });
  });

  describe('buildAuthorizationUrl', () => {
    it('builds URL with all required parameters', () => {
      const service = createService();

      const url = service.buildAuthorizationUrl({
        baseAuthorizationUrl: 'https://provider.example.com/authorize',
        clientId: 'my-client-id',
        scope: 'openid email profile',
        redirectUri: 'https://kibana.example.com/api/actions/connector/_oauth_callback',
        state: 'random-state-value',
        codeChallenge: 'code-challenge-value',
      });

      const parsed = new URL(url);
      expect(parsed.origin).toBe('https://provider.example.com');
      expect(parsed.pathname).toBe('/authorize');
      expect(parsed.searchParams.get('client_id')).toBe('my-client-id');
      expect(parsed.searchParams.get('response_type')).toBe('code');
      expect(parsed.searchParams.get('redirect_uri')).toBe(
        'https://kibana.example.com/api/actions/connector/_oauth_callback'
      );
      expect(parsed.searchParams.get('state')).toBe('random-state-value');
      expect(parsed.searchParams.get('code_challenge')).toBe('code-challenge-value');
      expect(parsed.searchParams.get('code_challenge_method')).toBe('S256');
      expect(parsed.searchParams.get('scope')).toBe('openid email profile');
    });

    it('excludes scope when not provided', () => {
      const service = createService();

      const url = service.buildAuthorizationUrl({
        baseAuthorizationUrl: 'https://provider.example.com/authorize',
        clientId: 'my-client-id',
        redirectUri: 'https://kibana.example.com/callback',
        state: 'state-value',
        codeChallenge: 'challenge-value',
      });

      const parsed = new URL(url);
      expect(parsed.searchParams.has('scope')).toBe(false);
      expect(parsed.searchParams.get('client_id')).toBe('my-client-id');
    });

    it('uses custom scopeParamName when provided', () => {
      const service = createService();

      const url = service.buildAuthorizationUrl({
        baseAuthorizationUrl: 'https://slack.com/oauth/v2/authorize',
        clientId: 'slack-client-id',
        scope: 'channels:read chat:write',
        scopeParamName: 'user_scope',
        redirectUri: 'https://kibana.example.com/callback',
        state: 'state-value',
        codeChallenge: 'challenge-value',
      });

      const parsed = new URL(url);
      expect(parsed.searchParams.has('scope')).toBe(false);
      expect(parsed.searchParams.get('user_scope')).toBe('channels:read chat:write');
    });

    it.each(['client_id', 'response_type', 'redirect_uri', 'state', 'code_challenge'])(
      'throws when scopeParamName is the reserved param "%s"',
      (reserved) => {
        const service = createService();

        expect(() =>
          service.buildAuthorizationUrl({
            baseAuthorizationUrl: 'https://provider.example.com/authorize',
            clientId: 'my-client-id',
            scope: 'openid',
            scopeParamName: reserved,
            redirectUri: 'https://kibana.example.com/callback',
            state: 'state-value',
            codeChallenge: 'challenge-value',
          })
        ).toThrow(`scopeParamName "${reserved}" conflicts with a reserved OAuth parameter`);
      }
    );

    it('defaults to scope param name when scopeParamName is undefined', () => {
      const service = createService();

      const url = service.buildAuthorizationUrl({
        baseAuthorizationUrl: 'https://provider.example.com/authorize',
        clientId: 'my-client-id',
        scope: 'openid',
        redirectUri: 'https://kibana.example.com/callback',
        state: 'state-value',
        codeChallenge: 'challenge-value',
      });

      const parsed = new URL(url);
      expect(parsed.searchParams.get('scope')).toBe('openid');
      expect(parsed.searchParams.has('user_scope')).toBe(false);
    });
  });
});
