/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import sinon from 'sinon';
import { loggerMock } from '@kbn/logging-mocks';
import { AuthTypeRegistry, registerAuthTypes } from '../auth_types';
import type { CloudSetup } from '@kbn/cloud-plugin/server';
import {
  buildUserAgent,
  getAxiosInstanceWithAuth,
  getCredentialWithAuth,
  UnsupportedAuthProducerError,
} from './get_axios_instance';
import { actionsConfigMock } from '../actions_config.mock';
import { connectorAuthCounter } from './connector_metrics';
import { AllowlistDeniedError } from './single_file_connectors/connector_network_errors';
import { classifyConnectorFailure } from './single_file_connectors/classify_connector_failure';
import { getCustomAgents } from './get_custom_agents';
import { connectorTokenClientMock } from './connector_token_client.mock';
import { requestOAuthClientCredentialsToken } from './request_oauth_client_credentials_token';
import { getOAuthAuthorizationCodeAccessToken } from './get_oauth_authorization_code_access_token';
import { PFX } from '@kbn/connector-specs/src/auth_types/pfx';
import type { NormalizedAuthType } from '@kbn/connector-specs';

jest.mock('./get_custom_agents', () => ({
  getCustomAgents: jest.fn().mockReturnValue({
    httpAgent: undefined,
    httpsAgent: undefined,
  }),
}));

jest.mock('./request_oauth_client_credentials_token', () => ({
  requestOAuthClientCredentialsToken: jest.fn(),
}));

jest.mock('./get_oauth_authorization_code_access_token', () => ({
  getOAuthAuthorizationCodeAccessToken: jest.fn(),
}));

let clock: sinon.SinonFakeTimers;

const logger = loggerMock.create();
const connectorTokenClient = connectorTokenClientMock.create();

describe('getAxiosInstance', () => {
  const configurationUtilities = actionsConfigMock.create();
  const authTypeRegistry = new AuthTypeRegistry();
  registerAuthTypes(authTypeRegistry);

  // remove this when PFX is re-enabled in the exports
  authTypeRegistry.register(PFX as NormalizedAuthType);

  beforeAll(() => {
    clock = sinon.useFakeTimers(new Date('2021-01-01T12:00:00.000Z'));
  });
  afterAll(() => clock.restore());
  beforeEach(() => {
    jest.clearAllMocks();
    clock.reset();
  });

  test('returns axios instance with no auth when no authType is specified', async () => {
    const getAxios = getAxiosInstanceWithAuth({
      authTypeRegistry,
      configurationUtilities,
      logger,
    });
    const result = await getAxios({ connectorId: '1', secrets: {} });

    expect(result).not.toBeUndefined();
    expect(result!.defaults.auth).toBeUndefined();
  });

  test('uses caller-provided maxContentLength when specified', async () => {
    const getAxios = getAxiosInstanceWithAuth({
      authTypeRegistry,
      configurationUtilities,
      logger,
    });
    const result = await getAxios({
      connectorId: '1',
      secrets: {},
      maxContentLength: 20 * 1024 * 1024,
    });

    expect(result.defaults.maxContentLength).toBe(20 * 1024 * 1024);
  });

  test('logs maxContentLength failures with available Axios response metadata', async () => {
    const getAxios = getAxiosInstanceWithAuth({
      authTypeRegistry,
      configurationUtilities,
      logger,
    });
    const result = await getAxios({
      connectorId: '1',
      secrets: {},
      maxContentLength: 20 * 1024 * 1024,
    });

    const error = new Error('maxContentLength size of 20971520 exceeded') as Error & {
      code?: string;
      response?: { status?: number; headers?: Record<string, string> };
      request?: { res?: { headers?: Record<string, string> } };
    };
    error.code = 'ERR_BAD_RESPONSE';
    error.response = {
      status: 200,
      headers: {
        'content-length': '104857600',
        'content-type': 'application/octet-stream',
        'set-cookie': 'secret-cookie',
      },
    };
    error.request = {
      res: {
        headers: {
          'Content-Length': '104857600',
          server: 'test',
          cookie: 'secret-cookie',
        },
      },
    };

    // @ts-expect-error accessing internal axios interceptor handlers
    const rejectionHandler = result!.interceptors.response.handlers[0].rejected as Function;
    await expect(rejectionHandler(error)).rejects.toBe(error);

    expect(logger.debug).toHaveBeenCalledWith(
      'Actions Axios request exceeded maxContentLength: maxContentLength size of 20971520 exceeded; metadata: {"connectorId":"1","configuredMaxContentLength":20971520,"errorCode":"ERR_BAD_RESPONSE","responseStatus":200,"responseHeaders":{"content-length":"104857600","content-type":"application/octet-stream"},"requestResponseHeaders":{"Content-Length":"104857600"}}'
    );
  });

  test('throws error when auth type is not supported', async () => {
    const getAxios = getAxiosInstanceWithAuth({
      authTypeRegistry,
      configurationUtilities,
      logger,
    });
    await expect(
      getAxios({ connectorId: '1', secrets: { authType: 'foo' } })
    ).rejects.toThrowErrorMatchingInlineSnapshot(`"Auth type \\"foo\\" is not registered."`);
    expect(logger.error).toHaveBeenCalledWith(
      `Error getting configured axios instance configured for auth type "foo": Auth type "foo" is not registered. `
    );
  });

  test('throws when getting credentials for an auth type without getAuthHeaders', async () => {
    const getCredential = getCredentialWithAuth({
      authTypeRegistry,
      configurationUtilities,
      logger,
    });
    const credential = getCredential({
      connectorId: '1',
      secrets: { authType: 'oauth_password' },
    });

    await expect(credential.getAuthHeaders()).rejects.toBeInstanceOf(UnsupportedAuthProducerError);
  });

  test('returns axios instance configured for basic auth', async () => {
    const getAxios = getAxiosInstanceWithAuth({
      authTypeRegistry,
      configurationUtilities,
      logger,
    });
    const result = await getAxios({
      connectorId: '1',
      secrets: { authType: 'basic', username: 'user', password: 'pass' },
    });

    expect(result).not.toBeUndefined();
    expect(result!.defaults.auth).toEqual({ username: 'user', password: 'pass' });

    // @ts-expect-error
    expect(result!.interceptors.request.handlers.length).toBe(2);

    // @ts-expect-error
    const result2 = result!.interceptors.request.handlers[0].fulfilled({ url: 'http://test1' });
    expect(getCustomAgents).toHaveBeenCalledWith(configurationUtilities, logger, 'http://test1');
  });

  test('returns axios instance configured for bearer auth', async () => {
    const getAxios = getAxiosInstanceWithAuth({
      authTypeRegistry,
      configurationUtilities,
      logger,
    });
    const result = await getAxios({
      connectorId: '1',
      secrets: { authType: 'bearer', token: 'abcdxyz' },
    });

    expect(result).not.toBeUndefined();
    expect(result!.defaults.auth).toBeUndefined();
    expect(result!.defaults.headers.common).toEqual(
      expect.objectContaining({
        Authorization: 'Bearer abcdxyz',
      })
    );

    // @ts-expect-error
    expect(result!.interceptors.request.handlers.length).toBe(2);

    // @ts-expect-error
    const result2 = result!.interceptors.request.handlers[0].fulfilled({ url: 'http://test2' });
    expect(getCustomAgents).toHaveBeenCalledWith(configurationUtilities, logger, 'http://test2');
  });

  test('returns axios instance configured for api_key_header auth', async () => {
    const getAxios = getAxiosInstanceWithAuth({
      authTypeRegistry,
      configurationUtilities,
      logger,
    });
    const result = await getAxios({
      connectorId: '1',
      secrets: {
        authType: 'api_key_header',
        'X-Custom-Auth': 'i-am-a-custom-auth-string',
      },
    });

    expect(result).not.toBeUndefined();
    expect(result!.defaults.auth).toBeUndefined();
    expect(result!.defaults.headers.common).toEqual(
      expect.objectContaining({
        'X-Custom-Auth': 'i-am-a-custom-auth-string',
      })
    );

    // @ts-expect-error
    expect(result!.interceptors.request.handlers.length).toBe(2);

    // @ts-expect-error
    const result2 = result!.interceptors.request.handlers[0].fulfilled({ url: 'http://test3' });
    expect(getCustomAgents).toHaveBeenCalledWith(configurationUtilities, logger, 'http://test3');
  });

  test('returns axios instance configured for api_key_header auth and additional headers', async () => {
    const getAxios = getAxiosInstanceWithAuth({
      authTypeRegistry,
      configurationUtilities,
      logger,
    });
    const result = await getAxios({
      additionalHeaders: {
        'X-Custom-Header': 'i-am-a-custom-header-string',
        'X-Version': '1.0.0',
      },
      connectorId: '1',
      secrets: {
        authType: 'api_key_header',
        'X-Custom-Auth': 'i-am-a-custom-auth-string',
      },
    });

    expect(result).not.toBeUndefined();
    expect(result!.defaults.auth).toBeUndefined();
    expect(result!.defaults.headers.common).toEqual(
      expect.objectContaining({
        'X-Custom-Header': 'i-am-a-custom-header-string',
        'X-Version': '1.0.0',
        'X-Custom-Auth': 'i-am-a-custom-auth-string',
      })
    );

    // @ts-expect-error
    expect(result!.interceptors.request.handlers.length).toBe(2);

    // @ts-expect-error
    const result2 = result!.interceptors.request.handlers[0].fulfilled({ url: 'http://test3' });
    expect(getCustomAgents).toHaveBeenCalledWith(configurationUtilities, logger, 'http://test3');
  });

  test('auth type configured headers take precedence over additional headers', async () => {
    const getAxios = getAxiosInstanceWithAuth({
      authTypeRegistry,
      configurationUtilities,
      logger,
    });
    const result = await getAxios({
      additionalHeaders: {
        'X-Custom-Auth': 'place-holder-value',
        'X-Version': '1.0.0',
      },
      connectorId: '1',
      secrets: {
        authType: 'api_key_header',
        'X-Custom-Auth': 'i-am-a-custom-auth-string',
      },
    });

    expect(result).not.toBeUndefined();
    expect(result!.defaults.auth).toBeUndefined();
    expect(result!.defaults.headers.common).toEqual(
      expect.objectContaining({
        'X-Version': '1.0.0',
        'X-Custom-Auth': 'i-am-a-custom-auth-string',
      })
    );

    // @ts-expect-error
    expect(result!.interceptors.request.handlers.length).toBe(2);

    // @ts-expect-error
    const result2 = result!.interceptors.request.handlers[0].fulfilled({ url: 'http://test3' });
    expect(getCustomAgents).toHaveBeenCalledWith(configurationUtilities, logger, 'http://test3');
  });

  test('returns axios instance configured for oauth client credentials auth when connector token client is undefined', async () => {
    (requestOAuthClientCredentialsToken as jest.Mock).mockResolvedValueOnce({
      tokenType: 'Bearer',
      accessToken: 'brandnewaccesstoken',
      expiresIn: 1000,
    });
    const getAxios = getAxiosInstanceWithAuth({
      authTypeRegistry,
      configurationUtilities,
      logger,
    });
    const result = await getAxios({
      connectorId: '1',
      secrets: {
        authType: 'oauth_client_credentials',
        tokenUrl: 'https://test/oauth/token',
        clientId: 'my-client-id',
        clientSecret: 'my-client-secret',
        scope: 'grant',
      },
    });

    expect(requestOAuthClientCredentialsToken as jest.Mock).toHaveBeenCalledWith(
      'https://test/oauth/token',
      logger,
      { clientId: 'my-client-id', clientSecret: 'my-client-secret', scope: 'grant' },
      configurationUtilities,
      'client_secret_post',
      undefined,
      undefined
    );

    expect(result).not.toBeUndefined();
    expect(result!.defaults.auth).toBeUndefined();
    expect(result!.defaults.headers.common).toEqual(
      expect.objectContaining({
        Authorization: 'Bearer brandnewaccesstoken',
      })
    );

    // @ts-expect-error
    expect(result!.interceptors.request.handlers.length).toBe(2);

    // @ts-expect-error
    expect(result!.interceptors.response.handlers.length).toBe(1);

    // @ts-expect-error
    const result2 = result!.interceptors.request.handlers[0].fulfilled({ url: 'http://test5' });
    expect(getCustomAgents).toHaveBeenCalledWith(configurationUtilities, logger, 'http://test5');
  });

  describe('token metrics', () => {
    const oauthSecrets = {
      authType: 'oauth_client_credentials',
      tokenUrl: 'https://test/oauth/token',
      clientId: 'my-client-id',
      clientSecret: 'my-client-secret',
      scope: 'grant',
    };

    beforeEach(() => {
      jest.spyOn(connectorAuthCounter, 'add').mockImplementation(() => {});
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    test('records a successful token request by auth type', async () => {
      (requestOAuthClientCredentialsToken as jest.Mock).mockResolvedValueOnce({
        tokenType: 'Bearer',
        accessToken: 'brandnewaccesstoken',
        expiresIn: 1000,
      });
      const getAxios = getAxiosInstanceWithAuth({
        authTypeRegistry,
        configurationUtilities,
        logger,
      });

      await getAxios({
        connectorId: '1',
        connectorTypeId: '.google_drive',
        secrets: oauthSecrets,
      });

      expect(connectorAuthCounter.add).toHaveBeenCalledWith(1, {
        'auth.phase': 'token',
        'connector.auth_type': 'oauth_client_credentials',
        'connector.type': '.google_drive',
        success: true,
      });
    });

    test('records a null token as a failed token request', async () => {
      (getOAuthAuthorizationCodeAccessToken as jest.Mock).mockResolvedValueOnce(null);
      const getAxios = getAxiosInstanceWithAuth({
        authTypeRegistry,
        configurationUtilities,
        logger,
      });

      // The auth type itself rejects a missing token, which is existing behavior and unchanged here.
      await expect(
        getAxios({
          connectorId: '1',
          connectorTypeId: '.github',
          connectorTokenClient,
          secrets: {
            authType: 'oauth_authorization_code',
            clientId: 'client-id',
            clientSecret: 'client-secret',
            tokenUrl: 'https://test/oauth/token',
          },
        })
      ).rejects.toThrow('No access token available');

      expect(connectorAuthCounter.add).toHaveBeenCalledTimes(1);
      expect(connectorAuthCounter.add).toHaveBeenCalledWith(1, {
        'auth.phase': 'token',
        'connector.auth_type': 'oauth_authorization_code',
        'connector.type': '.github',
        success: false,
        'error.type': 'token_request_failed',
      });
    });

    test('records a failed token request and rethrows the error', async () => {
      (requestOAuthClientCredentialsToken as jest.Mock).mockRejectedValueOnce(
        new Error('token endpoint unavailable')
      );
      const getAxios = getAxiosInstanceWithAuth({
        authTypeRegistry,
        configurationUtilities,
        logger,
      });

      await expect(getAxios({ connectorId: '1', secrets: oauthSecrets })).rejects.toThrow();

      expect(connectorAuthCounter.add).toHaveBeenCalledWith(1, {
        'auth.phase': 'token',
        'connector.auth_type': 'oauth_client_credentials',
        success: false,
        'error.type': 'token_request_failed',
      });
    });
  });

  test('returns axios instance configured for oauth client credentials auth when connector token client is defined and token exists', async () => {
    connectorTokenClient.get.mockResolvedValueOnce({
      hasErrors: false,
      connectorToken: {
        id: '1',
        connectorId: '123',
        tokenType: 'access_token',
        token: 'Bearer testtokenvalue',
        createdAt: new Date('2021-01-01T08:00:00.000Z').toISOString(),
        expiresAt: new Date('2021-01-02T13:00:00.000Z').toISOString(),
      },
    });
    const getAxios = getAxiosInstanceWithAuth({
      authTypeRegistry,
      configurationUtilities,
      logger,
    });
    const result = await getAxios({
      connectorId: '1',
      connectorTokenClient,
      secrets: {
        authType: 'oauth_client_credentials',
        tokenUrl: 'https://test/oauth/token',
        clientId: 'my-client-id',
        clientSecret: 'my-client-secret',
        scope: 'grant',
      },
    });

    expect(requestOAuthClientCredentialsToken as jest.Mock).not.toHaveBeenCalled();

    expect(result).not.toBeUndefined();
    expect(result!.defaults.auth).toBeUndefined();
    expect(result!.defaults.headers.common).toEqual(
      expect.objectContaining({
        Authorization: 'Bearer testtokenvalue',
      })
    );

    // @ts-expect-error
    expect(result!.interceptors.request.handlers.length).toBe(2);

    // @ts-expect-error
    expect(result!.interceptors.response.handlers.length).toBe(2);

    // @ts-expect-error
    const result2 = result!.interceptors.request.handlers[0].fulfilled({ url: 'http://test5' });
    expect(getCustomAgents).toHaveBeenCalledWith(configurationUtilities, logger, 'http://test5');
  });

  test('returns axios instance configured for pfx certificate auth', async () => {
    const getAxios = getAxiosInstanceWithAuth({
      authTypeRegistry,
      configurationUtilities,
      logger,
    });
    const result = await getAxios({
      connectorId: '1',
      secrets: {
        authType: 'pfx_certificate',
        pfx: Buffer.from("Hi i'm a pfx"),
        passphrase: 'aaaaaaa',
        ca: Buffer.from("Hi i'm a ca"),
      },
    });

    expect(result).not.toBeUndefined();
    expect(result!.defaults.auth).toBeUndefined();

    // @ts-expect-error
    expect(result!.interceptors.request.handlers.length).toBe(2);

    // @ts-expect-error
    const result2 = result!.interceptors.request.handlers[0].fulfilled({ url: 'http://test2' });

    // this interceptor was cleared and the auth type specific one was used
    expect(getCustomAgents).not.toHaveBeenCalled();
  });

  test('installs beforeRedirect hook for redirect hostname validation', async () => {
    const getAxios = getAxiosInstanceWithAuth({
      authTypeRegistry,
      configurationUtilities,
      logger,
    });
    const result = await getAxios({ connectorId: '1', secrets: {} });

    expect(typeof result.defaults.beforeRedirect).toBe('function');
  });

  test('beforeRedirect drops headers set by the auth type on a cross-origin redirect', async () => {
    const getAxios = getAxiosInstanceWithAuth({
      authTypeRegistry,
      configurationUtilities,
      logger,
    });
    const result = await getAxios({
      connectorId: '1',
      additionalHeaders: { 'Accept-Language': 'en' },
      // The secret is stored under a header name that is on the cross-origin safe list.
      secrets: { authType: 'api_key_header', Accept: 'secret-api-key' },
    });
    const headers: Record<string, string> = {
      Accept: 'secret-api-key',
      'Accept-Language': 'en',
    };

    const { beforeRedirect } = result.defaults;
    expect(beforeRedirect).toBeDefined();
    beforeRedirect?.(
      { hostname: 'other.example.com', href: 'https://other.example.com/', headers },
      { headers: {}, statusCode: 302 },
      { headers: { ...headers }, method: 'GET', url: 'https://api.example.com/' }
    );

    expect(headers).toEqual({ 'Accept-Language': 'en' });
  });

  test('allowlist interceptor validates the effective URL before dispatch', async () => {
    const getAxios = getAxiosInstanceWithAuth({
      authTypeRegistry,
      configurationUtilities,
      logger,
    });
    const result = await getAxios({
      connectorId: '1',
      secrets: { authType: 'basic', username: 'u', password: 'p' },
    });
    result.defaults.adapter = async (config) => ({
      data: {},
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    });

    await result.request({ url: 'https://example.com/api' });

    expect(configurationUtilities.ensureUriAllowed).toHaveBeenCalledWith('https://example.com');
  });

  test('allowlist interceptor blocks denied URLs before adapter dispatch', async () => {
    const allowlistError = new Error(
      'target url "https://denied.example.com" is not added to the Kibana config xpack.actions.allowedHosts'
    );
    configurationUtilities.ensureUriAllowed.mockImplementationOnce(() => {
      throw allowlistError;
    });

    const getAxios = getAxiosInstanceWithAuth({
      authTypeRegistry,
      configurationUtilities,
      logger,
    });
    const result = await getAxios({
      connectorId: '1',
      secrets: { authType: 'basic', username: 'u', password: 'p' },
    });
    let adapterCalled = false;
    result.defaults.adapter = async (config) => {
      adapterCalled = true;
      return { data: {}, status: 200, statusText: 'OK', headers: {}, config };
    };

    // Typed, so a denied egress is classified as `denied` rather than a bug in the connector's
    // code; the original error is kept as the cause.
    const rejection = await result.request({ url: 'https://denied.example.com/api' }).then(
      () => undefined,
      (err) => err
    );
    expect(rejection).toBeInstanceOf(AllowlistDeniedError);
    expect(rejection.message).toBe(allowlistError.message);
    expect(rejection.cause).toBe(allowlistError);
    expect(classifyConnectorFailure(rejection)).toBe('denied');
    expect(adapterCalled).toBe(false);
  });

  test('allowlist interceptor leaves secrets in the URL out of the error', async () => {
    configurationUtilities.ensureUriAllowed.mockImplementationOnce((uri: string) => {
      throw new Error(`target url "${uri}" is not added`);
    });

    const getAxios = getAxiosInstanceWithAuth({
      authTypeRegistry,
      configurationUtilities,
      logger,
    });
    const result = await getAxios({
      connectorId: '1',
      secrets: { authType: 'basic', username: 'u', password: 'p' },
    });

    await expect(
      result.request({
        method: 'post',
        url: 'https://user:pass@hooks.example.com/T0/secret?token=1',
      })
    ).rejects.toThrow('target url "https://hooks.example.com" is not added');
  });

  test("allowlist interceptor lets through POSTs to the auth type's declared token URLs only", async () => {
    const getAxios = getAxiosInstanceWithAuth({
      authTypeRegistry,
      configurationUtilities,
      logger,
    });
    const result = await getAxios({
      connectorId: '1',
      secrets: { authType: 'basic', username: 'u', password: 'p' },
      declaredTokenUrls: ['https://login.example.com/{tenant}/token'],
    });
    result.defaults.adapter = async (config) => ({
      data: {},
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    });

    await result.request({ method: 'post', url: 'https://login.example.com/my-tenant/token' });
    expect(configurationUtilities.ensureUriAllowed).not.toHaveBeenCalled();

    await result.request({ url: 'https://login.example.com/my-tenant/token' });
    expect(configurationUtilities.ensureUriAllowed).toHaveBeenLastCalledWith(
      'https://login.example.com'
    );

    await result.request({ method: 'post', url: 'https://login.example.com/my-tenant/userinfo' });
    expect(configurationUtilities.ensureUriAllowed).toHaveBeenCalledTimes(2);
    expect(configurationUtilities.ensureUriAllowed).toHaveBeenLastCalledWith(
      'https://login.example.com'
    );
  });

  test('allowlist interceptor resolves relative URLs against instance baseURL', async () => {
    const getAxios = getAxiosInstanceWithAuth({
      authTypeRegistry,
      configurationUtilities,
      logger,
    });
    const result = await getAxios({
      connectorId: '1',
      secrets: { authType: 'basic', username: 'u', password: 'p' },
    });
    result.defaults.adapter = async (config) => ({
      data: {},
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    });
    result.defaults.baseURL = 'https://myhost.example.com';

    await result.request({ url: '/api/resource' });

    expect(configurationUtilities.ensureUriAllowed).toHaveBeenCalledWith(
      'https://myhost.example.com'
    );
  });

  test('allowlist interceptor survives PFX SSL interceptor clearing and is registered after auth configuration', async () => {
    const getAxios = getAxiosInstanceWithAuth({
      authTypeRegistry,
      configurationUtilities,
      logger,
    });
    const result = await getAxios({
      connectorId: '1',
      secrets: {
        authType: 'pfx_certificate',
        pfx: Buffer.from("Hi i'm a pfx"),
        passphrase: 'aaaaaaa',
        ca: Buffer.from("Hi i'm a ca"),
      },
    });
    result.defaults.adapter = async (config) => ({
      data: {},
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    });

    await result.request({ url: 'https://pfx-target.example.com/api' });

    expect(configurationUtilities.ensureUriAllowed).toHaveBeenCalledWith(
      'https://pfx-target.example.com'
    );
  });

  test('401 handler passes tokenResponseOptions to getOAuthAuthorizationCodeAccessToken', async () => {
    const mockGetToken = getOAuthAuthorizationCodeAccessToken as jest.Mock;
    mockGetToken.mockResolvedValue('bearer xoxp-refreshed-token');

    const getAxios = getAxiosInstanceWithAuth({
      authTypeRegistry,
      configurationUtilities,
      logger,
    });

    const result = await getAxios({
      connectorId: 'slack-connector',
      connectorTokenClient,
      secrets: {
        authType: 'oauth_authorization_code',
        clientId: 'slack-client-id',
        clientSecret: 'slack-client-secret',
        tokenUrl: 'https://slack.com/api/oauth.v2.access',
        scope: 'channels:read chat:write',
        accessTokenPath: 'authed_user.access_token',
        tokenType: 'bearer',
      },
    });

    // The initial configure call fetches a token
    expect(mockGetToken).toHaveBeenCalledTimes(1);
    mockGetToken.mockClear();
    mockGetToken.mockResolvedValue('bearer xoxp-refreshed-token');

    // Access the 401 response interceptor
    // @ts-expect-error accessing internal axios interceptor handlers
    const rejectionHandler = result!.interceptors.response.handlers[0].rejected as Function;

    // Mock the retry request so it doesn't make a real HTTP call
    jest.spyOn(result!, 'request').mockResolvedValue({ status: 200, data: 'ok' });

    const mock401Error = {
      response: { status: 401 },
      config: {
        headers: { Authorization: 'bearer xoxp-expired-token' },
        _retry: false,
      },
      message: 'Request failed with status code 401',
    };

    await rejectionHandler(mock401Error);

    expect(mockGetToken).toHaveBeenCalledWith(
      expect.objectContaining({
        connectorId: 'slack-connector',
        forceRefresh: true,
        tokenResponseOptions: {
          accessTokenPath: 'authed_user.access_token',
          tokenTypePath: undefined,
          tokenType: 'bearer',
        },
      })
    );
  });
});

describe('buildUserAgent', () => {
  test('includes axios version and deployment ID for ESS', () => {
    const ua = buildUserAgent({ deploymentId: 'abc123', serverless: {} } as CloudSetup);
    expect(ua).toContain('axios/');
    expect(ua).toContain('elastic (deployment:abc123)');
  });

  test('includes axios version and project ID for serverless', () => {
    const ua = buildUserAgent({ serverless: { projectId: 'my-project' } } as CloudSetup);
    expect(ua).toContain('axios/');
    expect(ua).toContain('elastic (project:my-project)');
  });

  test('prefers projectId over deploymentId when both are present', () => {
    const ua = buildUserAgent({
      deploymentId: 'abc123',
      serverless: { projectId: 'my-project' },
    } as CloudSetup);
    expect(ua).toContain('elastic (project:my-project)');
    expect(ua).not.toContain('deployment');
  });

  test('returns only axios version when no cloud context is provided', () => {
    const ua = buildUserAgent(undefined);
    expect(ua).toMatch(/^axios\/\d+\.\d+\.\d+$/);
  });

  test('returns only axios version when cloud context has no identifiers', () => {
    const ua = buildUserAgent({ serverless: {} } as CloudSetup);
    expect(ua).toMatch(/^axios\/\d+\.\d+\.\d+$/);
  });
});
