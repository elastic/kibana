/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
jest.mock('axios', () => ({
  create: jest.fn(),
}));
import axios from 'axios';
import type { Logger } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { URLSearchParams } from 'url';
import { actionsConfigMock } from '../actions_config.mock';
import { requestOAuthClientCredentialsToken } from './request_oauth_client_credentials_token';

const createAxiosInstanceMock = axios.create as jest.Mock;
const axiosInstanceMock = jest.fn();

const mockLogger = loggingSystemMock.create().get() as jest.Mocked<Logger>;

const paramsToObject = (params: URLSearchParams): Record<string, string> => {
  const obj: Record<string, string> = {};
  for (const [key, value] of params.entries()) {
    obj[key] = value;
  }
  return obj;
};

describe('requestOAuthClientCredentialsToken', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    createAxiosInstanceMock.mockReturnValue(axiosInstanceMock);
  });

  test.each(['client_secret_post', 'client_secret_basic'] as const)(
    'applies an explicit token type with %s without changing the default',
    async (authMethod) => {
      for (const tokenType of [undefined, 'Bearer']) {
        axiosInstanceMock.mockResolvedValueOnce({
          status: 200,
          data: { token_type: 'bearer', access_token: 'token' },
        });
        const result = await requestOAuthClientCredentialsToken(
          'https://test',
          mockLogger,
          { clientId: 'client', clientSecret: 'secret' },
          actionsConfigMock.create(),
          authMethod,
          tokenType
        );
        expect(result.tokenType).toBe(tokenType ?? 'bearer');
      }
    }
  );

  test('making a token request with required options only', async () => {
    const configurationUtilities = actionsConfigMock.create();
    axiosInstanceMock.mockReturnValueOnce({
      status: 200,
      data: {
        token_type: 'Bearer',
        access_token: 'dfjsdfgdjhfgsjdf',
        expires_in: 123,
      },
    });
    await requestOAuthClientCredentialsToken(
      'https://test',
      mockLogger,
      {
        scope: 'test',
        clientId: '123456',
        clientSecret: 'secrert123',
      },
      configurationUtilities
    );

    const receivedDataString = axiosInstanceMock.mock.calls[0][1].data;
    const receivedParams = new URLSearchParams(receivedDataString);
    expect(paramsToObject(receivedParams)).toEqual({
      client_id: '123456',
      client_secret: 'secrert123',
      grant_type: 'client_credentials',
      scope: 'test',
    });

    expect(axiosInstanceMock.mock.calls[0]).toMatchInlineSnapshot(`
      Array [
        "https://test",
        Object {
          "beforeRedirect": [Function],
          "data": "client_id=123456&client_secret=secrert123&grant_type=client_credentials&scope=test",
          "headers": Object {
            "Accept": "application/json",
            "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          },
          "httpAgent": undefined,
          "httpsAgent": Agent {
            "_events": Object {
              "free": [Function],
              "newListener": [Function],
            },
            "_eventsCount": 2,
            "_maxListeners": undefined,
            "_sessionCache": Object {
              "list": Array [],
              "map": Object {},
            },
            "agentKeepAliveTimeoutBuffer": 1000,
            "defaultPort": 443,
            "freeSockets": Object {},
            "keepAlive": false,
            "keepAliveMsecs": 1000,
            "maxCachedSessions": 100,
            "maxFreeSockets": 256,
            "maxSockets": Infinity,
            "maxTotalSockets": Infinity,
            "options": Object {
              "defaultPort": 443,
              "noDelay": true,
              "path": null,
              "protocol": "https:",
              "rejectUnauthorized": true,
            },
            "protocol": "https:",
            "requests": Object {},
            "scheduling": "lifo",
            "sockets": Object {},
            "totalSocketCount": 0,
            Symbol(shapeMode): false,
            Symbol(kCapture): false,
          },
          "maxContentLength": 1000000,
          "maxRedirects": 0,
          "method": "post",
          "proxy": false,
          "timeout": 360000,
          "validateStatus": [Function],
        },
      ]
    `);
  });

  test('making a token request with additional fields', async () => {
    const configurationUtilities = actionsConfigMock.create();
    axiosInstanceMock.mockReturnValueOnce({
      status: 200,
      data: {
        token_type: 'Bearer',
        access_token: 'tokenwithfields',
        expires_in: 456,
      },
    });

    const additionalFields = {
      custom_param: 'value1',
      another_field: 'value 2 with spaces',
      numeric_field: 123,
    };

    await requestOAuthClientCredentialsToken(
      'https://test-additional',
      mockLogger,
      {
        scope: 'test-scope',
        clientId: 'client-abc',
        clientSecret: 'secret-xyz',
        ...additionalFields,
      },
      configurationUtilities
    );

    const receivedDataString = axiosInstanceMock.mock.calls[0][1].data;
    const receivedParams = new URLSearchParams(receivedDataString);

    const expectedParamsObject = {
      another_field: 'value 2 with spaces',
      client_id: 'client-abc',
      client_secret: 'secret-xyz',
      custom_param: 'value1',
      grant_type: 'client_credentials',
      numeric_field: '123',
      scope: 'test-scope',
    };

    expect(paramsToObject(receivedParams)).toEqual(expectedParamsObject);

    expect(axiosInstanceMock.mock.calls[0][1].data).toMatchInlineSnapshot(
      `"another_field=value%202%20with%20spaces&client_id=client-abc&client_secret=secret-xyz&custom_param=value1&grant_type=client_credentials&numeric_field=123&scope=test-scope"`
    );
  });

  test('uses Basic Auth and excludes credentials from body for client_secret_basic', async () => {
    const configurationUtilities = actionsConfigMock.create();
    const clientId = 'client-basic';
    const clientSecret = 'secret-basic';

    axiosInstanceMock.mockReturnValueOnce({
      status: 200,
      data: {
        token_type: 'Bearer',
        access_token: 'token123',
      },
    });

    await requestOAuthClientCredentialsToken(
      'https://test-basic',
      mockLogger,
      {
        scope: 'openid',
        clientId,
        clientSecret,
      },
      configurationUtilities,
      'client_secret_basic'
    );

    const requestConfig = axiosInstanceMock.mock.calls[0][1];

    expect(requestConfig.data).toContain('grant_type=client_credentials');
    expect(requestConfig.data).toContain('scope=openid');
    expect(requestConfig.data).not.toContain('client_id');
    expect(requestConfig.data).not.toContain('client_secret');

    const encoded = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    expect(requestConfig.headers).toEqual(
      expect.objectContaining({
        Authorization: `Basic ${encoded}`,
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      })
    );
  });

  test('omits client_secret from body when clientSecret is absent (assertion-based auth)', async () => {
    const configurationUtilities = actionsConfigMock.create();
    axiosInstanceMock.mockReturnValueOnce({
      status: 200,
      data: {
        token_type: 'Bearer',
        access_token: 'assertion-token',
        expires_in: 600,
      },
    });

    await requestOAuthClientCredentialsToken(
      'https://test-assertion',
      mockLogger,
      {
        scope: 'https://graph.microsoft.com/.default',
        clientId: 'client-cert',
        client_assertion: 'signed.jwt.assertion',
        client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
      },
      configurationUtilities
    );

    const receivedDataString = axiosInstanceMock.mock.calls[0][1].data;
    const receivedParams = new URLSearchParams(receivedDataString);
    const paramsObject = paramsToObject(receivedParams);

    expect(paramsObject).not.toHaveProperty('client_secret');
    expect(paramsObject).toEqual({
      client_id: 'client-cert',
      client_assertion: 'signed.jwt.assertion',
      client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
      grant_type: 'client_credentials',
      scope: 'https://graph.microsoft.com/.default',
    });
  });

  test('throw the exception and log the proper error if token was not get successfuly', async () => {
    const configurationUtilities = actionsConfigMock.create();
    axiosInstanceMock.mockReturnValueOnce({
      status: 400,
      data: {
        error: 'invalid_scope',
        error_description:
          "AADSTS70011: The provided value for the input parameter 'scope' is not valid.",
      },
    });

    await expect(
      requestOAuthClientCredentialsToken(
        'https://test',
        mockLogger,
        {
          scope: 'test',
          clientId: '123456',
          clientSecret: 'secrert123',
        },
        configurationUtilities
      )
    ).rejects.toThrowErrorMatchingInlineSnapshot(
      '"{\\"error\\":\\"invalid_scope\\",\\"error_description\\":\\"AADSTS70011: The provided value for the input parameter \'scope\' is not valid.\\"}"'
    );

    expect(mockLogger.warn.mock.calls[0]).toMatchInlineSnapshot(`
      Array [
        "error thrown getting the access token from https://test: {\\"error\\":\\"invalid_scope\\",\\"error_description\\":\\"AADSTS70011: The provided value for the input parameter 'scope' is not valid.\\"}",
      ]
    `);
  });

  test.each(['client_secret_post', 'client_secret_basic'] as const)(
    'sends the token request with the connector TLS settings (%s)',
    async (authMethod) => {
      axiosInstanceMock.mockResolvedValueOnce({
        status: 200,
        data: { token_type: 'Bearer', access_token: 'token' },
      });
      const ca = Buffer.from(
        '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----',
        'utf8'
      );
      await requestOAuthClientCredentialsToken(
        'https://test',
        mockLogger,
        { clientId: 'client', clientSecret: 'secret' },
        actionsConfigMock.create(),
        authMethod,
        undefined,
        { ca }
      );
      expect(axiosInstanceMock.mock.calls[0][1].httpsAgent.options.ca).toBe(ca);
    }
  );

  test('keeps the global TLS settings when the connector sets none', async () => {
    axiosInstanceMock.mockResolvedValueOnce({
      status: 200,
      data: { token_type: 'Bearer', access_token: 'token' },
    });
    await requestOAuthClientCredentialsToken(
      'https://test',
      mockLogger,
      { clientId: 'client', clientSecret: 'secret' },
      actionsConfigMock.create()
    );
    expect(axiosInstanceMock.mock.calls[0][1].httpsAgent?.options?.ca).toBeUndefined();
  });
});
