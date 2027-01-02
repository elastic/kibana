/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

import type { Services } from '@kbn/actions-plugin/server/types';
import { ConnectorUsageCollector } from '@kbn/actions-plugin/server/types';
import {
  validateConfig,
  validateParams,
  validateSecrets,
  validateConnector,
} from '@kbn/actions-plugin/server/lib';
import { actionsConfigMock } from '@kbn/actions-plugin/server/actions_config.mock';
import type { ActionsConfigurationUtilities } from '@kbn/actions-plugin/server/actions_config';
import type { Logger } from '@kbn/core/server';
import { actionsMock } from '@kbn/actions-plugin/server/mocks';

import * as utils from '@kbn/actions-plugin/server/lib/axios_utils';
import { loggerMock } from '@kbn/logging-mocks';
import { getOAuthClientCredentialsAccessToken } from '@kbn/actions-plugin/server/lib/get_oauth_client_credentials_access_token';
import { getOAuthPasswordAccessToken } from '@kbn/actions-plugin/server/lib/get_oauth_password_access_token';

import type { HttpConnectorType, HttpConnectorTypeExecutorOptions } from './types';

import { safeJsonStringify } from '@kbn/std';
import { getErrorResponseMessage } from './errors';
import { getConnectorType, getSystemConnectorType } from './http_connector';
import { TaskErrorSource, createTaskRunError } from '@kbn/task-manager-plugin/server';

jest.mock('axios', () => ({
  create: jest.fn(),
  AxiosHeaders: jest.requireActual('axios').AxiosHeaders,
  AxiosError: jest.requireActual('axios').AxiosError,
}));
import axios from 'axios';
import type { AxiosError } from 'axios';

function axiosErrorWithResponseData(
  data: unknown,
  headers?: Record<string, string>
): AxiosError<unknown> {
  return {
    isAxiosError: true,
    name: 'AxiosError',
    message: 'Request failed with status code 400',
    response: {
      status: 400,
      statusText: 'Bad Request',
      data,
      headers: headers ?? {},
    },
  } as AxiosError<unknown>;
}
import { CRT_FILE, KEY_FILE, PFX_FILE } from '@kbn/connector-schemas/common/auth/mocks';
import { AuthType, SSLCertType } from '@kbn/connector-schemas/common/auth';
import type {
  ConnectorTypeConfigType,
  ConnectorTypeSecretsType,
} from '@kbn/connector-schemas/http';
import { CONNECTOR_ID, CONNECTOR_ID_SYSTEM } from '@kbn/connector-schemas/http';
const createAxiosInstanceMock = axios.create as jest.Mock;
const axiosInstanceMock = {
  interceptors: {
    request: { eject: jest.fn(), use: jest.fn() },
    response: { eject: jest.fn(), use: jest.fn() },
  },
};

jest.mock('@kbn/actions-plugin/server/lib/axios_utils', () => {
  const originalUtils = jest.requireActual('@kbn/actions-plugin/server/lib/axios_utils');
  return {
    ...originalUtils,
    request: jest.fn(),
    patch: jest.fn(),
  };
});

jest.mock('@kbn/actions-plugin/server/lib/get_oauth_client_credentials_access_token', () => ({
  getOAuthClientCredentialsAccessToken: jest.fn(),
}));

jest.mock('@kbn/actions-plugin/server/lib/get_oauth_password_access_token', () => ({
  getOAuthPasswordAccessToken: jest.fn(),
}));

const requestMock = utils.request as jest.Mock;

const services: Services = actionsMock.createServices();
const mockedLogger: jest.Mocked<Logger> = loggerMock.create();

let connectorType: HttpConnectorType;
let configurationUtilities: jest.Mocked<ActionsConfigurationUtilities>;
let connectorUsageCollector: ConnectorUsageCollector;

const emptySecrets: ConnectorTypeSecretsType = {
  user: null,
  password: null,
  crt: null,
  key: null,
  pfx: null,
  clientSecret: null,
  secretHeaders: null,
  secretQueryParams: null,
  proxyUsername: null,
  proxyPassword: null,
};

const emptyConfig: ConnectorTypeConfigType = {
  url: '',
  headers: null,
  authType: AuthType.Basic,
  hasAuth: true,
  hasProxyAuth: false,
  proxyUrl: null,
};

beforeEach(() => {
  configurationUtilities = actionsConfigMock.create();
  connectorType = getConnectorType();
  connectorUsageCollector = new ConnectorUsageCollector({
    logger: mockedLogger,
    connectorId: 'test-connector-id',
  });
  jest.restoreAllMocks();
});

describe('connectorType', () => {
  test('exposes the connector as `.http` on its Id and Name', () => {
    expect(connectorType.id).toEqual(CONNECTOR_ID);
    expect(connectorType.name).toEqual('HTTP');
  });

  test('system connector type exposes the connector as `.http-system` on its Id', () => {
    const systemConnectorType = getSystemConnectorType();
    expect(systemConnectorType.id).toEqual(CONNECTOR_ID_SYSTEM);
    expect(systemConnectorType.isSystemActionType).toBe(true);
  });
});

describe('sandbox credentials', () => {
  const secrets = { user: 'elastic', password: 'changeme' };
  const basicHeader = {
    Authorization: `Basic ${Buffer.from('elastic:changeme').toString('base64')}`,
  };
  const oauthConfig = {
    accessTokenUrl: 'https://example.com/oauth/token',
    clientId: 'client-id',
    scope: 'read',
  };
  const oauthSecrets = { clientSecret: 'client-secret', user: 'elastic', password: 'changeme' };
  const bearerHeader = { Authorization: 'Bearer my-access-token' };

  const getHeaders = (config: Record<string, unknown>, testSecrets: Record<string, unknown>) =>
    connectorType.getSandboxAuthHeaders?.({
      config,
      secrets: testSecrets,
      connectorId: 'connector-1',
      connectorTokenClient: undefined,
      configurationUtilities,
      logger: mockedLogger,
    });

  beforeEach(() => {
    (getOAuthClientCredentialsAccessToken as jest.Mock).mockReset();
    (getOAuthPasswordAccessToken as jest.Mock).mockReset();
  });

  test.each([
    ['basic auth', { hasAuth: true, authType: AuthType.Basic }, true],
    ['missing authType', { hasAuth: true, authType: null }, true],
    ['hasAuth false', { hasAuth: false, authType: null }, true],
    ['ssl', { hasAuth: true, authType: AuthType.SSL }, false],
    [
      'oauth2 client credentials',
      { hasAuth: true, authType: AuthType.OAuth2ClientCredentials },
      true,
    ],
    ['oauth2 password', { hasAuth: true, authType: AuthType.OAuth2Password }, true],
  ])('isSandboxCapable: %s', (_name, config, expected) => {
    expect(connectorType.isSandboxCapable?.({ config, secrets: {} })).toBe(expected);
  });

  test.each([
    ['basic auth', { hasAuth: true, authType: AuthType.Basic }, secrets, basicHeader],
    ['missing authType', { hasAuth: true, authType: null }, secrets, basicHeader],
    ['hasAuth false', { hasAuth: false, authType: null }, secrets, {}],
    ['ssl', { hasAuth: true, authType: AuthType.SSL }, secrets, {}],
    ['missing password', { hasAuth: true, authType: AuthType.Basic }, { user: 'elastic' }, {}],
  ])('getSandboxAuthHeaders: %s', async (_name, config, testSecrets, expected) => {
    expect(await getHeaders(config, testSecrets)).toEqual(expected);
  });

  test.each([
    [
      'the host of the configured URL',
      { url: 'https://API.example.com:8443/v1/items' },
      ['api.example.com'],
    ],
    ['no hosts without a URL', {}, []],
    ['no hosts for an invalid URL', { url: 'not a url' }, []],
  ])('getSandboxHosts: %s', (_name, config, expected) => {
    expect(connectorType.getSandboxHosts?.({ config })).toEqual(expected);
  });

  test('isSandboxCapable: true when secretQueryParams is set', () => {
    expect(
      connectorType.isSandboxCapable?.({
        config: { hasAuth: true, authType: AuthType.Basic },
        secrets: { secretQueryParams: { key: 'abc' } },
      })
    ).toBe(true);
  });

  test.each([
    ['empty object', { secretQueryParams: {} }],
    ['null', { secretQueryParams: null }],
    ['undefined', { secretQueryParams: undefined }],
  ])('isSandboxCapable: true for secretQueryParams as %s', (_name, testSecrets) => {
    expect(
      connectorType.isSandboxCapable?.({
        config: { hasAuth: true, authType: AuthType.Basic },
        secrets: testSecrets,
      })
    ).toBe(true);
  });

  test('getSandboxAuthHeaders: secretHeaders object merges on top of basic auth', async () => {
    expect(
      await getHeaders(
        { hasAuth: true, authType: AuthType.Basic },
        { ...secrets, secretHeaders: { 'X-Extra': 'value' } }
      )
    ).toEqual({ ...basicHeader, 'X-Extra': 'value' });
  });

  test('getSandboxAuthHeaders: secretHeaders JSON string merges', async () => {
    expect(
      await getHeaders(
        { hasAuth: true, authType: AuthType.Basic },
        { ...secrets, secretHeaders: JSON.stringify({ 'X-Extra': 'value' }) }
      )
    ).toEqual({ ...basicHeader, 'X-Extra': 'value' });
  });

  test('getSandboxAuthHeaders: secretHeaders Authorization wins over basic Authorization', async () => {
    expect(
      await getHeaders(
        { hasAuth: true, authType: AuthType.Basic },
        { ...secrets, secretHeaders: { Authorization: 'ApiKey abc' } }
      )
    ).toEqual({ Authorization: 'ApiKey abc' });
  });

  test('getSandboxAuthHeaders: hasAuth false returns only secretHeaders', async () => {
    expect(
      await getHeaders(
        { hasAuth: false, authType: null },
        { secretHeaders: { Authorization: 'ApiKey abc' } }
      )
    ).toEqual({ Authorization: 'ApiKey abc' });
  });

  test('getSandboxAuthHeaders: ignores secretQueryParams and returns auth and secretHeaders', async () => {
    expect(
      await getHeaders(
        { hasAuth: true, authType: AuthType.Basic },
        {
          ...secrets,
          secretQueryParams: { key: 'abc' },
          secretHeaders: { 'X-Extra': 'value' },
        }
      )
    ).toEqual({ ...basicHeader, 'X-Extra': 'value' });
  });

  test('getSandboxAuthHeaders: oauth2 client credentials returns the token as the Authorization header', async () => {
    (getOAuthClientCredentialsAccessToken as jest.Mock).mockResolvedValueOnce(
      bearerHeader.Authorization
    );

    const headers = await getHeaders(
      { hasAuth: true, authType: AuthType.OAuth2ClientCredentials, ...oauthConfig },
      oauthSecrets
    );

    expect(headers).toEqual(bearerHeader);
    expect(getOAuthClientCredentialsAccessToken).toHaveBeenCalledWith(
      expect.objectContaining({
        connectorId: 'connector-1',
        tokenUrl: oauthConfig.accessTokenUrl,
        oAuthScope: oauthConfig.scope,
        credentials: {
          type: 'client_secret',
          secrets: { clientSecret: 'client-secret' },
          config: { clientId: 'client-id' },
        },
      })
    );
    expect(getOAuthPasswordAccessToken).not.toHaveBeenCalled();
  });

  test('getSandboxAuthHeaders: oauth2 password returns the token as the Authorization header', async () => {
    (getOAuthPasswordAccessToken as jest.Mock).mockResolvedValueOnce(bearerHeader.Authorization);

    const headers = await getHeaders(
      { hasAuth: true, authType: AuthType.OAuth2Password, ...oauthConfig },
      oauthSecrets
    );

    expect(headers).toEqual(bearerHeader);
    expect(getOAuthPasswordAccessToken).toHaveBeenCalledWith(
      expect.objectContaining({
        connectorId: 'connector-1',
        username: 'elastic',
        password: 'changeme',
        tokenUrl: oauthConfig.accessTokenUrl,
      })
    );
    expect(getOAuthClientCredentialsAccessToken).not.toHaveBeenCalled();
  });

  test('getSandboxAuthHeaders: oauth2 throws when no token is returned', async () => {
    (getOAuthClientCredentialsAccessToken as jest.Mock).mockResolvedValueOnce(null);

    await expect(
      getHeaders(
        { hasAuth: true, authType: AuthType.OAuth2ClientCredentials, ...oauthConfig },
        oauthSecrets
      )
    ).rejects.toThrow('Unable to retrieve new access token');
  });

  test('getSandboxAuthHeaders: oauth2 wraps token fetch errors', async () => {
    (getOAuthPasswordAccessToken as jest.Mock).mockRejectedValueOnce(new Error('boom'));

    await expect(
      getHeaders({ hasAuth: true, authType: AuthType.OAuth2Password, ...oauthConfig }, oauthSecrets)
    ).rejects.toThrow('Unable to retrieve/refresh the access token: boom');
  });
});

describe('secrets validation', () => {
  test('succeeds when secrets is valid', () => {
    const secrets: ConnectorTypeSecretsType = {
      ...emptySecrets,
      user: 'bob',
      password: 'supersecret',
    };
    expect(validateSecrets(connectorType, secrets, { configurationUtilities })).toEqual(secrets);
  });

  test('fails when secret user is provided, but password is omitted', () => {
    expect(() => {
      validateSecrets(connectorType, { ...emptySecrets, user: 'bob' }, { configurationUtilities });
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating connector type secrets: ✖ must specify one of the following schemas: user and password; crt and key (with optional password); pfx (with optional password); or clientSecret (for OAuth2)"`
    );
  });

  test('succeeds when authentication credentials are omitted', () => {
    expect(validateSecrets(connectorType, emptySecrets, { configurationUtilities })).toEqual(
      emptySecrets
    );
  });

  test('succeeds when secrets contains a certificate and keyfile', () => {
    const secrets: ConnectorTypeSecretsType = {
      ...emptySecrets,
      password: 'supersecret',
      crt: CRT_FILE,
      key: KEY_FILE,
    };
    expect(validateSecrets(connectorType, secrets, { configurationUtilities })).toEqual(secrets);

    const secretsWithoutPassword: ConnectorTypeSecretsType = {
      ...emptySecrets,
      crt: CRT_FILE,
      key: KEY_FILE,
    };

    expect(
      validateSecrets(connectorType, secretsWithoutPassword, { configurationUtilities })
    ).toEqual(secretsWithoutPassword);
  });

  test('succeeds when secrets contains a pfx', () => {
    const secrets: ConnectorTypeSecretsType = {
      ...emptySecrets,
      password: 'supersecret',
      pfx: PFX_FILE,
    };
    expect(validateSecrets(connectorType, secrets, { configurationUtilities })).toEqual(secrets);

    const secretsWithoutPassword: ConnectorTypeSecretsType = {
      ...emptySecrets,
      pfx: PFX_FILE,
    };

    expect(
      validateSecrets(connectorType, secretsWithoutPassword, { configurationUtilities })
    ).toEqual(secretsWithoutPassword);
  });

  test('fails when secret crt is provided but key omitted, or vice versa', () => {
    expect(() => {
      validateSecrets(
        connectorType,
        { ...emptySecrets, crt: CRT_FILE },
        { configurationUtilities }
      );
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating connector type secrets: ✖ must specify one of the following schemas: user and password; crt and key (with optional password); pfx (with optional password); or clientSecret (for OAuth2)"`
    );
    expect(() => {
      validateSecrets(
        connectorType,
        { ...emptySecrets, key: KEY_FILE },
        { configurationUtilities }
      );
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating connector type secrets: ✖ must specify one of the following schemas: user and password; crt and key (with optional password); pfx (with optional password); or clientSecret (for OAuth2)"`
    );
  });

  test('fails when proxyUsername is provided but proxyPassword is omitted', () => {
    expect(() => {
      validateSecrets(
        connectorType,
        {
          ...emptySecrets,
          user: 'bob',
          password: 'supersecret',
          proxyUsername: 'proxyuser',
        },
        { configurationUtilities }
      );
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating connector type secrets: proxyUsername and proxyPassword must both be provided, or neither"`
    );
  });

  test('fails when proxyPassword is provided but proxyUsername is omitted', () => {
    expect(() => {
      validateSecrets(
        connectorType,
        {
          ...emptySecrets,
          user: 'bob',
          password: 'supersecret',
          proxyUsername: null,
          proxyPassword: 'proxypass',
        },
        { configurationUtilities }
      );
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating connector type secrets: proxyUsername and proxyPassword must both be provided, or neither"`
    );
  });

  test('succeeds when proxyUsername and proxyPassword are both provided', () => {
    const secrets: ConnectorTypeSecretsType = {
      ...emptySecrets,
      user: 'bob',
      password: 'supersecret',
      proxyUsername: 'proxyuser',
      proxyPassword: 'proxypass',
    };
    expect(validateSecrets(connectorType, secrets, { configurationUtilities })).toEqual(secrets);
  });
});

describe('config validation', () => {
  test('config validation passes when only required fields are provided', () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'http://mylisteningserver:9200/endpoint',
    };
    expect(validateConfig(connectorType, config, { configurationUtilities })).toEqual(config);
  });

  test('config validation passes when a url is specified', () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'http://mylisteningserver:9200/endpoint',
    };
    expect(validateConfig(connectorType, config, { configurationUtilities })).toEqual(config);
  });

  test('config validation failed when a url is invalid', () => {
    const config: Record<string, string> = {
      url: 'example.com/do-something',
    };
    expect(() => {
      validateConfig(connectorType, config, { configurationUtilities });
    }).toThrowErrorMatchingInlineSnapshot(`
      "error validating connector type config: ✖ Invalid URL
        → at url"
    `);
  });

  test('config validation passes when valid headers are provided', () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'http://mylisteningserver:9200/endpoint',
      headers: {
        'Content-Type': 'application/json',
      },
    };
    expect(validateConfig(connectorType, config, { configurationUtilities })).toEqual(config);
  });

  test('should validate and throw error when headers on config is invalid', () => {
    const config: Record<string, string> = {
      url: 'http://mylisteningserver:9200/endpoint',
      headers: 'application/json',
    };
    expect(() => {
      validateConfig(connectorType, config, { configurationUtilities });
    }).toThrowErrorMatchingInlineSnapshot(`
      "error validating connector type config: ✖ Invalid input: expected record, received string
        → at headers"
    `);
  });

  test('config validation passes when tokenType is a single auth scheme', () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'http://mylisteningserver:9200/endpoint',
      tokenType: 'Bearer',
    };
    expect(validateConfig(connectorType, config, { configurationUtilities })).toEqual(config);
  });

  test.each(['Bearer token', ' Bearer', 'Bearer:'])(
    'config validation fails when tokenType is %p',
    (tokenType) => {
      const config = {
        ...emptyConfig,
        url: 'http://mylisteningserver:9200/endpoint',
        tokenType,
      };
      expect(() => {
        validateConfig(connectorType, config, { configurationUtilities });
      }).toThrow(/at tokenType/);
    }
  );

  test('config validation passes when kibana config url does not present in allowedHosts', () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'http://mylisteningserver.com:9200/endpoint',
      headers: {
        'Content-Type': 'application/json',
      },
    };

    expect(validateConfig(connectorType, config, { configurationUtilities })).toEqual(config);
  });

  test('config validation returns an error if the specified URL isnt added to allowedHosts', () => {
    const configUtils = {
      ...actionsConfigMock.create(),
      ensureUriAllowed: (_: string) => {
        throw new Error(`target url is not present in allowedHosts`);
      },
    };

    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'http://mylisteningserver.com:9200/endpoint',
      headers: {
        'Content-Type': 'application/json',
      },
    };

    expect(() => {
      validateConfig(connectorType, config, { configurationUtilities: configUtils });
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating connector type config: error validation http action config: target url is not present in allowedHosts"`
    );
  });

  test('config validation returns an error if proxyUrl is not in allowedHosts', () => {
    const configUtils = {
      ...actionsConfigMock.create(),
      ensureUriAllowed: (url: string) => {
        if (url.includes('proxy.example.com')) {
          throw new Error('proxy url is not present in allowedHosts');
        }
      },
    };

    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'http://mylisteningserver.com:9200/endpoint',
      proxyUrl: 'http://proxy.example.com:8080',
    };

    expect(() => {
      validateConfig(connectorType, config, { configurationUtilities: configUtils });
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating connector type config: error validation http action config: proxy url is not present in allowedHosts"`
    );
  });

  describe('connector validation', () => {
    test('returns error when OAuth2 password grant credentials are missing', () => {
      const config: ConnectorTypeConfigType = {
        ...emptyConfig,
        url: 'http://mylisteningserver.com:9200/endpoint',
        authType: AuthType.OAuth2Password,
        accessTokenUrl: 'https://token.example.com',
      };

      expect(() => {
        validateConnector(connectorType, { config, secrets: emptySecrets });
      }).toThrowErrorMatchingInlineSnapshot(
        `"error validating action type connector: Username and password are required when OAuth2 password grant authentication is enabled"`
      );
    });

    test('returns error when OAuth2 password grant username is provided without password', () => {
      const config: ConnectorTypeConfigType = {
        ...emptyConfig,
        url: 'http://mylisteningserver.com:9200/endpoint',
        authType: AuthType.OAuth2Password,
        accessTokenUrl: 'https://token.example.com',
      };

      expect(() => {
        validateConnector(connectorType, { config, secrets: { ...emptySecrets, user: 'bob' } });
      }).toThrowErrorMatchingInlineSnapshot(
        `"error validating action type connector: Username and password are required when OAuth2 password grant authentication is enabled"`
      );
    });

    test('returns error when OAuth2 password grant password is provided without username', () => {
      const config: ConnectorTypeConfigType = {
        ...emptyConfig,
        url: 'http://mylisteningserver.com:9200/endpoint',
        authType: AuthType.OAuth2Password,
        accessTokenUrl: 'https://token.example.com',
      };

      expect(() => {
        validateConnector(connectorType, {
          config,
          secrets: { ...emptySecrets, password: 'supersecret' },
        });
      }).toThrowErrorMatchingInlineSnapshot(
        `"error validating action type connector: Username and password are required when OAuth2 password grant authentication is enabled"`
      );
    });

    test('succeeds when OAuth2 password grant credentials are provided', () => {
      const config: ConnectorTypeConfigType = {
        ...emptyConfig,
        url: 'http://mylisteningserver.com:9200/endpoint',
        authType: AuthType.OAuth2Password,
        accessTokenUrl: 'https://token.example.com',
      };
      const secrets: ConnectorTypeSecretsType = {
        ...emptySecrets,
        user: 'bob',
        password: 'supersecret',
      };

      expect(() => {
        validateConnector(connectorType, { config, secrets });
      }).not.toThrow();
    });

    test('returns error when hasProxyAuth is true but proxyUrl is missing', () => {
      const config: ConnectorTypeConfigType = {
        ...emptyConfig,
        url: 'http://mylisteningserver.com:9200/endpoint',
        hasProxyAuth: true,
      };
      const secrets: ConnectorTypeSecretsType = {
        ...emptySecrets,
        user: 'bob',
        password: 'supersecret',
        proxyUsername: 'proxyuser',
        proxyPassword: 'proxypass',
      };
      expect(() => {
        validateConnector(connectorType, { config, secrets });
      }).toThrowErrorMatchingInlineSnapshot(
        `"error validating action type connector: proxyUrl is required when proxy authentication is enabled"`
      );
    });

    test('returns error when hasProxyAuth is true but credentials are missing', () => {
      const config: ConnectorTypeConfigType = {
        ...emptyConfig,
        url: 'http://mylisteningserver.com:9200/endpoint',
        hasProxyAuth: true,
        proxyUrl: 'http://proxy.example.com:8080',
      };
      const secrets: ConnectorTypeSecretsType = {
        ...emptySecrets,
        user: 'bob',
        password: 'supersecret',
      };
      expect(() => {
        validateConnector(connectorType, { config, secrets });
      }).toThrowErrorMatchingInlineSnapshot(
        `"error validating action type connector: proxyUsername and proxyPassword are required when proxy authentication is enabled"`
      );
    });

    test('succeeds when hasProxyAuth is true with proxyUrl and credentials', () => {
      const config: ConnectorTypeConfigType = {
        ...emptyConfig,
        url: 'http://mylisteningserver.com:9200/endpoint',
        hasProxyAuth: true,
        proxyUrl: 'http://proxy.example.com:8080',
      };
      const secrets: ConnectorTypeSecretsType = {
        ...emptySecrets,
        user: 'bob',
        password: 'supersecret',
        proxyUsername: 'proxyuser',
        proxyPassword: 'proxypass',
      };
      expect(() => {
        validateConnector(connectorType, { config, secrets });
      }).not.toThrow();
    });

    test('succeeds when hasProxyAuth is false (no proxy auth)', () => {
      const config: ConnectorTypeConfigType = {
        ...emptyConfig,
        url: 'http://mylisteningserver.com:9200/endpoint',
        proxyUrl: 'http://proxy.example.com:8080',
      };
      const secrets: ConnectorTypeSecretsType = {
        ...emptySecrets,
        user: 'bob',
        password: 'supersecret',
      };
      expect(() => {
        validateConnector(connectorType, { config, secrets });
      }).not.toThrow();
    });
  });

  test('config validation fails when using disabled pfx certType', () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://mylisteningserver:9200/endpoint',
      authType: AuthType.SSL,
      certType: SSLCertType.PFX,
    };
    configurationUtilities.getWebhookSettings = jest.fn(() => ({
      ssl: { pfx: { enabled: false } },
    }));
    expect(() => {
      validateConfig(connectorType, config, { configurationUtilities });
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating connector type config: error validation http action config: certType \\"ssl-pfx\\" is disabled"`
    );
  });

  describe('OAuth2 Client Credentials', () => {
    test('throws if required OAuth2 config is missing', async () => {
      const config: ConnectorTypeConfigType = {
        ...emptyConfig,
        url: 'https://test.com',
        authType: AuthType.OAuth2ClientCredentials,
      };

      expect(() => {
        validateConfig(connectorType, config, { configurationUtilities });
      }).toThrowErrorMatchingInlineSnapshot(
        `"error validating connector type config: error validation http action config: missing Access Token URL (accessTokenUrl), Client ID (clientId) fields"`
      );
    });

    test('throws when additionalFields is no valid JSON', async () => {
      const config: ConnectorTypeConfigType = {
        ...emptyConfig,
        url: 'https://test.com',
        authType: AuthType.OAuth2ClientCredentials,
        accessTokenUrl: 'http://fake.test',
        clientId: 'fake-client-id',
        additionalFields: 'invalid-json',
      };

      expect(() => {
        validateConfig(connectorType, config, { configurationUtilities });
      }).toThrowErrorMatchingInlineSnapshot(
        `"error validating connector type config: error validation http action config: additionalFields must be a valid JSON object"`
      );
    });

    test('throws when additionalFields is "null"', async () => {
      const config: ConnectorTypeConfigType = {
        ...emptyConfig,
        url: 'https://test.com',
        authType: AuthType.OAuth2ClientCredentials,
        accessTokenUrl: 'http://fake.test',
        clientId: 'fake-client-id',
        additionalFields: 'null',
      };

      expect(() => {
        validateConfig(connectorType, config, { configurationUtilities });
      }).toThrowErrorMatchingInlineSnapshot(
        `"error validating connector type config: error validation http action config: additionalFields must be a valid JSON object"`
      );
    });

    test('throws when additionalFields is empty', async () => {
      const config: ConnectorTypeConfigType = {
        ...emptyConfig,
        url: 'https://test.com',
        authType: AuthType.OAuth2ClientCredentials,
        accessTokenUrl: 'http://fake.test',
        clientId: 'fake-client-id',
        additionalFields: '{}',
      };

      expect(() => {
        validateConfig(connectorType, config, { configurationUtilities });
      }).toThrowErrorMatchingInlineSnapshot(
        `"error validating connector type config: error validation http action config: additionalFields must be a valid JSON object"`
      );
    });

    test('throws when additionalFields is an array', async () => {
      const config: ConnectorTypeConfigType = {
        ...emptyConfig,
        url: 'https://test.com',
        authType: AuthType.OAuth2ClientCredentials,
        accessTokenUrl: 'http://fake.test',
        clientId: 'fake-client-id',
        additionalFields: '[]',
      };

      expect(() => {
        validateConfig(connectorType, config, { configurationUtilities });
      }).toThrowErrorMatchingInlineSnapshot(
        `"error validating connector type config: error validation http action config: additionalFields must be a valid JSON object"`
      );
    });
  });

  describe('OAuth2 Password', () => {
    test('throws if accessTokenUrl is missing', async () => {
      const config: ConnectorTypeConfigType = {
        ...emptyConfig,
        url: 'https://test.com',
        authType: AuthType.OAuth2Password,
      };

      expect(() => {
        validateConfig(connectorType, config, { configurationUtilities });
      }).toThrowErrorMatchingInlineSnapshot(
        `"error validating connector type config: error validation http action config: missing Access Token URL (accessTokenUrl) field"`
      );
    });

    test('passes when accessTokenUrl is set', async () => {
      const config: ConnectorTypeConfigType = {
        ...emptyConfig,
        url: 'https://test.com',
        authType: AuthType.OAuth2Password,
        accessTokenUrl: 'http://fake.test',
      };

      expect(() => {
        validateConfig(connectorType, config, { configurationUtilities });
      }).not.toThrow();
    });
  });
});

describe('params validation', () => {
  test('param validation passes when no fields are provided as none are required', () => {
    const params: Record<string, string> = {};
    expect(validateParams(connectorType, params, { configurationUtilities })).toEqual({
      method: 'GET',
    });
  });

  test('params validation passes when a valid body is provided', () => {
    const params: Record<string, string> = {
      body: 'count: {{ctx.payload.hits.total}}',
    };
    expect(validateParams(connectorType, params, { configurationUtilities })).toEqual({
      method: 'GET',
      ...params,
    });
  });

  test('params validation passes when body is a JSON object', () => {
    const params = {
      body: { key: 'value', nested: { n: 1 } },
    };
    expect(validateParams(connectorType, params, { configurationUtilities })).toEqual({
      method: 'GET',
      ...params,
    });
  });

  test('params validation passes when body is a JSON array', () => {
    const params = {
      body: [{ a: 1 }, 'b'],
    };
    expect(validateParams(connectorType, params, { configurationUtilities })).toEqual({
      method: 'GET',
      ...params,
    });
  });

  test('params validation passes when valid method is provided', () => {
    const params: Record<string, string> = {
      method: 'POST',
      body: 'some data',
    };
    expect(validateParams(connectorType, params, { configurationUtilities })).toEqual(params);
  });

  test('params validation passes when path is provided', () => {
    const params: Record<string, string> = {
      path: '/api/v1/endpoint',
    };
    expect(validateParams(connectorType, params, { configurationUtilities })).toEqual({
      method: 'GET',
      ...params,
    });
  });

  test('params validation passes when query is provided', () => {
    const params: Record<string, any> = {
      query: {
        key1: 'value1',
        key2: 'value2',
      },
    };
    expect(validateParams(connectorType, params, { configurationUtilities })).toEqual({
      method: 'GET',
      ...params,
    });
  });

  test('params validation passes when query contains numbers and booleans', () => {
    const params: Record<string, any> = {
      query: {
        limit: 100,
        active: true,
        flag: false,
      },
    };
    expect(validateParams(connectorType, params, { configurationUtilities })).toEqual({
      method: 'GET',
      ...params,
    });
  });

  test('params validation passes when query contains array values', () => {
    const params: Record<string, any> = {
      query: {
        tag: ['security', 'critical'],
        ids: [1, 2, 3],
      },
    };
    expect(validateParams(connectorType, params, { configurationUtilities })).toEqual({
      method: 'GET',
      ...params,
    });
  });

  test('params validation passes when headers are provided', () => {
    const params: Record<string, any> = {
      headers: {
        'X-Custom': 'value',
      },
    };
    expect(validateParams(connectorType, params, { configurationUtilities })).toEqual({
      method: 'GET',
      ...params,
    });
  });

  test('params validation passes when fetcher options are provided', () => {
    const params: Record<string, any> = {
      fetcher: {
        skip_ssl_verification: true,
        follow_redirects: false,
        max_redirects: 5,
        keep_alive: true,
      },
    };
    expect(validateParams(connectorType, params, { configurationUtilities })).toEqual({
      method: 'GET',
      ...params,
    });
  });

  test('params validation passes when form_data is provided', () => {
    const params: Record<string, any> = {
      form_data: {
        file: {
          content: 'hello world',
          filename: 'hello.txt',
          content_type: 'text/plain',
        },
        description: { content: 'monthly sync' },
      },
    };
    expect(validateParams(connectorType, params, { configurationUtilities })).toEqual({
      method: 'GET',
      ...params,
    });
  });
});

describe('execute()', () => {
  beforeAll(() => {
    requestMock.mockReset();
  });

  beforeEach(() => {
    jest.resetAllMocks();
    requestMock.mockReset();
    requestMock.mockResolvedValue({
      status: 200,
      statusText: 'OK',
      data: Buffer.from(JSON.stringify({ result: 'success' }), 'utf-8'),
      headers: { 'content-type': 'application/json' },
      config: {},
    });
  });

  test('execute with username/password sends request with basic auth', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://abc.def',
      headers: { aheader: 'a value' },
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: { ...emptySecrets, user: 'abc', password: '123' },
      params: {
        method: 'POST',
        path: '/my-endpoint',
        body: 'some data',
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    delete requestMock.mock.calls[0][0].configurationUtilities;
    expect(requestMock.mock.calls[0][0]).toMatchSnapshot({
      axios: undefined,
      connectorUsageCollector: {
        usage: {
          requestBodyBytes: 0,
        },
      },
      data: 'some data',
      headers: {
        Authorization: 'Basic YWJjOjEyMw==',
        aheader: 'a value',
      },
      logger: expect.any(Object),
      method: 'POST',
      proxyOverrides: undefined,
      sslOverrides: {},
      url: 'https://abc.def/my-endpoint',
    });
  });

  test('execute with secret headers and basic auth', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://abc.def',
      headers: { aheader: 'a value' },
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: {
        ...emptySecrets,
        user: 'abc',
        password: '123',
        secretHeaders: { secretKey: 'secretValue' },
      },
      params: {
        method: 'POST',
        path: '/my-endpoint',
        body: 'some data',
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    delete requestMock.mock.calls[0][0].configurationUtilities;
    expect(requestMock.mock.calls[0][0]).toMatchSnapshot({
      axios: undefined,
      connectorUsageCollector: {
        usage: {
          requestBodyBytes: 0,
        },
      },
      data: 'some data',
      headers: {
        Authorization: 'Basic YWJjOjEyMw==',
        aheader: 'a value',
        secretKey: 'secretValue',
      },
      logger: expect.any(Object),
      method: 'POST',
      proxyOverrides: undefined,
      sslOverrides: {},
      url: 'https://abc.def/my-endpoint',
    });
  });

  test('execute with secret headers and basic auth when header keys overlap', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://abc.def',
      headers: { aheader: 'a value' },
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: {
        ...emptySecrets,
        user: 'abc',
        password: '123',
        secretHeaders: { Authorization: 'secretAuthorizationValue' },
      },
      params: {
        method: 'POST',
        path: '/my-endpoint',
        body: 'some data',
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    delete requestMock.mock.calls[0][0].configurationUtilities;
    expect(requestMock.mock.calls[0][0]).toMatchSnapshot({
      axios: undefined,
      connectorUsageCollector: {
        usage: {
          requestBodyBytes: 0,
        },
      },
      data: 'some data',
      headers: {
        Authorization: 'secretAuthorizationValue',
        aheader: 'a value',
      },
      logger: expect.any(Object),
      method: 'POST',
      proxyOverrides: undefined,
      sslOverrides: {},
      url: 'https://abc.def/my-endpoint',
    });
  });

  test('execute with ssl adds ssl settings to sslOverrides', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://abc.def',
      headers: { aheader: 'a value' },
      authType: AuthType.SSL,
      certType: SSLCertType.CRT,
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: {
        ...emptySecrets,
        crt: CRT_FILE,
        key: KEY_FILE,
        password: 'passss',
      },
      params: {
        method: 'POST',
        path: '/my-endpoint',
        body: 'some data',
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    delete requestMock.mock.calls[0][0].configurationUtilities;

    expect(requestMock.mock.calls[0][0].sslOverrides).toMatchObject({
      cert: expect.any(Object),
      key: expect.any(Object),
      passphrase: 'passss',
    });
  });

  test('execute with exception maxContentLength size exceeded should log the proper error', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://abc.def',
      headers: { aheader: 'a value' },
    };
    requestMock.mockReset();
    requestMock.mockRejectedValueOnce({
      tag: 'err',
      isAxiosError: true,
      message: 'maxContentLength size of 1000000 exceeded',
    });
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: { ...emptySecrets, user: 'abc', password: '123' },
      params: {
        method: 'POST',
        path: '/my-endpoint',
        body: 'some data',
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });
    expect(mockedLogger.error).toHaveBeenCalledWith(
      'error on some-id http event: maxContentLength size of 1000000 exceeded'
    );
  });

  test('execute without username/password sends request without basic auth', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://abc.def',
      headers: { aheader: 'a value' },
      hasAuth: false,
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: emptySecrets,
      params: {
        method: 'POST',
        path: '/my-endpoint',
        body: 'some data',
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    delete requestMock.mock.calls[0][0].configurationUtilities;
    expect(requestMock.mock.calls[0][0].headers).toEqual({
      aheader: 'a value',
    });
    expect(requestMock.mock.calls[0][0].url).toBe('https://abc.def/my-endpoint');
  });

  test('execute stringifies object body before sending', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://abc.def',
    };
    const body = { foo: 'bar', n: 42 };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: { ...emptySecrets, user: 'abc', password: '123' },
      params: {
        method: 'POST',
        path: '/my-endpoint',
        body,
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    expect(requestMock.mock.calls[0][0].data).toBe(JSON.stringify(body));
  });

  test('execute stringifies array body before sending', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://abc.def',
    };
    const body = [1, { two: true }];
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: { ...emptySecrets, user: 'abc', password: '123' },
      params: {
        method: 'POST',
        path: '/my-endpoint',
        body,
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    expect(requestMock.mock.calls[0][0].data).toBe(JSON.stringify(body));
  });

  test('execute throws error if body is not serializable', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://abc.def',
    };
    const body = {
      foo: {
        toJSON() {
          throw new Error('foo is not serializable');
        },
      },
    };
    const result = await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: { ...emptySecrets, user: 'abc', password: '123' },
      params: {
        method: 'POST',
        path: '/my-endpoint',
        body: body as any,
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    expect(result?.status).toBe('error');
    expect(result?.serviceMessage).toContain(
      'Error serializing request body: foo is not serializable'
    );
    expect(requestMock).not.toHaveBeenCalled();
  });

  describe('form_data (multipart/form-data)', () => {
    const baseConfig: ConnectorTypeConfigType = { ...emptyConfig, url: 'https://abc.def' };

    test('sends a native FormData body when form_data is set', async () => {
      await connectorType.executor?.({
        actionId: 'some-id',
        services,
        config: baseConfig,
        secrets: { ...emptySecrets, user: 'abc', password: '123' },
        params: {
          method: 'POST',
          path: '/upload',
          form_data: {
            file: {
              content: '{"a":1}\n',
              filename: 'export.ndjson',
              content_type: 'application/ndjson',
            },
          },
        },
        configurationUtilities,
        logger: mockedLogger,
        connectorUsageCollector,
      });

      const call = requestMock.mock.calls[0][0];
      // Native FormData; axios will set the multipart Content-Type with the
      // correct boundary itself, so we don't pass a Content-Type header.
      expect(call.data).toBeInstanceOf(FormData);
      expect(call.headers['content-type']).toBeUndefined();
      expect(call.headers['Content-Type']).toBeUndefined();
    });

    test('does not mark the generated multipart Content-Type as a secret header', async () => {
      await connectorType.executor?.({
        actionId: 'some-id',
        services,
        config: baseConfig,
        secrets: {
          ...emptySecrets,
          secretHeaders: { 'Content-Type': 'secret-value', 'X-Token': 'secret-token' },
        },
        params: {
          method: 'POST',
          path: '/upload',
          form_data: { field: { content: 'value' } },
        },
        configurationUtilities,
        logger: mockedLogger,
        connectorUsageCollector,
      });

      expect(requestMock.mock.calls[0][0].secretHeaderNames).toEqual(['X-Token']);
    });

    test('does not mark a secret header replaced by a params header as secret', async () => {
      await connectorType.executor?.({
        actionId: 'some-id',
        services,
        config: baseConfig,
        secrets: { ...emptySecrets, secretHeaders: { 'X-Token': 'secret-token' } },
        params: { method: 'GET', path: '/', headers: { 'X-Token': 'public' } },
        configurationUtilities,
        logger: mockedLogger,
        connectorUsageCollector,
      });

      expect(requestMock.mock.calls[0][0].secretHeaderNames).toEqual([]);
    });

    test('keeps a secret header marked when a params header repeats its name with other casing', async () => {
      await connectorType.executor?.({
        actionId: 'some-id',
        services,
        config: baseConfig,
        secrets: { ...emptySecrets, secretHeaders: { 'X-Token': 'secret-token' } },
        params: { method: 'GET', path: '/', headers: { 'x-token': 'public' } },
        configurationUtilities,
        logger: mockedLogger,
        connectorUsageCollector,
      });

      // Both spellings reach axios, and which one it sends depends on its merge order.
      expect(requestMock.mock.calls[0][0].secretHeaderNames).toEqual(['X-Token']);
    });

    test('strips user-supplied Content-Type so axios can set the multipart boundary', async () => {
      await connectorType.executor?.({
        actionId: 'some-id',
        services,
        config: { ...baseConfig, headers: { 'content-type': 'application/json' } },
        secrets: { ...emptySecrets, user: 'abc', password: '123' },
        params: {
          method: 'POST',
          path: '/upload',
          headers: { 'content-type': 'text/plain' },
          form_data: {
            file: { content: 'hello', filename: 'h.txt' },
          },
        },
        configurationUtilities,
        logger: mockedLogger,
        connectorUsageCollector,
      });

      const headers = requestMock.mock.calls[0][0].headers;
      // Both casings of Content-Type are removed in form_data mode so axios
      // can set its own multipart Content-Type with the correct boundary.
      expect(headers['content-type']).toBeUndefined();
      expect(headers['Content-Type']).toBeUndefined();
    });

    test('appends a file part when filename is provided and a plain field when it is not', async () => {
      await connectorType.executor?.({
        actionId: 'some-id',
        services,
        config: baseConfig,
        secrets: { ...emptySecrets, user: 'abc', password: '123' },
        params: {
          method: 'POST',
          path: '/upload',
          form_data: {
            file: { content: 'binary-ish', filename: 'a.bin', content_type: 'application/x-bin' },
            description: { content: 'monthly sync' },
          },
        },
        configurationUtilities,
        logger: mockedLogger,
        connectorUsageCollector,
      });

      const form = requestMock.mock.calls[0][0].data as FormData;
      const entries = Array.from(form.entries());

      // File field is wrapped as a File (Blob with a name) carrying the
      // user's content_type; the Blob content round-trips intact.
      const fileEntry = entries.find(([key]) => key === 'file')?.[1];
      expect(fileEntry).toBeInstanceOf(Blob);
      const file = fileEntry as File;
      expect(file.name).toBe('a.bin');
      expect(file.type).toBe('application/x-bin');
      expect(await file.text()).toBe('binary-ish');

      // Plain field is stored as a string (no filename, no per-part content type).
      const descEntry = entries.find(([key]) => key === 'description')?.[1];
      expect(typeof descEntry).toBe('string');
      expect(descEntry).toBe('monthly sync');
    });

    test('returns an error when both body and form_data are provided', async () => {
      const result = await connectorType.executor?.({
        actionId: 'some-id',
        services,
        config: baseConfig,
        secrets: { ...emptySecrets, user: 'abc', password: '123' },
        params: {
          method: 'POST',
          path: '/upload',
          body: 'some data',
          form_data: { file: { content: 'x', filename: 'x.txt' } },
        },
        configurationUtilities,
        logger: mockedLogger,
        connectorUsageCollector,
      });

      expect(result?.status).toBe('error');
      expect(result?.serviceMessage).toBe('Cannot set both body and form_data');
      expect(requestMock).not.toHaveBeenCalled();
    });

    test('returns an error when body is set and form_data is an empty object', async () => {
      const result = await connectorType.executor?.({
        actionId: 'some-id',
        services,
        config: baseConfig,
        secrets: { ...emptySecrets, user: 'abc', password: '123' },
        params: {
          method: 'POST',
          path: '/upload',
          body: 'some data',
          form_data: {},
        },
        configurationUtilities,
        logger: mockedLogger,
        connectorUsageCollector,
      });

      expect(result?.status).toBe('error');
      expect(result?.serviceMessage).toBe('Cannot set both body and form_data');
      expect(requestMock).not.toHaveBeenCalled();
    });

    test('round-trips raw bytes when encoding is base64', async () => {
      const bytes = Buffer.from([0x00, 0xff, 0x10, 0x20, 0x7f, 0x80, 0xab, 0xcd]);

      await connectorType.executor?.({
        actionId: 'some-id',
        services,
        config: baseConfig,
        secrets: { ...emptySecrets, user: 'abc', password: '123' },
        params: {
          method: 'POST',
          path: '/upload',
          form_data: {
            file: {
              content: bytes.toString('base64'),
              filename: 'binary.bin',
              content_type: 'application/x-bin',
              encoding: 'base64',
            },
          },
        },
        configurationUtilities,
        logger: mockedLogger,
        connectorUsageCollector,
      });

      const form = requestMock.mock.calls[0][0].data as FormData;
      const entry = Array.from(form.entries()).find(([key]) => key === 'file')?.[1];
      expect(entry).toBeInstanceOf(Blob);
      const file = entry as File;
      expect(file.name).toBe('binary.bin');
      expect(file.type).toBe('application/x-bin');
      const roundTripped = Buffer.from(await file.arrayBuffer());
      expect(roundTripped.equals(bytes)).toBe(true);
    });

    test('defaults base64 fields to application/octet-stream when content_type is omitted', async () => {
      await connectorType.executor?.({
        actionId: 'some-id',
        services,
        config: baseConfig,
        secrets: { ...emptySecrets, user: 'abc', password: '123' },
        params: {
          method: 'POST',
          path: '/upload',
          form_data: {
            blob_field: {
              content: Buffer.from([0x01, 0x02, 0x03]).toString('base64'),
              encoding: 'base64',
            },
          },
        },
        configurationUtilities,
        logger: mockedLogger,
        connectorUsageCollector,
      });

      const form = requestMock.mock.calls[0][0].data as FormData;
      const entry = Array.from(form.entries()).find(([key]) => key === 'blob_field')?.[1];
      // Base64 fields always go through the Blob branch (never plain text),
      // even when no filename or content_type is set.
      expect(entry).toBeInstanceOf(Blob);
      expect((entry as Blob).type).toBe('application/octet-stream');
    });

    test('tolerates whitespace inside base64 content (e.g. line-wrapped input)', async () => {
      const bytes = Buffer.from('hello world');
      const wrapped = bytes.toString('base64').replace(/(.{4})/g, '$1\n');

      await connectorType.executor?.({
        actionId: 'some-id',
        services,
        config: baseConfig,
        secrets: { ...emptySecrets, user: 'abc', password: '123' },
        params: {
          method: 'POST',
          path: '/upload',
          form_data: {
            file: {
              content: wrapped,
              filename: 'hello.txt',
              content_type: 'text/plain',
              encoding: 'base64',
            },
          },
        },
        configurationUtilities,
        logger: mockedLogger,
        connectorUsageCollector,
      });

      const form = requestMock.mock.calls[0][0].data as FormData;
      const entry = Array.from(form.entries()).find(([key]) => key === 'file')?.[1] as File;
      expect(await entry.text()).toBe('hello world');
    });

    test('returns an error when encoding is base64 and content is not valid base64', async () => {
      const result = await connectorType.executor?.({
        actionId: 'some-id',
        services,
        config: baseConfig,
        secrets: { ...emptySecrets, user: 'abc', password: '123' },
        params: {
          method: 'POST',
          path: '/upload',
          form_data: {
            file: {
              content: 'not valid base64!!!',
              encoding: 'base64',
            },
          },
        },
        configurationUtilities,
        logger: mockedLogger,
        connectorUsageCollector,
      });

      expect(result?.status).toBe('error');
      expect(result?.serviceMessage).toBe('Invalid base64 content in form_data field "file"');
      expect(requestMock).not.toHaveBeenCalled();
    });

    test('returns an error when aggregate form_data size exceeds max_content_length', async () => {
      // Each field is well under the cap individually, but together they overflow.
      const result = await connectorType.executor?.({
        actionId: 'some-id',
        services,
        config: baseConfig,
        secrets: { ...emptySecrets, user: 'abc', password: '123' },
        params: {
          method: 'POST',
          path: '/upload',
          form_data: {
            a: { content: 'x'.repeat(400) },
            b: { content: 'y'.repeat(400) },
            c: { content: 'z'.repeat(400) },
          },
          fetcher: { max_content_length: 1000 },
        },
        configurationUtilities,
        logger: mockedLogger,
        connectorUsageCollector,
      });

      expect(result?.status).toBe('error');
      expect(result?.serviceMessage).toBe('form_data exceeds max_content_length (1000 bytes)');
      expect(requestMock).not.toHaveBeenCalled();
    });

    test('sends form_data when aggregate size is under max_content_length', async () => {
      await connectorType.executor?.({
        actionId: 'some-id',
        services,
        config: baseConfig,
        secrets: { ...emptySecrets, user: 'abc', password: '123' },
        params: {
          method: 'POST',
          path: '/upload',
          form_data: {
            a: { content: 'x'.repeat(400) },
            b: { content: 'y'.repeat(400) },
            c: { content: 'z'.repeat(400) },
          },
          fetcher: { max_content_length: 2000 },
        },
        configurationUtilities,
        logger: mockedLogger,
        connectorUsageCollector,
      });

      expect(requestMock).toHaveBeenCalledTimes(1);
      expect(requestMock.mock.calls[0][0].data).toBeInstanceOf(FormData);
    });

    test('returns an error when a single form_data field exceeds max_content_length', async () => {
      const result = await connectorType.executor?.({
        actionId: 'some-id',
        services,
        config: baseConfig,
        secrets: { ...emptySecrets, user: 'abc', password: '123' },
        params: {
          method: 'POST',
          path: '/upload',
          form_data: {
            file: { content: 'x'.repeat(2000), filename: 'big.txt' },
          },
          fetcher: { max_content_length: 1000 },
        },
        configurationUtilities,
        logger: mockedLogger,
        connectorUsageCollector,
      });

      expect(result?.status).toBe('error');
      expect(result?.serviceMessage).toBe('form_data exceeds max_content_length (1000 bytes)');
      expect(requestMock).not.toHaveBeenCalled();
    });

    test('skips the form_data size check when max_content_length is not set', async () => {
      await connectorType.executor?.({
        actionId: 'some-id',
        services,
        config: baseConfig,
        secrets: { ...emptySecrets, user: 'abc', password: '123' },
        params: {
          method: 'POST',
          path: '/upload',
          form_data: {
            big: { content: 'x'.repeat(100_000) },
          },
        },
        configurationUtilities,
        logger: mockedLogger,
        connectorUsageCollector,
      });

      expect(requestMock).toHaveBeenCalledTimes(1);
      expect(requestMock.mock.calls[0][0].data).toBeInstanceOf(FormData);
    });

    test('uses the decoded byte estimate (not the encoded length) for base64 fields', async () => {
      // 100 raw bytes → 136 base64 chars. With cap=120, the encoded length
      // exceeds the cap but the decoded size (~102 with ceil(.75 * 136)) is
      // what matters — and even that is over 120? No: 102 < 120, passes.
      const bytes = Buffer.alloc(100, 0xab);
      const encoded = bytes.toString('base64');
      expect(encoded.length).toBeGreaterThan(120); // sanity check on the fixture

      await connectorType.executor?.({
        actionId: 'some-id',
        services,
        config: baseConfig,
        secrets: { ...emptySecrets, user: 'abc', password: '123' },
        params: {
          method: 'POST',
          path: '/upload',
          form_data: {
            file: { content: encoded, encoding: 'base64' },
          },
          fetcher: { max_content_length: 120 },
        },
        configurationUtilities,
        logger: mockedLogger,
        connectorUsageCollector,
      });

      expect(requestMock).toHaveBeenCalledTimes(1);
    });
  });

  test('renders parameter templates as expected', async () => {
    const rogue = `double-quote:"; line-break->\n`;

    expect(connectorType.renderParameterTemplates).toBeTruthy();
    const paramsWithTemplates = {
      body: '{"x": "{{rogue}}"}',
      url: 'https://example.com/{{path}}',
      method: 'GET' as const,
      path: '/api/{{version}}',
      query: {
        key: '{{value}}',
      },
      headers: {
        'X-Custom': '{{headerValue}}',
      },
    };
    const variables = {
      rogue,
      path: 'test',
      version: 'v1',
      value: 'test-value',
      headerValue: 'test-header',
    };
    const params = connectorType.renderParameterTemplates!(
      mockedLogger,
      paramsWithTemplates,
      variables
    );

    let paramsObject: any;
    try {
      paramsObject = JSON.parse(`${params.body}`);
    } catch (err) {
      expect(err).toBe(null); // kinda weird, but test should fail if it can't parse
    }

    expect(paramsObject.x).toBe(rogue);
    expect(params.body).toBe(`{"x": "double-quote:\\"; line-break->\\n"}`);
    expect(params.url).toBe('https://example.com/test');
    expect(params.path).toBe('/api/v1');
    expect(params.query?.key).toBe('test-value');
    expect(params.headers?.['X-Custom']).toBe('test-header');
  });

  test('does not apply mustache to non-string body', () => {
    const paramsWithObjectBody = {
      body: { x: '{{not_a_template}}' },
      method: 'POST' as const,
    };
    const params = connectorType.renderParameterTemplates!(mockedLogger, paramsWithObjectBody, {
      not_a_template: 'replaced',
    });
    expect(params.body).toEqual({ x: '{{not_a_template}}' });
  });

  test('execute combines base URL and path correctly', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://abc.def',
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: { ...emptySecrets, user: 'abc', password: '123' },
      params: {
        method: 'GET',
        path: '/api/v1/endpoint',
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    expect(requestMock.mock.calls[0][0].url).toBe('https://abc.def/api/v1/endpoint');
  });

  test('execute combines base URL and path with query string', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://abc.def',
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: { ...emptySecrets, user: 'abc', password: '123' },
      params: {
        method: 'GET',
        path: '/api/v1/endpoint',
        query: {
          key1: 'value1',
          key2: 'value2',
        },
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    expect(requestMock.mock.calls[0][0].url).toContain('https://abc.def/api/v1/endpoint?');
    expect(requestMock.mock.calls[0][0].url).toContain('key1=value1');
    expect(requestMock.mock.calls[0][0].url).toContain('key2=value2');
  });

  test('execute preserves a query string embedded in path', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://abc.def',
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: { ...emptySecrets, user: 'abc', password: '123' },
      params: {
        method: 'GET',
        path: '/api/users.info?user=U123',
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    expect(requestMock.mock.calls[0][0].url).toBe('https://abc.def/api/users.info?user=U123');
  });

  test('execute preserves query strings in both the base URL and path', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://abc.def?tenant=1',
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: { ...emptySecrets, user: 'abc', password: '123' },
      params: {
        method: 'GET',
        path: '/api/users.info?user=U123',
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    expect(requestMock.mock.calls[0][0].url).toBe(
      'https://abc.def/api/users.info?tenant=1&user=U123'
    );
  });

  test('execute preserves the raw encoding of a query string embedded in path', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://abc.def',
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: { ...emptySecrets, user: 'abc', password: '123' },
      params: {
        method: 'GET',
        path: '/api/search?q=a%20b&flag&symbol=~',
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    expect(requestMock.mock.calls[0][0].url).toBe(
      'https://abc.def/api/search?q=a%20b&flag&symbol=~'
    );
  });

  test('execute combines inline, explicit, and secret query parameters', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://abc.def',
      hasAuth: false,
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: {
        ...emptySecrets,
        secretQueryParams: { apiKey: 'secret-api-key' },
      },
      params: {
        method: 'GET',
        path: '/api/search?q=a%20b&flag&symbol=~',
        query: { page: '1' },
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    expect(requestMock.mock.calls[0][0].url).toBe(
      'https://abc.def/api/search?q=a%20b&flag&symbol=~&apiKey=secret-api-key&page=1'
    );
  });

  test('execute injects secretQueryParams from connector secrets into URL', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://maps.googleapis.com/maps/api/geocode/json',
      hasAuth: false,
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: {
        ...emptySecrets,
        secretQueryParams: { key: 'secret-api-key' },
      },
      params: {
        method: 'GET',
        query: { address: 'Beijing' },
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    expect(requestMock.mock.calls[0][0].url).toContain('key=secret-api-key');
    expect(requestMock.mock.calls[0][0].url).toContain('address=Beijing');
  });

  test('execute params.query takes precedence over secretQueryParams', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://example.com/api',
      hasAuth: false,
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: {
        ...emptySecrets,
        secretQueryParams: { version: 'v1', apiKey: 'secret' },
      },
      params: {
        method: 'GET',
        query: { version: 'v2' },
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    const resultUrl = requestMock.mock.calls[0][0].url;
    expect(resultUrl).toContain('version=v2');
    expect(resultUrl).not.toContain('version=v1');
    expect(resultUrl).toContain('apiKey=secret');
  });

  test('execute appends query params with & when base URL already has query', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://example.com/api?address=1',
      hasAuth: false,
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: emptySecrets,
      params: {
        method: 'GET',
        query: { key: 'value' },
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    const resultUrl = requestMock.mock.calls[0][0].url;
    expect(resultUrl).toContain('https://example.com/api?address=1');
    expect(resultUrl).toContain('&key=value');
  });

  test('execute deduplicates query params already present in URL', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://example.com/api?address=1',
      hasAuth: false,
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: {
        ...emptySecrets,
        secretQueryParams: { address: 'secret-address', apiKey: 'secret' },
      },
      params: {
        method: 'GET',
        query: { address: 'override' },
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    const resultUrl = requestMock.mock.calls[0][0].url;
    // URL-hardcoded 'address=1' takes precedence (already in URL)
    expect(resultUrl).toContain('address=1');
    expect(resultUrl).not.toContain('address=override');
    expect(resultUrl).not.toContain('address=secret-address');
    expect(resultUrl).toContain('apiKey=secret');
  });

  test('execute handles null secretQueryParams', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://example.com/api',
      hasAuth: false,
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: emptySecrets,
      params: {
        method: 'GET',
        query: { foo: 'bar' },
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    const resultUrl = requestMock.mock.calls[0][0].url;
    expect(resultUrl).toContain('foo=bar');
  });

  test('execute handles empty secretQueryParams', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://example.com/api',
      hasAuth: false,
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: {
        ...emptySecrets,
        secretQueryParams: {},
      },
      params: {
        method: 'GET',
        query: { foo: 'bar' },
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    const resultUrl = requestMock.mock.calls[0][0].url;
    expect(resultUrl).toContain('foo=bar');
  });

  test('execute appends numeric and boolean query params as strings', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://example.com/api',
      hasAuth: false,
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: emptySecrets,
      params: {
        method: 'GET',
        query: { limit: 100, active: true },
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    const resultUrl = requestMock.mock.calls[0][0].url;
    expect(resultUrl).toContain('limit=100');
    expect(resultUrl).toContain('active=true');
  });

  test('execute repeats key for array query params', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://example.com/api',
      hasAuth: false,
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: emptySecrets,
      params: {
        method: 'GET',
        query: { tag: ['security', 'critical'] },
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    const resultUrl = requestMock.mock.calls[0][0].url;
    expect(resultUrl).toContain('tag=security');
    expect(resultUrl).toContain('tag=critical');
  });

  test('execute appends mixed scalar and array query params', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://example.com/api',
      hasAuth: false,
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: emptySecrets,
      params: {
        method: 'GET',
        query: { status: 'active', limit: 50, tag: ['a', 'b'] },
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    const resultUrl = requestMock.mock.calls[0][0].url;
    expect(resultUrl).toContain('status=active');
    expect(resultUrl).toContain('limit=50');
    expect(resultUrl).toContain('tag=a');
    expect(resultUrl).toContain('tag=b');
  });

  test('execute uses params.url when config.url is not provided', async () => {
    const config: ConnectorTypeConfigType = { ...emptyConfig };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: { ...emptySecrets, user: 'abc', password: '123' },
      params: {
        method: 'GET',
        url: 'https://example.com',
        path: '/api/endpoint',
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    expect(requestMock.mock.calls[0][0].url).toBe('https://example.com/api/endpoint');
  });

  test('execute returns error when URL is missing', async () => {
    const config: ConnectorTypeConfigType = { ...emptyConfig };
    const result = await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: { ...emptySecrets, user: 'abc', password: '123' },
      params: {
        method: 'GET',
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    expect(result?.status).toBe('error');
    expect(result?.serviceMessage).toBe('URL is required');
  });

  test('execute merges params headers with config headers', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://abc.def',
      headers: { 'Config-Header': 'config-value' },
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: { ...emptySecrets, user: 'abc', password: '123' },
      params: {
        method: 'POST',
        path: '/my-endpoint',
        headers: {
          'Params-Header': 'params-value',
        },
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    expect(requestMock.mock.calls[0][0].headers).toMatchObject({
      Authorization: 'Basic YWJjOjEyMw==',
      'Config-Header': 'config-value',
      'Params-Header': 'params-value',
    });
  });

  test('execute handles fetcher skip_ssl_verification', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://abc.def',
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: { ...emptySecrets, user: 'abc', password: '123' },
      params: {
        method: 'POST',
        path: '/my-endpoint',
        fetcher: {
          skip_ssl_verification: true,
        },
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    expect(requestMock.mock.calls[0][0].sslOverrides).toMatchObject({
      verificationMode: 'none',
    });
  });

  test('execute handles fetcher follow_redirects false', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://abc.def',
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: { ...emptySecrets, user: 'abc', password: '123' },
      params: {
        method: 'POST',
        path: '/my-endpoint',
        fetcher: {
          follow_redirects: false,
        },
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    expect(requestMock.mock.calls[0][0].maxRedirects).toBe(0);
  });

  test('execute handles fetcher max_redirects', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://abc.def',
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: { ...emptySecrets, user: 'abc', password: '123' },
      params: {
        method: 'POST',
        path: '/my-endpoint',
        fetcher: {
          max_redirects: 5,
        },
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    expect(requestMock.mock.calls[0][0].maxRedirects).toBe(5);
  });

  test('execute handles fetcher keep_alive', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://abc.def',
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: { ...emptySecrets, user: 'abc', password: '123' },
      params: {
        method: 'POST',
        path: '/my-endpoint',
        fetcher: {
          keep_alive: true,
        },
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    expect(requestMock.mock.calls[0][0].keepAlive).toBe(true);
  });

  test('passes fetcher.timeout to the request as its timeout', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://abc.def',
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: { ...emptySecrets, user: 'abc', password: '123' },
      params: {
        method: 'POST',
        path: '/my-endpoint',
        fetcher: {
          timeout: 300_000,
        },
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    expect(requestMock.mock.calls[0][0].timeout).toBe(300_000);
  });

  test('execute passes signal to the request call', async () => {
    const controller = new AbortController();
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://abc.def',
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: { ...emptySecrets, user: 'abc', password: '123' },
      params: {
        method: 'POST',
        path: '/my-endpoint',
        body: 'some data',
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
      signal: controller.signal,
    });

    expect(requestMock.mock.calls[0][0].signal).toBe(controller.signal);
  });

  test('execute passes proxyOverrides to request when config.proxyUrl is set', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://abc.def',
      proxyUrl: 'http://proxy.example.com:8080',
      proxyVerificationMode: 'certificate',
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: { ...emptySecrets, user: 'abc', password: '123' },
      params: {
        method: 'POST',
        path: '/my-endpoint',
        body: 'some data',
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    expect(requestMock.mock.calls[0][0].proxyOverrides).toEqual({
      proxyUrl: 'http://proxy.example.com:8080/',
      proxyBypassHosts: undefined,
      proxyOnlyHosts: undefined,
      proxySSLSettings: { verificationMode: 'certificate' },
    });
  });

  test('execute passes proxyOverrides with credentials in URL when proxy auth is set', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://abc.def',
      hasProxyAuth: true,
      proxyUrl: 'http://proxy.example.com:8080',
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: {
        ...emptySecrets,
        user: 'abc',
        password: '123',
        proxyUsername: 'proxyuser',
        proxyPassword: 'proxypass',
      },
      params: {
        method: 'POST',
        path: '/my-endpoint',
        body: 'some data',
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    const proxyOverrides = requestMock.mock.calls[0][0].proxyOverrides;
    expect(proxyOverrides?.proxyUrl).toBe('http://proxyuser:proxypass@proxy.example.com:8080/');
    expect(proxyOverrides?.proxySSLSettings).toEqual({ verificationMode: 'full' });
  });

  test('execute returns response with status, statusText, headers, and data', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://abc.def',
    };
    const result = await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: { ...emptySecrets, user: 'abc', password: '123' },
      params: {
        method: 'POST',
        path: '/my-endpoint',
        body: 'some data',
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    expect(result?.status).toBe('ok');
    expect(result?.data).toMatchObject({
      status: 200,
      statusText: 'OK',
      headers: expect.any(Object),
      data: { result: 'success' },
    });
  });

  test('execute passes responseType arraybuffer to the request call', async () => {
    const config: ConnectorTypeConfigType = {
      ...emptyConfig,
      url: 'https://abc.def',
    };
    await connectorType.executor?.({
      actionId: 'some-id',
      services,
      config,
      secrets: { ...emptySecrets, user: 'abc', password: '123' },
      params: {
        method: 'GET',
        path: '/api',
      },
      configurationUtilities,
      logger: mockedLogger,
      connectorUsageCollector,
    });

    expect(requestMock.mock.calls[0][0].responseType).toBe('arraybuffer');
  });

  describe('response body decoding (text vs binary)', () => {
    test('should return parsed JSON when content-type is application/json', async () => {
      const config: ConnectorTypeConfigType = { ...emptyConfig, url: 'https://abc.def' };
      requestMock.mockResolvedValueOnce({
        status: 200,
        statusText: 'OK',
        data: Buffer.from(JSON.stringify({ id: 1 }), 'utf-8'),
        headers: { 'content-type': 'application/json' },
        config: {},
      });

      const result = await connectorType.executor?.({
        actionId: 'some-id',
        services,
        config,
        secrets: { ...emptySecrets, user: 'abc', password: '123' },
        params: { method: 'GET', path: '/r' },
        configurationUtilities,
        logger: mockedLogger,
        connectorUsageCollector,
      });

      expect(result?.status).toBe('ok');
      expect((result?.data as { data: unknown }).data).toEqual({ id: 1 });
    });

    test('should return plain text for text/plain', async () => {
      const config: ConnectorTypeConfigType = { ...emptyConfig, url: 'https://abc.def' };
      requestMock.mockResolvedValueOnce({
        status: 200,
        statusText: 'OK',
        data: Buffer.from('hello', 'utf-8'),
        headers: { 'content-type': 'text/plain' },
        config: {},
      });

      const result = await connectorType.executor?.({
        actionId: 'some-id',
        services,
        config,
        secrets: { ...emptySecrets, user: 'abc', password: '123' },
        params: { method: 'GET', path: '/r' },
        configurationUtilities,
        logger: mockedLogger,
        connectorUsageCollector,
      });

      expect((result?.data as { data: unknown }).data).toBe('hello');
    });

    test('should base64-encode image/png and round-trip bytes', async () => {
      const config: ConnectorTypeConfigType = { ...emptyConfig, url: 'https://abc.def' };
      const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      requestMock.mockResolvedValueOnce({
        status: 200,
        statusText: 'OK',
        data: pngHeader,
        headers: { 'content-type': 'image/png' },
        config: {},
      });

      const result = await connectorType.executor?.({
        actionId: 'some-id',
        services,
        config,
        secrets: { ...emptySecrets, user: 'abc', password: '123' },
        params: { method: 'GET', path: '/img' },
        configurationUtilities,
        logger: mockedLogger,
        connectorUsageCollector,
      });

      const data = (result?.data as { data: string }).data;
      expect(typeof data).toBe('string');
      expect(Buffer.from(data, 'base64')).toEqual(pngHeader);
    });

    test('should base64-encode application/pdf', async () => {
      const config: ConnectorTypeConfigType = { ...emptyConfig, url: 'https://abc.def' };
      const bytes = Buffer.from('%PDF-1.4\n', 'utf-8');
      requestMock.mockResolvedValueOnce({
        status: 200,
        statusText: 'OK',
        data: bytes,
        headers: { 'content-type': 'application/pdf' },
        config: {},
      });

      const result = await connectorType.executor?.({
        actionId: 'some-id',
        services,
        config,
        secrets: { ...emptySecrets, user: 'abc', password: '123' },
        params: { method: 'GET', path: '/doc' },
        configurationUtilities,
        logger: mockedLogger,
        connectorUsageCollector,
      });

      expect((result?.data as { data: string }).data).toBe(bytes.toString('base64'));
    });

    test('should base64-encode application/octet-stream', async () => {
      const config: ConnectorTypeConfigType = { ...emptyConfig, url: 'https://abc.def' };
      const bytes = Buffer.from([0, 1, 2, 255]);
      requestMock.mockResolvedValueOnce({
        status: 200,
        statusText: 'OK',
        data: bytes,
        headers: { 'content-type': 'application/octet-stream' },
        config: {},
      });

      const result = await connectorType.executor?.({
        actionId: 'some-id',
        services,
        config,
        secrets: { ...emptySecrets, user: 'abc', password: '123' },
        params: { method: 'GET', path: '/bin' },
        configurationUtilities,
        logger: mockedLogger,
        connectorUsageCollector,
      });

      expect((result?.data as { data: string }).data).toBe('AAEC/w==');
    });

    test('should base64-encode when Content-Type is missing', async () => {
      const config: ConnectorTypeConfigType = { ...emptyConfig, url: 'https://abc.def' };
      const bytes = Buffer.from([0xde, 0xad]);
      requestMock.mockResolvedValueOnce({
        status: 200,
        statusText: 'OK',
        data: bytes,
        headers: {},
        config: {},
      });

      const result = await connectorType.executor?.({
        actionId: 'some-id',
        services,
        config,
        secrets: { ...emptySecrets, user: 'abc', password: '123' },
        params: { method: 'GET', path: '/x' },
        configurationUtilities,
        logger: mockedLogger,
        connectorUsageCollector,
      });

      expect((result?.data as { data: string }).data).toBe('3q0=');
    });

    test('should parse JSON when content-type includes charset', async () => {
      const config: ConnectorTypeConfigType = { ...emptyConfig, url: 'https://abc.def' };
      requestMock.mockResolvedValueOnce({
        status: 200,
        statusText: 'OK',
        data: Buffer.from('{"ok":true}', 'utf-8'),
        headers: { 'content-type': 'application/json; charset=utf-8' },
        config: {},
      });

      const result = await connectorType.executor?.({
        actionId: 'some-id',
        services,
        config,
        secrets: { ...emptySecrets, user: 'abc', password: '123' },
        params: { method: 'GET', path: '/j' },
        configurationUtilities,
        logger: mockedLogger,
        connectorUsageCollector,
      });

      expect((result?.data as { data: unknown }).data).toEqual({ ok: true });
    });
  });

  describe('error handling', () => {
    test.each([400, 404, 405, 406, 410, 411, 414, 428, 431])(
      'forwards user error source in result for %s error responses',
      async (status) => {
        const config: ConnectorTypeConfigType = {
          ...emptyConfig,
          url: 'https://abc.def',
        };

        requestMock.mockRejectedValueOnce(
          createTaskRunError(
            {
              tag: 'err',
              isAxiosError: true,
              response: {
                status,
                statusText: 'Not Found',
                data: {
                  message: 'The requested resource is not found.',
                },
              },
            } as unknown as Error,
            TaskErrorSource.USER
          )
        );
        const result = await connectorType.executor?.({
          actionId: 'some-id',
          services,
          config,
          secrets: { ...emptySecrets, user: 'abc', password: '123' },
          params: {
            method: 'POST',
            path: '/my-endpoint',
            body: 'some data',
          },
          configurationUtilities,
          logger: mockedLogger,
          connectorUsageCollector,
        });

        expect(result?.errorSource).toBe('user');
      }
    );

    it('should return undefined when responseData is null or undefined', () => {
      expect(getErrorResponseMessage(axiosErrorWithResponseData(null))).toBeUndefined();
      expect(getErrorResponseMessage(axiosErrorWithResponseData(undefined))).toBeUndefined();
    });

    it('should return string bodies as-is', () => {
      expect(getErrorResponseMessage(axiosErrorWithResponseData('plain text error'))).toBe(
        'plain text error'
      );
      expect(getErrorResponseMessage(axiosErrorWithResponseData(''))).toBeUndefined();
    });

    it('should return top-level string message when present on objects', () => {
      expect(getErrorResponseMessage(axiosErrorWithResponseData({ message: 'not found' }))).toBe(
        'not found'
      );
    });

    it('should prefer RFC 7807 detail when present on objects', () => {
      const data = { code: 123, detail: 'x' };
      expect(getErrorResponseMessage(axiosErrorWithResponseData(data))).toBe('x');
    });

    it('should stringify objects when message is present but not a string', () => {
      const data = { message: 500, hint: 'check id' };
      expect(getErrorResponseMessage(axiosErrorWithResponseData(data))).toBe(
        safeJsonStringify(data)
      );
    });

    it('should summarize arrays of errors when possible', () => {
      const data = [{ e: 'a' }, 'b'];
      expect(getErrorResponseMessage(axiosErrorWithResponseData(data))).toBe('b');
    });

    it('should extract nested error.message when no top-level string message exists', () => {
      const data = { error: { message: 'Invalid client or Invalid client credentials' } };
      expect(getErrorResponseMessage(axiosErrorWithResponseData(data))).toBe(
        'Invalid client or Invalid client credentials'
      );
    });

    it('should return string representation for number and boolean bodies', () => {
      expect(getErrorResponseMessage(axiosErrorWithResponseData(42))).toBe('42');
      expect(getErrorResponseMessage(axiosErrorWithResponseData(true))).toBe('true');
    });

    it('includes nested API error message in serviceMessage when body uses error.message shape', async () => {
      const config: ConnectorTypeConfigType = {
        ...emptyConfig,
        url: 'https://abc.def',
      };

      requestMock.mockRejectedValueOnce({
        tag: 'err',
        isAxiosError: true,
        message: 'Request failed with status code 400',
        response: {
          status: 400,
          statusText: 'Bad Request',
          headers: { 'content-type': 'application/json' },
          data: Buffer.from(
            JSON.stringify({
              error: {
                message: 'Invalid client or Invalid client credentials',
              },
            }),
            'utf-8'
          ),
        },
      } as unknown as Error);

      const result = await connectorType.executor?.({
        actionId: 'some-id',
        services,
        config,
        secrets: { ...emptySecrets, user: 'abc', password: '123' },
        params: {
          method: 'POST',
          path: '/my-endpoint',
          body: 'some data',
        },
        configurationUtilities,
        logger: mockedLogger,
        connectorUsageCollector,
      });

      expect(result?.status).toBe('error');
      expect(result?.serviceMessage).toBe(
        '[400] Bad Request: Invalid client or Invalid client credentials'
      );
    });

    it('extracts top-level message from a JSON error body returned as a Buffer', async () => {
      const config: ConnectorTypeConfigType = {
        ...emptyConfig,
        url: 'https://abc.def',
      };

      requestMock.mockRejectedValueOnce({
        tag: 'err',
        isAxiosError: true,
        message: 'Request failed with status code 401',
        response: {
          status: 401,
          statusText: 'Unauthorized',
          headers: { 'content-type': 'application/json' },
          data: Buffer.from(JSON.stringify({ message: 'API key expired' }), 'utf-8'),
        },
      } as unknown as Error);

      const result = await connectorType.executor?.({
        actionId: 'some-id',
        services,
        config,
        secrets: { ...emptySecrets, user: 'abc', password: '123' },
        params: { method: 'GET', path: '/secure' },
        configurationUtilities,
        logger: mockedLogger,
        connectorUsageCollector,
      });

      expect(result?.status).toBe('error');
      expect(result?.serviceMessage).toBe('[401] Unauthorized: API key expired');
    });

    it('extracts message from a non-buffer (already-parsed) JSON error body', async () => {
      const config: ConnectorTypeConfigType = {
        ...emptyConfig,
        url: 'https://abc.def',
      };

      requestMock.mockRejectedValueOnce({
        tag: 'err',
        isAxiosError: true,
        message: 'Request failed with status code 403',
        response: {
          status: 403,
          statusText: 'Forbidden',
          headers: { 'content-type': 'application/json' },
          data: { message: 'Insufficient permissions' },
        },
      } as unknown as Error);

      const result = await connectorType.executor?.({
        actionId: 'some-id',
        services,
        config,
        secrets: { ...emptySecrets, user: 'abc', password: '123' },
        params: { method: 'GET', path: '/admin' },
        configurationUtilities,
        logger: mockedLogger,
        connectorUsageCollector,
      });

      expect(result?.status).toBe('error');
      expect(result?.serviceMessage).toBe('[403] Forbidden: Insufficient permissions');
    });

    it('strips HTML from a text/html error body returned as a Buffer', async () => {
      const config: ConnectorTypeConfigType = {
        ...emptyConfig,
        url: 'https://abc.def',
      };

      requestMock.mockRejectedValueOnce({
        tag: 'err',
        isAxiosError: true,
        message: 'Request failed with status code 502',
        response: {
          status: 502,
          statusText: 'Bad Gateway',
          headers: { 'content-type': 'text/html; charset=utf-8' },
          data: Buffer.from('<html><body><h1>Bad Gateway</h1></body></html>', 'utf-8'),
        },
      } as unknown as Error);

      const result = await connectorType.executor?.({
        actionId: 'some-id',
        services,
        config,
        secrets: { ...emptySecrets, user: 'abc', password: '123' },
        params: { method: 'GET', path: '/x' },
        configurationUtilities,
        logger: mockedLogger,
        connectorUsageCollector,
      });

      expect(result?.status).toBe('error');
      expect(result?.serviceMessage).toBe('[502] Bad Gateway: Bad Gateway');
    });

    it('should log an error if refreshing access token fails', async () => {
      const errorMessage = 'Invalid client or Invalid client credentials';
      (getOAuthClientCredentialsAccessToken as jest.Mock).mockRejectedValueOnce(
        new Error(errorMessage)
      );
      createAxiosInstanceMock.mockReturnValue(axiosInstanceMock);

      const execOptions: HttpConnectorTypeExecutorOptions = {
        actionId: 'test-id',
        config: {
          ...emptyConfig,
          url: 'https://test.com',
          authType: AuthType.OAuth2ClientCredentials,
          accessTokenUrl: 'https://token.url',
          clientId: 'client',
          headers: { 'X-Custom': 'value' },
        },
        params: {
          method: 'POST',
          path: '/endpoint',
          body: '{}',
        },
        secrets: { ...emptySecrets, clientSecret: 'secret' },
        configurationUtilities,
        logger: mockedLogger,
        services,
        connectorUsageCollector,
      };

      await connectorType.executor?.(execOptions);

      expect(mockedLogger.error.mock.calls[0][0]).toMatchInlineSnapshot(
        `"ConnectorId \\"test-id\\": error \\"Unable to retrieve/refresh the access token: Invalid client or Invalid client credentials\\""`
      );
    });
  });

  describe('oauth2 client credentials', () => {
    it('returns error result if refresh token fails', async () => {
      (getOAuthClientCredentialsAccessToken as jest.Mock).mockResolvedValue(undefined);

      const execOptions: HttpConnectorTypeExecutorOptions = {
        actionId: 'test-id',
        config: {
          ...emptyConfig,
          url: 'https://test.com',
          authType: AuthType.OAuth2ClientCredentials,
          accessTokenUrl: 'https://token.url',
          clientId: 'client',
        },
        params: {
          method: 'POST',
          path: '/endpoint',
          body: '{}',
        },
        secrets: { ...emptySecrets, clientSecret: 'secret' },
        configurationUtilities,
        logger: mockedLogger,
        services,
        connectorUsageCollector,
      };

      const result = await connectorType.executor?.(execOptions);

      expect(result?.status).toBe('error');
      expect(result?.serviceMessage).toBe('Unable to retrieve new access token');
    });

    it('adds access token to headers', async () => {
      const accessToken = 'Bearer my-access-token';
      (getOAuthClientCredentialsAccessToken as jest.Mock).mockResolvedValueOnce(accessToken);
      createAxiosInstanceMock.mockReturnValue(axiosInstanceMock);

      const execOptions: HttpConnectorTypeExecutorOptions = {
        actionId: 'test-id',
        config: {
          ...emptyConfig,
          url: 'https://test.com',
          authType: AuthType.OAuth2ClientCredentials,
          accessTokenUrl: 'https://token.url',
          clientId: 'client',
        },
        params: {
          method: 'POST',
          path: '/endpoint',
          body: '{}',
        },
        secrets: { ...emptySecrets, clientSecret: 'secret' },
        configurationUtilities,
        logger: mockedLogger,
        services,
        connectorUsageCollector,
      };

      await connectorType.executor?.(execOptions);

      expect((utils.request as jest.Mock).mock.calls[0][0].headers.Authorization).toBe(accessToken);
    });

    it('merges custom headers with Authorization header', async () => {
      const accessToken = 'Bearer token123';
      (getOAuthClientCredentialsAccessToken as jest.Mock).mockResolvedValueOnce(accessToken);
      createAxiosInstanceMock.mockReturnValue(axiosInstanceMock);

      const execOptions: HttpConnectorTypeExecutorOptions = {
        actionId: 'test-id',
        config: {
          ...emptyConfig,
          url: 'https://test.com',
          authType: AuthType.OAuth2ClientCredentials,
          accessTokenUrl: 'https://token.url',
          clientId: 'client',
          headers: { 'X-Custom': 'value' },
        },
        params: {
          method: 'POST',
          path: '/endpoint',
          body: '{}',
        },
        secrets: { ...emptySecrets, clientSecret: 'secret' },
        configurationUtilities,
        logger: mockedLogger,
        services,
        connectorUsageCollector,
      };

      await connectorType.executor?.(execOptions);

      const headers = (utils.request as jest.Mock).mock.calls[0][0].headers;
      expect(headers.Authorization).toBe(accessToken);
      expect(headers['X-Custom']).toBe('value');
    });
  });

  describe('oauth2 password grant', () => {
    it('returns error result if access token retrieval fails', async () => {
      (getOAuthPasswordAccessToken as jest.Mock).mockResolvedValue(undefined);

      const execOptions: HttpConnectorTypeExecutorOptions = {
        actionId: 'test-id',
        config: {
          ...emptyConfig,
          url: 'https://test.com',
          authType: AuthType.OAuth2Password,
          accessTokenUrl: 'https://token.url',
        },
        params: {
          method: 'POST',
          path: '/endpoint',
          body: '{}',
        },
        secrets: { ...emptySecrets, user: 'test-user', password: 'test-password' },
        configurationUtilities,
        logger: mockedLogger,
        services,
        connectorUsageCollector,
      };

      const result = await connectorType.executor?.(execOptions);

      expect(result?.status).toBe('error');
      expect(result?.serviceMessage).toBe('Unable to retrieve new access token');
    });

    it('adds access token to headers', async () => {
      const accessToken = 'Bearer my-access-token';
      (getOAuthPasswordAccessToken as jest.Mock).mockResolvedValueOnce(accessToken);
      createAxiosInstanceMock.mockReturnValue(axiosInstanceMock);

      const execOptions: HttpConnectorTypeExecutorOptions = {
        actionId: 'test-id',
        config: {
          ...emptyConfig,
          url: 'https://test.com',
          authType: AuthType.OAuth2Password,
          accessTokenUrl: 'https://token.url',
        },
        params: {
          method: 'POST',
          path: '/endpoint',
          body: '{}',
        },
        secrets: { ...emptySecrets, user: 'test-user', password: 'test-password' },
        configurationUtilities,
        logger: mockedLogger,
        services,
        connectorUsageCollector,
      };

      await connectorType.executor?.(execOptions);

      expect(getOAuthPasswordAccessToken).toHaveBeenCalledWith(
        expect.objectContaining({ username: 'test-user', password: 'test-password' })
      );
      expect((utils.request as jest.Mock).mock.calls[0][0].headers.Authorization).toBe(accessToken);
    });
  });
});
