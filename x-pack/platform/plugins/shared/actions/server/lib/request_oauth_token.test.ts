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
import { requestOAuthToken } from './request_oauth_token';
import { actionsConfigMock } from '../actions_config.mock';

const createAxiosInstanceMock = axios.create as jest.Mock;
const axiosInstanceMock = jest.fn();

const mockLogger = loggingSystemMock.create().get() as jest.Mocked<Logger>;

interface TestOAuthRequestParams {
  someAdditionalParam?: string;
  clientId?: string;
  clientSecret?: string;
}

describe('requestOAuthToken', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    createAxiosInstanceMock.mockReturnValue(axiosInstanceMock);
  });

  test.each(['client_credentials', 'urn:ietf:params:oauth:grant-type:jwt-bearer'])(
    'does not follow a redirect from the token endpoint for the %s grant',
    async (grantType) => {
      axiosInstanceMock.mockResolvedValueOnce({
        status: 307,
        headers: { location: 'https://other.example.com/token' },
        data: '',
      });

      await expect(
        requestOAuthToken('https://test/token', grantType, actionsConfigMock.create(), mockLogger, {
          clientId: 'id',
          clientSecret: 'secret',
        })
      ).rejects.toThrow(
        'OAuth token endpoint returned a redirect (HTTP 307). Token requests do not follow redirects, so the configured URL must reach the token endpoint without one.'
      );
      expect(axiosInstanceMock).toHaveBeenCalledWith(
        'https://test/token',
        expect.objectContaining({ maxRedirects: 0 })
      );
    }
  );

  test('keeps credentials in the token URL out of the redirect error and log', async () => {
    axiosInstanceMock.mockResolvedValueOnce({ status: 302, headers: {}, data: '' });
    const tokenUrl = 'https://user:pass@test/token?client_secret=confidential';

    const result = requestOAuthToken(
      tokenUrl,
      'client_credentials',
      actionsConfigMock.create(),
      mockLogger,
      { clientId: 'id', clientSecret: 'secret' }
    );

    await expect(result).rejects.toThrow(
      'OAuth token endpoint returned a redirect (HTTP 302). Token requests do not follow redirects, so the configured URL must reach the token endpoint without one.'
    );
    const [logged] = mockLogger.warn.mock.calls[mockLogger.warn.mock.calls.length - 1];
    expect(logged).toContain('Token URL: https://test/token');
    expect(logged).not.toContain('pass');
    expect(logged).not.toContain('confidential');
  });

  test('making a token request with the required options', async () => {
    const configurationUtilities = actionsConfigMock.create();
    axiosInstanceMock.mockReturnValueOnce({
      status: 200,
      data: {
        tokenType: 'Bearer',
        accessToken: 'dfjsdfgdjhfgsjdf',
        expiresIn: 123,
      },
    });

    await requestOAuthToken<TestOAuthRequestParams>(
      'https://test',
      'test',
      configurationUtilities,
      mockLogger,
      {
        client_id: '123456',
        client_secret: 'secrert123',
        some_additional_param: 'test',
      }
    );

    expect(axiosInstanceMock.mock.calls[0]).toMatchInlineSnapshot(`
      Array [
        "https://test",
        Object {
          "beforeRedirect": [Function],
          "data": "client_id=123456&client_secret=secrert123&grant_type=test&some_additional_param=test",
          "headers": Object {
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
      requestOAuthToken<TestOAuthRequestParams>(
        'https://test',
        'test',
        configurationUtilities,
        mockLogger,
        {
          client_id: '123456',
          client_secret: 'secrert123',
          some_additional_param: 'test',
        }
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
});
