/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

jest.mock('./verify_access_and_context', () => ({
  verifyAccessAndContext: jest.fn(),
}));
jest.mock('../lib/oauth_state_client');
jest.mock('../lib/user_connector_token_client');
jest.mock('../lib/request_oauth_authorization_code_token');
jest.mock('../lib/ears/request_ears_token');

import {
  httpServiceMock,
  httpServerMock,
  loggingSystemMock,
  securityServiceMock,
} from '@kbn/core/server/mocks';
import type { StoredAcl } from '@kbn/ols';
import { licenseStateMock } from '../lib/license_state.mock';
import { actionsConfigMock } from '../actions_config.mock';
import { verifyAccessAndContext } from './verify_access_and_context';
import { oauthCallbackRoute } from './oauth_callback';
import { connectorAuthCounter } from '../lib/connector_metrics';
import { OAuthStateClient } from '../lib/oauth_state_client';
import { UserConnectorTokenClient } from '../lib/user_connector_token_client';
import { requestOAuthAuthorizationCodeToken } from '../lib/request_oauth_authorization_code_token';
import { requestEarsToken } from '../lib/ears/request_ears_token';
import { EarsRequestError } from '../lib/ears/ears_request_error';
import { asSpaceId } from '@kbn/core-spaces-common';
import { SLACK_CONNECTOR_TYPE_ID } from '@kbn/connector-specs/src/specs/slack/constants';

const KIBANA_URL = 'https://kibana.example.com';
const SECURITY_HEADERS = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' };

const MockOAuthStateClient = OAuthStateClient as jest.MockedClass<typeof OAuthStateClient>;
const MockUserConnectorTokenClient = UserConnectorTokenClient as jest.MockedClass<
  typeof UserConnectorTokenClient
>;
const mockRequestOAuthAuthorizationCodeToken =
  requestOAuthAuthorizationCodeToken as jest.MockedFunction<
    typeof requestOAuthAuthorizationCodeToken
  >;
const mockRequestEarsToken = requestEarsToken as jest.MockedFunction<typeof requestEarsToken>;

const configurationUtilities = actionsConfigMock.create();
const mockLogger = loggingSystemMock.create().get();

const mockOAuthStateClientInstance = {
  get: jest.fn(),
  create: jest.fn(),
  delete: jest.fn(),
  cleanupExpiredStates: jest.fn(),
};

const mockConnectorTokenClientInstance = {
  deleteConnectorTokens: jest.fn(),
  createWithRefreshToken: jest.fn(),
};

const mockActionsClient = {
  evictClientPool: jest.fn(),
};

const mockEncryptedSavedObjectsClient = {
  getClient: jest.fn().mockReturnValue({
    getDecryptedAsInternalUser: jest.fn(),
  }),
};

const mockSpacesService = {
  getSpaceId: jest.fn().mockReturnValue('default'),
  spaceIdToNamespace: jest.fn().mockReturnValue(undefined),
};

const mockRateLimiter = {
  log: jest.fn(),
  isRateLimited: jest.fn().mockReturnValue(false),
  getLogs: jest.fn(),
};

const createMockCoreSetup = () => ({
  getStartServices: jest.fn().mockResolvedValue([
    {
      http: {
        basePath: {
          publicBaseUrl: KIBANA_URL,
        },
      },
    },
    {
      encryptedSavedObjects: mockEncryptedSavedObjectsClient,
      spaces: { spacesService: mockSpacesService },
    },
  ]),
});

const createMockContext = (
  currentUser: { username: string; profile_uid?: string } | null = {
    username: 'testuser',
    profile_uid: 'test-profile-uid',
  }
) => ({
  core: Promise.resolve({
    security: {
      authc: {
        getCurrentUser: jest.fn().mockReturnValue(currentUser),
      },
    },
    savedObjects: {
      getClient: jest.fn().mockReturnValue({}),
    },
  }),
  actions: Promise.resolve({
    getActionsClient: jest.fn().mockReturnValue(mockActionsClient),
  }),
});

describe('oauthCallbackRoute', () => {
  let router: ReturnType<typeof httpServiceMock.createRouter>;

  beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(connectorAuthCounter, 'add').mockImplementation(() => {});
    router = httpServiceMock.createRouter();
    (verifyAccessAndContext as jest.Mock).mockImplementation((_license, handler) => handler);

    // Restore mock implementations cleared by resetAllMocks
    (mockLogger.get as jest.Mock).mockReturnValue(mockLogger);
    mockRateLimiter.isRateLimited.mockReturnValue(false);
    mockSpacesService.spaceIdToNamespace.mockReturnValue(undefined);
    mockEncryptedSavedObjectsClient.getClient.mockReturnValue({
      getDecryptedAsInternalUser: jest.fn(),
    });
    mockActionsClient.evictClientPool.mockReset();

    MockOAuthStateClient.mockImplementation(() => mockOAuthStateClientInstance as never);
    MockUserConnectorTokenClient.mockImplementation(
      () => mockConnectorTokenClientInstance as never
    );
  });

  const registerRoute = (coreSetup = createMockCoreSetup()) => {
    const licenseState = licenseStateMock.create();
    oauthCallbackRoute(
      router,
      licenseState,
      configurationUtilities,
      mockLogger,
      coreSetup as never,
      mockRateLimiter as never
    );
    return router.get.mock.calls[0];
  };

  it('registers a GET route at the correct path', () => {
    registerRoute();

    const [config] = router.get.mock.calls[0];
    expect(config.path).toBe('/api/actions/connector/_oauth_callback');
    expect(config.options?.httpResponseLogRedact).toBe(true);
  });

  it('returns unauthorized when no current user', async () => {
    const [, handler] = registerRoute();
    const context = createMockContext(null);
    const req = httpServerMock.createKibanaRequest({ query: { code: 'abc', state: 'xyz' } });
    const res = httpServerMock.createResponseFactory();

    await handler(context, req, res);

    expect(res.unauthorized).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: {
          'content-type': 'text/html',
          'cache-control': 'no-store',
          'referrer-policy': 'no-referrer',
        },
      })
    );
  });

  it('returns error page when profile UID is missing', async () => {
    const [, handler] = registerRoute();
    const context = createMockContext({ username: 'testuser' });
    const req = httpServerMock.createKibanaRequest({ query: { code: 'abc', state: 'xyz' } });
    const res = httpServerMock.createResponseFactory();

    await handler(context, req, res);

    expect(res.ok).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: {
          'content-type': 'text/html',
          'cache-control': 'no-store',
          'referrer-policy': 'no-referrer',
        },
        body: expect.stringContaining('Unable to retrieve Kibana user profile ID'),
      })
    );
    expect(connectorAuthCounter.add).toHaveBeenCalledWith(1, {
      'auth.phase': 'authorize',
      'connector.auth_type': 'unknown',
      success: false,
      'error.type': 'other',
    });
    expect(mockRateLimiter.log).not.toHaveBeenCalled();
  });

  it('returns rate limit page when rate limited', async () => {
    mockRateLimiter.isRateLimited.mockReturnValue(true);

    const [, handler] = registerRoute();
    const context = createMockContext();
    const req = httpServerMock.createKibanaRequest({ query: { code: 'abc', state: 'xyz' } });
    const res = httpServerMock.createResponseFactory();

    await handler(context, req, res);
    expect(connectorAuthCounter.add).toHaveBeenCalledWith(1, {
      'auth.phase': 'authorize',
      'connector.auth_type': 'unknown',
      success: false,
      'error.type': 'rate_limited',
    });

    expect(mockRateLimiter.log).toHaveBeenCalledWith('test-profile-uid', 'callback');
    expect(res.ok).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: {
          'content-type': 'text/html',
          'cache-control': 'no-store',
          'referrer-policy': 'no-referrer',
        },
        body: expect.stringContaining('Too many authorization attempts'),
      })
    );
  });

  it('returns error page when OAuth error parameter is present', async () => {
    mockOAuthStateClientInstance.get.mockResolvedValue({
      id: 'state-id',
      state: 'valid-state',
      codeVerifier: 'test-verifier',
      connectorId: 'connector-1',
      spaceId: asSpaceId('default'),
      createdAt: '2025-01-01T00:00:00.000Z',
      expiresAt: '2025-01-01T00:10:00.000Z',
      createdBy: 'test-profile-uid',
    });

    const [, handler] = registerRoute();
    const context = createMockContext();
    const req = httpServerMock.createKibanaRequest({
      query: { error: 'access_denied', error_description: 'User cancelled', state: 'valid-state' },
    });
    const res = httpServerMock.createResponseFactory();

    await handler(context, req, res);

    expect(res.ok).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: { ...SECURITY_HEADERS, 'content-type': 'text/html' },
        body: expect.stringContaining('access_denied'),
      })
    );
  });

  it('returns error page when code is missing', async () => {
    mockOAuthStateClientInstance.get.mockResolvedValue({
      id: 'state-id',
      state: 'some-state',
      codeVerifier: 'test-verifier',
      connectorId: 'connector-1',
      spaceId: asSpaceId('default'),
      createdAt: '2025-01-01T00:00:00.000Z',
      expiresAt: '2025-01-01T00:10:00.000Z',
      createdBy: 'test-profile-uid',
    });

    const [, handler] = registerRoute();
    const context = createMockContext();
    const req = httpServerMock.createKibanaRequest({
      query: { state: 'some-state' },
    });
    const res = httpServerMock.createResponseFactory();

    await handler(context, req, res);

    expect(res.ok).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: { ...SECURITY_HEADERS, 'content-type': 'text/html' },
        body: expect.stringContaining('Missing required OAuth authorization code'),
      })
    );
  });

  it('returns error page when state is missing', async () => {
    const [, handler] = registerRoute();
    const context = createMockContext();
    const req = httpServerMock.createKibanaRequest({
      query: { code: 'auth-code' },
    });
    const res = httpServerMock.createResponseFactory();

    await handler(context, req, res);
    expect(connectorAuthCounter.add).toHaveBeenCalledWith(1, {
      'auth.phase': 'authorize',
      'connector.auth_type': 'unknown',
      success: false,
      'error.type': 'invalid',
    });

    expect(res.ok).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: { ...SECURITY_HEADERS, 'content-type': 'text/html' },
        body: expect.stringContaining('Authorization Failed'),
      })
    );
  });

  it('returns error page for invalid/not found state', async () => {
    mockOAuthStateClientInstance.get.mockResolvedValue(null);

    const [, handler] = registerRoute();
    const context = createMockContext();
    const req = httpServerMock.createKibanaRequest({
      query: { code: 'auth-code', state: 'invalid-state' },
    });
    const res = httpServerMock.createResponseFactory();

    await handler(context, req, res);
    expect(connectorAuthCounter.add).toHaveBeenCalledWith(1, {
      'auth.phase': 'authorize',
      'connector.auth_type': 'unknown',
      success: false,
      'error.type': 'invalid',
    });

    expect(res.ok).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.stringContaining('Invalid or expired state parameter'),
      })
    );
  });

  it.each(['https://attacker.example.com/', 'https://user@kibana.example.com/', 'not a url'])(
    'rejects invalid stored return URL %s before token exchange',
    async (kibanaReturnUrl) => {
      mockOAuthStateClientInstance.get.mockResolvedValue({
        id: 'state-id',
        connectorId: 'connector-1',
        kibanaReturnUrl,
        createdBy: 'test-profile-uid',
      });
      const [, handler] = registerRoute();
      const req = httpServerMock.createKibanaRequest({
        query: { code: 'auth-code', state: 'valid-state' },
      });
      const res = httpServerMock.createResponseFactory();
      await handler(createMockContext(), req, res);
      expect(res.redirected).not.toHaveBeenCalled();
      expect(res.ok).toHaveBeenCalledWith(
        expect.objectContaining({ body: expect.stringContaining('Invalid OAuth return URL') })
      );
      expect(mockRequestOAuthAuthorizationCodeToken).not.toHaveBeenCalled();
      expect(mockRequestEarsToken).not.toHaveBeenCalled();
    }
  );

  it('exchanges code for tokens and redirects on success', async () => {
    const credentialMutationOrder: string[] = [];
    const mockOAuthState = {
      id: 'state-id',
      state: 'valid-state',
      codeVerifier: 'test-verifier',
      connectorId: 'connector-1',
      kibanaReturnUrl: 'https://kibana.example.com/app/connectors',
      spaceId: asSpaceId('default'),
      createdAt: '2025-01-01T00:00:00.000Z',
      expiresAt: '2025-01-01T00:10:00.000Z',
      createdBy: 'test-profile-uid',
    };
    mockOAuthStateClientInstance.get.mockResolvedValue(mockOAuthState);

    const connectorEncryptedClient = {
      getDecryptedAsInternalUser: jest.fn().mockResolvedValue({
        attributes: {
          actionTypeId: '.google_drive',
          config: { tokenUrl: 'https://provider.example.com/token' },
          secrets: {
            clientId: 'client-id',
            clientSecret: 'client-secret',
            tokenUrl: 'https://provider.example.com/token',
          },
        },
      }),
    };
    mockEncryptedSavedObjectsClient.getClient.mockReturnValue(connectorEncryptedClient);

    mockRequestOAuthAuthorizationCodeToken.mockResolvedValue({
      tokenType: 'Bearer',
      accessToken: 'new-access-token',
      refreshToken: 'new-refresh-token',
      expiresIn: 3600,
    });

    mockActionsClient.evictClientPool.mockImplementation(async () => {
      credentialMutationOrder.push('evictClientPoolStarted');
      await Promise.resolve();
      credentialMutationOrder.push('evictClientPoolFinished');
    });
    mockConnectorTokenClientInstance.deleteConnectorTokens.mockImplementation(async () => {
      credentialMutationOrder.push('deleteConnectorTokens');
    });
    mockConnectorTokenClientInstance.createWithRefreshToken.mockImplementation(async () => {
      credentialMutationOrder.push('createWithRefreshToken');
    });

    const [, handler] = registerRoute();
    const context = createMockContext();
    const req = httpServerMock.createKibanaRequest({
      query: {
        code: 'auth-code',
        state: 'valid-state',
        scope: 'profile email https://www.googleapis.com/auth/drive.readonly',
      },
    });
    const res = httpServerMock.createResponseFactory();

    await handler(context, req, res);

    // Verify token exchange
    expect(mockRequestOAuthAuthorizationCodeToken).toHaveBeenCalledWith(
      'https://provider.example.com/token',
      mockLogger,
      expect.objectContaining({
        code: 'auth-code',
        redirectUri: `${KIBANA_URL}/api/actions/connector/_oauth_callback`,
        codeVerifier: mockOAuthState.codeVerifier,
        clientId: 'client-id',
        clientSecret: 'client-secret',
      }),
      configurationUtilities,
      true,
      undefined
    );

    // Verify token storage (skipRevocation: true — new token shares the same grant)
    expect(mockConnectorTokenClientInstance.deleteConnectorTokens).toHaveBeenCalledWith({
      connectorId: 'connector-1',
      tokenType: 'access_token',
      profileUid: 'test-profile-uid',
      skipRevocation: true,
    });
    expect(mockConnectorTokenClientInstance.createWithRefreshToken).toHaveBeenCalledWith({
      connectorId: 'connector-1',
      accessToken: 'Bearer new-access-token',
      refreshToken: 'new-refresh-token',
      expiresIn: 3600,
      refreshTokenExpiresIn: undefined,
      tokenType: 'access_token',
      profileUid: 'test-profile-uid',
    });

    // Verify state cleanup
    expect(mockOAuthStateClientInstance.delete).toHaveBeenCalledWith('state-id');

    // Verify redirect
    expect(res.redirected).toHaveBeenCalledWith({
      headers: {
        ...SECURITY_HEADERS,
        location:
          'https://kibana.example.com/app/connectors?oauth_authorization=success&connector_id=connector-1&status_code=200',
      },
    });
    expect(mockActionsClient.evictClientPool).toHaveBeenCalledWith('connector-1');
    expect(connectorAuthCounter.add).toHaveBeenCalledTimes(1);
    expect(connectorAuthCounter.add).toHaveBeenCalledWith(1, {
      'auth.phase': 'authorize',
      'connector.auth_type': 'none',
      'connector.type': '.google_drive',
      success: true,
    });
    expect(credentialMutationOrder).toEqual([
      'evictClientPoolStarted',
      'evictClientPoolFinished',
      'deleteConnectorTokens',
      'createWithRefreshToken',
    ]);
  });

  it('uses EARS token exchange when authType is set in config (not secrets)', async () => {
    mockOAuthStateClientInstance.get.mockResolvedValue({
      id: 'state-id',
      state: 'valid-state',
      codeVerifier: 'test-verifier',
      connectorId: 'connector-1',
      kibanaReturnUrl: 'https://kibana.example.com/app/connectors',
      spaceId: asSpaceId('default'),
      createdAt: '2025-01-01T00:00:00.000Z',
      expiresAt: '2025-01-01T00:10:00.000Z',
      createdBy: 'test-profile-uid',
    });
    mockEncryptedSavedObjectsClient.getClient.mockReturnValue({
      getDecryptedAsInternalUser: jest.fn().mockResolvedValue({
        attributes: {
          config: { authType: 'ears' },
          secrets: { provider: 'test-provider' },
        },
      }),
    });
    mockRequestEarsToken.mockResolvedValue({
      tokenType: 'Bearer',
      accessToken: 'ears-token',
      refreshToken: 'ears-refresh',
      expiresIn: 3600,
      refreshTokenExpiresIn: 7200,
      earsRequestId: 'req-1',
    });

    const [, handler] = registerRoute();
    const req = httpServerMock.createKibanaRequest({
      query: { code: 'auth-code', state: 'valid-state' },
    });
    const res = httpServerMock.createResponseFactory();

    await handler(createMockContext(), req, res);

    expect(mockRequestEarsToken).toHaveBeenCalledWith(
      'test-provider',
      mockLogger,
      expect.objectContaining({ code: 'auth-code', pkceVerifier: 'test-verifier' }),
      configurationUtilities
    );
    expect(mockRequestOAuthAuthorizationCodeToken).not.toHaveBeenCalled();
    expect(res.redirected).toHaveBeenCalledWith({
      headers: {
        ...SECURITY_HEADERS,
        location: expect.stringContaining(
          'oauth_authorization=success&connector_id=connector-1&status_code=200'
        ),
      },
    });
    // On re-auth the old saved object is removed without revoking the provider
    // grant (the new token shares the same grant).
    expect(mockConnectorTokenClientInstance.deleteConnectorTokens).toHaveBeenCalledWith(
      expect.objectContaining({ skipRevocation: true })
    );

    expect(mockLogger.info).toHaveBeenCalledWith(
      'EARS token_exchange success: connectorId=connector-1 provider=test-provider profileUid=test-profile-uid spaceId=default earsRequestId=req-1',
      { tags: ['ears', 'token_exchange', 'success'] }
    );
    // The state, authorization code, PKCE verifier and tokens must never be logged.
    const logged = JSON.stringify([
      (mockLogger.info as jest.Mock).mock.calls,
      (mockLogger.warn as jest.Mock).mock.calls,
      (mockLogger.error as jest.Mock).mock.calls,
      (mockLogger.debug as jest.Mock).mock.calls,
    ]);
    expect(logged).not.toContain('auth-code');
    expect(logged).not.toContain('valid-state');
    expect(logged).not.toContain('test-verifier');
    expect(logged).not.toContain('ears-token');
    expect(logged).not.toContain('ears-refresh');
  });

  it('logs a tagged failure line with the EARS status and request id when the EARS token exchange fails', async () => {
    mockOAuthStateClientInstance.get.mockResolvedValue({
      id: 'state-id',
      state: 'valid-state',
      codeVerifier: 'test-verifier',
      connectorId: 'connector-1',
      kibanaReturnUrl: 'https://kibana.example.com/app/connectors',
      spaceId: asSpaceId('default'),
      createdAt: '2025-01-01T00:00:00.000Z',
      expiresAt: '2025-01-01T00:10:00.000Z',
      createdBy: 'test-profile-uid',
    });
    mockEncryptedSavedObjectsClient.getClient.mockReturnValue({
      getDecryptedAsInternalUser: jest.fn().mockResolvedValue({
        attributes: {
          config: { authType: 'ears' },
          secrets: { provider: 'test-provider' },
        },
      }),
    });
    mockRequestEarsToken.mockRejectedValue(
      new EarsRequestError({
        message: 'Failed to request access token from auth redirect service',
        status: 400,
        earsRequestId: 'req-400',
      })
    );

    const [, handler] = registerRoute();
    const req = httpServerMock.createKibanaRequest({
      query: { code: 'auth-code', state: 'valid-state' },
    });
    const res = httpServerMock.createResponseFactory();

    await handler(createMockContext(), req, res);

    expect(mockLogger.warn).toHaveBeenCalledWith(
      'EARS token_exchange failure: connectorId=connector-1 provider=test-provider profileUid=test-profile-uid spaceId=default earsRequestId=req-400 status=400',
      { tags: ['ears', 'token_exchange', 'failure'] }
    );
    expect(mockLogger.error).toHaveBeenCalledWith(
      'OAuth callback failed: Failed to request access token from auth redirect service'
    );
    expect(mockConnectorTokenClientInstance.createWithRefreshToken).not.toHaveBeenCalled();
  });

  it('keeps the EARS request id on the failure line when storing the token fails after a successful exchange', async () => {
    mockOAuthStateClientInstance.get.mockResolvedValue({
      id: 'state-id',
      state: 'valid-state',
      codeVerifier: 'test-verifier',
      connectorId: 'connector-1',
      kibanaReturnUrl: 'https://kibana.example.com/app/connectors',
      spaceId: asSpaceId('default'),
      createdAt: '2025-01-01T00:00:00.000Z',
      expiresAt: '2025-01-01T00:10:00.000Z',
      createdBy: 'test-profile-uid',
    });
    mockEncryptedSavedObjectsClient.getClient.mockReturnValue({
      getDecryptedAsInternalUser: jest.fn().mockResolvedValue({
        attributes: {
          config: { authType: 'ears' },
          secrets: { provider: 'test-provider' },
        },
      }),
    });
    mockRequestEarsToken.mockResolvedValue({
      tokenType: 'Bearer',
      accessToken: 'ears-token',
      expiresIn: 3600,
      refreshToken: 'ears-refresh',
      refreshTokenExpiresIn: 7200,
      earsRequestId: 'req-1',
    });
    mockConnectorTokenClientInstance.createWithRefreshToken.mockRejectedValue(
      new Error('storage failed')
    );

    const [, handler] = registerRoute();
    const req = httpServerMock.createKibanaRequest({
      query: { code: 'auth-code', state: 'valid-state' },
    });
    await handler(createMockContext(), req, httpServerMock.createResponseFactory());

    expect(mockLogger.warn).toHaveBeenCalledWith(
      'EARS token_exchange failure: connectorId=connector-1 provider=test-provider profileUid=test-profile-uid spaceId=default earsRequestId=req-1 reason="storage failed"',
      { tags: ['ears', 'token_exchange', 'failure'] }
    );
  });

  it('logs only a failure line when deleting the OAuth state fails after the token was stored', async () => {
    mockOAuthStateClientInstance.get.mockResolvedValue({
      id: 'state-id',
      state: 'valid-state',
      codeVerifier: 'test-verifier',
      connectorId: 'connector-1',
      kibanaReturnUrl: 'https://kibana.example.com/app/connectors',
      spaceId: asSpaceId('default'),
      createdAt: '2025-01-01T00:00:00.000Z',
      expiresAt: '2025-01-01T00:10:00.000Z',
      createdBy: 'test-profile-uid',
    });
    mockEncryptedSavedObjectsClient.getClient.mockReturnValue({
      getDecryptedAsInternalUser: jest.fn().mockResolvedValue({
        attributes: {
          config: { authType: 'ears' },
          secrets: { provider: 'test-provider' },
        },
      }),
    });
    mockRequestEarsToken.mockResolvedValue({
      tokenType: 'Bearer',
      accessToken: 'ears-token',
      expiresIn: 3600,
      refreshToken: 'ears-refresh',
      refreshTokenExpiresIn: 7200,
      earsRequestId: 'req-1',
    });
    mockOAuthStateClientInstance.delete.mockRejectedValueOnce(new Error('delete failed'));

    const [, handler] = registerRoute();
    const req = httpServerMock.createKibanaRequest({
      query: { code: 'auth-code', state: 'valid-state' },
    });
    await handler(createMockContext(), req, httpServerMock.createResponseFactory());

    expect(mockLogger.warn).toHaveBeenCalledWith(
      'EARS token_exchange failure: connectorId=connector-1 provider=test-provider profileUid=test-profile-uid spaceId=default earsRequestId=req-1 reason="delete failed"',
      { tags: ['ears', 'token_exchange', 'failure'] }
    );
    expect(mockLogger.info).not.toHaveBeenCalledWith(
      expect.stringContaining('EARS token_exchange success'),
      expect.anything()
    );
  });

  it('logs the underlying error and redirects with a generic message on token exchange failure', async () => {
    const mockOAuthState = {
      id: 'state-id',
      state: 'valid-state',
      codeVerifier: 'test-verifier',
      connectorId: 'connector-1',
      kibanaReturnUrl: 'https://kibana.example.com/app/connectors',
      spaceId: asSpaceId('default'),
      createdAt: '2025-01-01T00:00:00.000Z',
      expiresAt: '2025-01-01T00:10:00.000Z',
      createdBy: 'test-profile-uid',
    };
    mockOAuthStateClientInstance.get.mockResolvedValue(mockOAuthState);

    const connectorEncryptedClient = {
      getDecryptedAsInternalUser: jest.fn().mockResolvedValue({
        attributes: {
          config: {},
          secrets: {
            clientId: 'client-id',
            clientSecret: 'client-secret',
            tokenUrl: 'https://provider.example.com/token',
          },
        },
      }),
    };
    mockEncryptedSavedObjectsClient.getClient.mockReturnValue(connectorEncryptedClient);

    mockRequestOAuthAuthorizationCodeToken.mockRejectedValue(new Error('Token exchange failed'));

    const [, handler] = registerRoute();
    const context = createMockContext();
    const req = httpServerMock.createKibanaRequest({
      query: { code: 'auth-code', state: 'valid-state' },
    });
    const res = httpServerMock.createResponseFactory();

    await handler(context, req, res);

    expect(mockLogger.error).toHaveBeenCalledWith('OAuth callback failed: Token exchange failed');
    expect(
      (mockLogger.warn as jest.Mock).mock.calls.filter(
        ([, meta]: [unknown, { tags?: string[] } | undefined]) => meta?.tags?.includes('ears')
      )
    ).toEqual([]);
    expect(connectorAuthCounter.add).toHaveBeenCalledWith(1, {
      'auth.phase': 'authorize',
      'connector.auth_type': 'none',
      success: false,
      'error.type': 'other',
    });
    expect(res.redirected).toHaveBeenCalledWith({
      headers: {
        ...SECURITY_HEADERS,
        location:
          'https://kibana.example.com/app/connectors?oauth_authorization=error&connector_id=connector-1&status_code=500&error=OAuth+authorization+failed',
      },
    });
  });

  it('redirects with a generic error when connector is missing required OAuth config', async () => {
    const mockOAuthState = {
      id: 'state-id',
      state: 'valid-state',
      codeVerifier: 'test-verifier',
      connectorId: 'connector-1',
      kibanaReturnUrl: 'https://kibana.example.com/app/connectors',
      spaceId: asSpaceId('default'),
      createdAt: '2025-01-01T00:00:00.000Z',
      expiresAt: '2025-01-01T00:10:00.000Z',
      createdBy: 'test-profile-uid',
    };
    mockOAuthStateClientInstance.get.mockResolvedValue(mockOAuthState);

    const connectorEncryptedClient = {
      getDecryptedAsInternalUser: jest.fn().mockResolvedValue({
        attributes: {
          config: {},
          secrets: { clientId: 'client-id' }, // missing clientSecret and tokenUrl
        },
      }),
    };
    mockEncryptedSavedObjectsClient.getClient.mockReturnValue(connectorEncryptedClient);

    const [, handler] = registerRoute();
    const context = createMockContext();
    const req = httpServerMock.createKibanaRequest({
      query: { code: 'auth-code', state: 'valid-state' },
    });
    const res = httpServerMock.createResponseFactory();

    await handler(context, req, res);

    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.stringContaining(
        'OAuth callback failed: Connector missing required OAuth configuration'
      )
    );
    expect(res.redirected).toHaveBeenCalledWith({
      headers: {
        ...SECURITY_HEADERS,
        location:
          'https://kibana.example.com/app/connectors?oauth_authorization=error&connector_id=connector-1&status_code=500&error=OAuth+authorization+failed',
      },
    });
  });

  describe.each([
    ['the default space', undefined],
    ['a space other than default', 'space-1'],
  ])('when the connector has outbound off, in %s', (_label, namespace) => {
    it('does not exchange the code and reads the connector in its own space', async () => {
      mockOAuthStateClientInstance.get.mockResolvedValue({
        id: 'state-id',
        state: 'valid-state',
        codeVerifier: 'test-verifier',
        connectorId: 'connector-1',
        kibanaReturnUrl: 'https://kibana.example.com/app/connectors',
        spaceId: asSpaceId(namespace ?? 'default'),
        createdAt: '2025-01-01T00:00:00.000Z',
        expiresAt: '2025-01-01T00:10:00.000Z',
        createdBy: 'test-profile-uid',
      });
      mockSpacesService.spaceIdToNamespace.mockReturnValue(namespace);
      const getDecryptedAsInternalUser = jest.fn().mockResolvedValue({
        attributes: {
          // A real dual type id, because only dual types can have outbound turned off.
          actionTypeId: SLACK_CONNECTOR_TYPE_ID,
          config: { outboundEnabled: false },
          secrets: {},
        },
      });
      mockEncryptedSavedObjectsClient.getClient.mockReturnValue({ getDecryptedAsInternalUser });

      const [, handler] = registerRoute();
      const req = httpServerMock.createKibanaRequest({
        query: { code: 'auth-code', state: 'valid-state' },
      });
      const res = httpServerMock.createResponseFactory();

      await handler(createMockContext(), req, res);

      expect(getDecryptedAsInternalUser).toHaveBeenCalledWith('action', 'connector-1', {
        namespace,
      });
      expect(mockRequestOAuthAuthorizationCodeToken).not.toHaveBeenCalled();
      expect(mockConnectorTokenClientInstance.createWithRefreshToken).not.toHaveBeenCalled();
      expect(connectorAuthCounter.add).toHaveBeenCalledWith(
        1,
        expect.objectContaining({ 'connector.type': SLACK_CONNECTOR_TYPE_ID, success: false })
      );
      expect(res.redirected).toHaveBeenCalledWith({
        headers: {
          ...SECURITY_HEADERS,
          location: expect.stringContaining('status_code=400'),
        },
      });
    });
  });

  describe('object-level security', () => {
    const acl: StoredAcl = {
      version: [1],
      owner: { type: ['user'], id: ['u_owner'] },
      general: { access: ['use'] },
      entries: [],
    };
    const securityService = securityServiceMock.createStart();
    const scopedOls = securityServiceMock.createScopedOls();
    const ols = securityServiceMock.createOls();

    const createCoreSetupWithSecurity = () => {
      const coreSetup = createMockCoreSetup();
      coreSetup.getStartServices.mockResolvedValue([
        {
          http: { basePath: { publicBaseUrl: KIBANA_URL } },
          security: securityService,
        },
        {
          encryptedSavedObjects: mockEncryptedSavedObjectsClient,
          spaces: { spacesService: mockSpacesService },
        },
      ]);
      return coreSetup;
    };

    const mockStoredConnector = (authMode?: 'per-user' | 'shared') => {
      mockOAuthStateClientInstance.get.mockResolvedValue({
        id: 'state-id',
        state: 'valid-state',
        codeVerifier: 'test-verifier',
        connectorId: 'connector-1',
        kibanaReturnUrl: 'https://kibana.example.com/app/connectors',
        spaceId: asSpaceId('space-1'),
        createdAt: '2025-01-01T00:00:00.000Z',
        expiresAt: '2025-01-01T00:10:00.000Z',
        createdBy: 'test-profile-uid',
      });
      mockSpacesService.spaceIdToNamespace.mockReturnValue('space-1');
      const storedConnector = {
        id: 'connector-1',
        type: 'action',
        references: [],
        attributes: {
          actionTypeId: '.google_drive',
          config: { tokenUrl: 'https://provider.example.com/token' },
          secrets: {
            clientId: 'client-id',
            clientSecret: 'client-secret',
            tokenUrl: 'https://provider.example.com/token',
          },
          ...(authMode ? { authMode } : {}),
        },
        acl,
      };
      mockEncryptedSavedObjectsClient.getClient.mockReturnValue({
        getDecryptedAsInternalUser: jest.fn().mockResolvedValue(storedConnector),
      });
      mockRequestOAuthAuthorizationCodeToken.mockResolvedValue({
        tokenType: 'Bearer',
        accessToken: 'new-access-token',
        refreshToken: 'new-refresh-token',
        expiresIn: 3600,
      });
    };

    const runCallback = async () => {
      const [, handler] = registerRoute(createCoreSetupWithSecurity());
      const req = httpServerMock.createKibanaRequest({
        query: { code: 'auth-code', state: 'valid-state' },
      });
      const res = httpServerMock.createResponseFactory();
      await handler(createMockContext(), req, res);
      return res;
    };

    beforeEach(() => {
      ols.asScoped.mockReturnValue(scopedOls);
      securityService.authz.ols = ols;
      scopedOls.authorizeObjectAccess.mockResolvedValue(
        new Map([['connector-1', { status: 'allowed' }]])
      );
    });

    afterEach(() => {
      securityService.authz.ols = null;
    });

    it('decides execute in the space of the OAuth state for a per-user connector', async () => {
      mockStoredConnector('per-user');

      await runCallback();

      expect(scopedOls.authorizeObjectAccess).toHaveBeenCalledWith({
        type: 'action',
        spaceId: 'space-1',
        operation: 'execute',
        objects: [{ id: 'connector-1', acl }],
      });
      expect(mockRequestOAuthAuthorizationCodeToken).toHaveBeenCalled();
      expect(mockConnectorTokenClientInstance.createWithRefreshToken).toHaveBeenCalled();
    });

    it('decides edit for a shared connector', async () => {
      mockStoredConnector('shared');

      await runCallback();

      expect(scopedOls.authorizeObjectAccess).toHaveBeenCalledWith(
        expect.objectContaining({ operation: 'edit' })
      );
    });

    it('requests no token and stores none when the caller cannot use the connector', async () => {
      mockStoredConnector('per-user');
      scopedOls.authorizeObjectAccess.mockResolvedValue(
        new Map([['connector-1', { status: 'forbidden', operation: 'execute' }]])
      );

      const res = await runCallback();

      expect(mockRequestOAuthAuthorizationCodeToken).not.toHaveBeenCalled();
      expect(mockRequestEarsToken).not.toHaveBeenCalled();
      expect(mockConnectorTokenClientInstance.deleteConnectorTokens).not.toHaveBeenCalled();
      expect(mockConnectorTokenClientInstance.createWithRefreshToken).not.toHaveBeenCalled();
      expect(res.redirected).toHaveBeenCalledWith({
        headers: {
          ...SECURITY_HEADERS,
          location: expect.stringContaining('status_code=403'),
        },
      });
    });

    it('reports a hidden connector as missing', async () => {
      mockStoredConnector('shared');
      scopedOls.authorizeObjectAccess.mockResolvedValue(
        new Map([['connector-1', { status: 'not_found' }]])
      );

      const res = await runCallback();

      expect(mockRequestOAuthAuthorizationCodeToken).not.toHaveBeenCalled();
      expect(mockConnectorTokenClientInstance.createWithRefreshToken).not.toHaveBeenCalled();
      expect(res.redirected).toHaveBeenCalledWith({
        headers: {
          ...SECURITY_HEADERS,
          location: expect.stringContaining('status_code=404'),
        },
      });
    });

    it('leaves the flow unchanged while object-level security is disabled', async () => {
      securityService.authz.ols = null;
      mockStoredConnector('per-user');

      await runCallback();

      expect(ols.asScoped).not.toHaveBeenCalled();
      expect(mockRequestOAuthAuthorizationCodeToken).toHaveBeenCalled();
      expect(mockConnectorTokenClientInstance.createWithRefreshToken).toHaveBeenCalled();
    });
  });

  it('rejects callback when createdBy does not match the current user', async () => {
    mockOAuthStateClientInstance.get.mockResolvedValue({
      id: 'state-id',
      state: 'valid-state',
      codeVerifier: 'test-verifier',
      connectorId: 'connector-1',
      kibanaReturnUrl: 'https://kibana.example.com/app/connectors',
      spaceId: asSpaceId('default'),
      createdAt: '2025-01-01T00:00:00.000Z',
      expiresAt: '2025-01-01T00:10:00.000Z',
      createdBy: 'different-profile-uid',
    });

    const [, handler] = registerRoute();
    const context = createMockContext();
    const req = httpServerMock.createKibanaRequest({
      query: { code: 'auth-code', state: 'valid-state' },
    });
    const res = httpServerMock.createResponseFactory();

    await handler(context, req, res);

    expect(connectorAuthCounter.add).toHaveBeenCalledWith(1, {
      'auth.phase': 'authorize',
      'connector.auth_type': 'unknown',
      success: false,
      'error.type': 'user_mismatch',
    });
    expect(mockRequestOAuthAuthorizationCodeToken).not.toHaveBeenCalled();
    expect(mockConnectorTokenClientInstance.createWithRefreshToken).not.toHaveBeenCalled();
    expect(res.redirected).toHaveBeenCalledWith({
      headers: {
        ...SECURITY_HEADERS,
        location: expect.stringContaining(
          'oauth_authorization=error&connector_id=connector-1&status_code=403'
        ),
      },
    });
  });

  it('rejects callback when oauth_state has no createdBy', async () => {
    mockOAuthStateClientInstance.get.mockResolvedValue({
      id: 'state-id',
      state: 'valid-state',
      codeVerifier: 'test-verifier',
      connectorId: 'connector-1',
      kibanaReturnUrl: 'https://kibana.example.com/app/connectors',
      spaceId: asSpaceId('default'),
      createdAt: '2025-01-01T00:00:00.000Z',
      expiresAt: '2025-01-01T00:10:00.000Z',
    });

    const [, handler] = registerRoute();
    const context = createMockContext();
    const req = httpServerMock.createKibanaRequest({
      query: { code: 'auth-code', state: 'valid-state' },
    });
    const res = httpServerMock.createResponseFactory();

    await handler(context, req, res);

    expect(mockRequestOAuthAuthorizationCodeToken).not.toHaveBeenCalled();
    expect(mockConnectorTokenClientInstance.createWithRefreshToken).not.toHaveBeenCalled();
    expect(res.redirected).toHaveBeenCalledWith({
      headers: {
        ...SECURITY_HEADERS,
        location: expect.stringContaining(
          'oauth_authorization=error&connector_id=connector-1&status_code=403'
        ),
      },
    });
  });

  it('redirects with Boom error status code when token storage throws a Boom error', async () => {
    const Boom = await import('@hapi/boom');

    mockOAuthStateClientInstance.get.mockResolvedValue({
      id: 'state-id',
      state: 'valid-state',
      codeVerifier: 'test-verifier',
      connectorId: 'connector-1',
      kibanaReturnUrl: 'https://kibana.example.com/app/connectors',
      spaceId: asSpaceId('default'),
      createdAt: '2025-01-01T00:00:00.000Z',
      expiresAt: '2025-01-01T00:10:00.000Z',
      createdBy: 'test-profile-uid',
    });
    mockEncryptedSavedObjectsClient.getClient.mockReturnValue({
      getDecryptedAsInternalUser: jest.fn().mockResolvedValue({
        attributes: {
          config: {},
          secrets: {
            clientId: 'client-id',
            clientSecret: 'client-secret',
            tokenUrl: 'https://provider.example.com/token',
          },
        },
      }),
    });
    mockRequestOAuthAuthorizationCodeToken.mockResolvedValue({
      tokenType: 'Bearer',
      accessToken: 'token',
      expiresIn: 3600,
    });
    mockConnectorTokenClientInstance.deleteConnectorTokens.mockRejectedValue(
      Boom.forbidden('Unable to create user_connector_token')
    );

    const [, handler] = registerRoute();
    const req = httpServerMock.createKibanaRequest({
      query: { code: 'auth-code', state: 'valid-state' },
    });
    const res = httpServerMock.createResponseFactory();

    await handler(createMockContext(), req, res);

    expect(res.redirected).toHaveBeenCalledWith({
      headers: {
        ...SECURITY_HEADERS,
        location: expect.stringContaining('status_code=403'),
      },
    });
    expect(res.redirected).toHaveBeenCalledWith({
      headers: {
        ...SECURITY_HEADERS,
        location: expect.stringContaining('oauth_authorization=error'),
      },
    });
  });

  it('builds and passes tokenResponseOptions when secrets contain custom token paths', async () => {
    const mockOAuthState = {
      id: 'state-id',
      state: 'valid-state',
      codeVerifier: 'test-verifier',
      connectorId: 'connector-1',
      kibanaReturnUrl: 'https://kibana.example.com/app/connectors',
      spaceId: asSpaceId('default'),
      createdAt: '2025-01-01T00:00:00.000Z',
      expiresAt: '2025-01-01T00:10:00.000Z',
      createdBy: 'test-profile-uid',
    };
    mockOAuthStateClientInstance.get.mockResolvedValue(mockOAuthState);

    const connectorEncryptedClient = {
      getDecryptedAsInternalUser: jest.fn().mockResolvedValue({
        attributes: {
          config: { tokenUrl: 'https://slack.com/api/oauth.v2.access' },
          secrets: {
            clientId: 'slack-client-id',
            clientSecret: 'slack-client-secret',
            tokenUrl: 'https://slack.com/api/oauth.v2.access',
            accessTokenPath: 'authed_user.access_token',
            tokenType: 'bearer',
          },
        },
      }),
    };
    mockEncryptedSavedObjectsClient.getClient.mockReturnValue(connectorEncryptedClient);

    mockRequestOAuthAuthorizationCodeToken.mockResolvedValue({
      tokenType: 'bearer',
      accessToken: 'xoxp-slack-user-token',
      refreshToken: undefined,
      expiresIn: undefined,
    });

    mockConnectorTokenClientInstance.deleteConnectorTokens.mockResolvedValue(undefined);
    mockConnectorTokenClientInstance.createWithRefreshToken.mockResolvedValue(undefined);

    const [, handler] = registerRoute();
    const context = createMockContext();
    const req = httpServerMock.createKibanaRequest({
      query: { code: 'slack-auth-code', state: 'valid-state' },
    });
    const res = httpServerMock.createResponseFactory();

    await handler(context, req, res);

    expect(mockRequestOAuthAuthorizationCodeToken).toHaveBeenCalledWith(
      'https://slack.com/api/oauth.v2.access',
      mockLogger,
      expect.objectContaining({
        code: 'slack-auth-code',
        clientId: 'slack-client-id',
        clientSecret: 'slack-client-secret',
      }),
      configurationUtilities,
      true,
      {
        accessTokenPath: 'authed_user.access_token',
        tokenTypePath: undefined,
        tokenType: 'bearer',
      }
    );

    expect(mockConnectorTokenClientInstance.createWithRefreshToken).toHaveBeenCalledWith(
      expect.objectContaining({
        accessToken: 'bearer xoxp-slack-user-token',
      })
    );

    expect(res.redirected).toHaveBeenCalledWith({
      headers: {
        ...SECURITY_HEADERS,
        location: expect.stringContaining('oauth_authorization=success'),
      },
    });
  });

  it('redirects with SavedObjectsClient error status code when token storage throws an SO error', async () => {
    const { SavedObjectsErrorHelpers } = await import('@kbn/core/server');

    mockOAuthStateClientInstance.get.mockResolvedValue({
      id: 'state-id',
      state: 'valid-state',
      codeVerifier: 'test-verifier',
      connectorId: 'connector-1',
      kibanaReturnUrl: 'https://kibana.example.com/app/connectors',
      spaceId: asSpaceId('default'),
      createdAt: '2025-01-01T00:00:00.000Z',
      expiresAt: '2025-01-01T00:10:00.000Z',
      createdBy: 'test-profile-uid',
    });
    mockEncryptedSavedObjectsClient.getClient.mockReturnValue({
      getDecryptedAsInternalUser: jest.fn().mockResolvedValue({
        attributes: {
          config: {},
          secrets: {
            clientId: 'client-id',
            clientSecret: 'client-secret',
            tokenUrl: 'https://provider.example.com/token',
          },
        },
      }),
    });
    mockRequestOAuthAuthorizationCodeToken.mockResolvedValue({
      tokenType: 'Bearer',
      accessToken: 'token',
      expiresIn: 3600,
    });
    mockConnectorTokenClientInstance.deleteConnectorTokens.mockRejectedValue(
      SavedObjectsErrorHelpers.decorateForbiddenError(new Error('Forbidden'))
    );

    const [, handler] = registerRoute();
    const req = httpServerMock.createKibanaRequest({
      query: { code: 'auth-code', state: 'valid-state' },
    });
    const res = httpServerMock.createResponseFactory();

    await handler(createMockContext(), req, res);

    expect(res.redirected).toHaveBeenCalledWith({
      headers: {
        ...SECURITY_HEADERS,
        location: expect.stringContaining('status_code=403'),
      },
    });
    expect(res.redirected).toHaveBeenCalledWith({
      headers: {
        ...SECURITY_HEADERS,
        location: expect.stringContaining('oauth_authorization=error'),
      },
    });
  });

  it('defaults to status_code=500 when the error is a plain Error', async () => {
    mockOAuthStateClientInstance.get.mockResolvedValue({
      id: 'state-id',
      state: 'valid-state',
      codeVerifier: 'test-verifier',
      connectorId: 'connector-1',
      kibanaReturnUrl: 'https://kibana.example.com/app/connectors',
      spaceId: asSpaceId('default'),
      createdAt: '2025-01-01T00:00:00.000Z',
      expiresAt: '2025-01-01T00:10:00.000Z',
      createdBy: 'test-profile-uid',
    });
    mockEncryptedSavedObjectsClient.getClient.mockReturnValue({
      getDecryptedAsInternalUser: jest.fn().mockResolvedValue({
        attributes: {
          config: {},
          secrets: {
            clientId: 'client-id',
            clientSecret: 'client-secret',
            tokenUrl: 'https://provider.example.com/token',
          },
        },
      }),
    });
    mockRequestOAuthAuthorizationCodeToken.mockResolvedValue({
      tokenType: 'Bearer',
      accessToken: 'token',
      expiresIn: 3600,
    });
    mockConnectorTokenClientInstance.deleteConnectorTokens.mockRejectedValue(
      new Error('Something went wrong')
    );

    const [, handler] = registerRoute();
    const req = httpServerMock.createKibanaRequest({
      query: { code: 'auth-code', state: 'valid-state' },
    });
    const res = httpServerMock.createResponseFactory();

    await handler(createMockContext(), req, res);

    expect(res.redirected).toHaveBeenCalledWith({
      headers: {
        ...SECURITY_HEADERS,
        location: expect.stringContaining('status_code=500'),
      },
    });
  });

  it('calls verifyAccessAndContext with the license state', () => {
    const licenseState = licenseStateMock.create();
    oauthCallbackRoute(
      router,
      licenseState,
      configurationUtilities,
      mockLogger,
      createMockCoreSetup() as never,
      mockRateLimiter as never
    );

    expect(verifyAccessAndContext).toHaveBeenCalledWith(licenseState, expect.any(Function));
  });
});
