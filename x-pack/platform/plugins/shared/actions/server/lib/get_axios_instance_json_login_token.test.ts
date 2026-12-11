/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import http from 'http';
import type { AddressInfo } from 'net';
import axios from 'axios';
import { loggerMock } from '@kbn/logging-mocks';
import { actionsConfigMock } from '../actions_config.mock';
import { AuthTypeRegistry, registerAuthTypes } from '../auth_types';
import type { ConnectorToken, ConnectorTokenClientContract } from '../types';
import { getAxiosInstanceWithAuth } from './get_axios_instance';

const LOGIN_PATH = '/mgmt/shared/authn/login';
const TOKEN_HEADER = 'X-F5-Auth-Token';
/** Like BIG-IP 13.1 and later: at most 100 active tokens per user. */
const MAX_TOKENS = 100;
const SECRETS = {
  authType: 'json_login_token',
  username: 'api-user',
  password: 'secret',
  loginPath: LOGIN_PATH,
  tokenHeader: TOKEN_HEADER,
  loginProviderName: 'tmos',
};

/** The connector token store, in memory: one shared token per connector. */
const createTokenStore = () => {
  let stored: ConnectorToken | null = null;
  const client = {
    get: jest.fn(async () => ({ hasErrors: false, connectorToken: stored })),
    updateOrReplace: jest.fn(
      async ({
        connectorId,
        newToken,
        tokenRequestDate,
        expiresInSec,
      }: {
        connectorId: string;
        newToken: string;
        tokenRequestDate: number;
        expiresInSec?: number;
      }) => {
        stored = {
          id: 'token-1',
          connectorId,
          tokenType: 'access_token',
          token: newToken,
          createdAt: new Date(tokenRequestDate).toISOString(),
          expiresAt: new Date(tokenRequestDate + (expiresInSec ?? 0) * 1000).toISOString(),
        };
      }
    ),
    deleteConnectorTokens: jest.fn(async () => {
      stored = null;
      return [];
    }),
  };
  return client as unknown as jest.Mocked<ConnectorTokenClientContract>;
};

describe('getAxiosInstanceWithAuth with json_login_token', () => {
  let server: http.Server;
  let baseUrl: string;
  // Like F5 BIG-IP: every sign-in adds a token, up to MAX_TOKENS; a token can be deleted.
  let activeTokens: Set<string>;
  let logins: number;
  const logger = loggerMock.create();
  const authTypeRegistry = new AuthTypeRegistry();
  registerAuthTypes(authTypeRegistry);
  const getAxiosInstance = getAxiosInstanceWithAuth({
    authTypeRegistry,
    configurationUtilities: actionsConfigMock.create(),
    logger,
  });
  const defaultAdapter = axios.defaults.adapter;

  /** One execution of the connector: the framework creates a new axios instance for each. */
  const execute = async (
    connectorTokenClient: ConnectorTokenClientContract,
    path = '/mgmt/tm/cm/device'
  ) => {
    const instance = await getAxiosInstance({
      connectorId: 'bigip-1',
      secrets: SECRETS,
      connectorTokenClient,
    });
    return instance.get(`${baseUrl}${path}`).then(
      ({ status }) => status,
      (error) => error.response?.status ?? error.message
    );
  };

  beforeAll(async () => {
    // The Node HTTP adapter, as in Kibana (the jsdom test environment would pick XHR).
    axios.defaults.adapter = 'http';
    server = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/json');
        if (req.url === LOGIN_PATH && req.method === 'POST') {
          if (activeTokens.size >= MAX_TOKENS) {
            res.writeHead(400);
            res.end(JSON.stringify({ code: 400, message: 'maximum active login tokens' }));
            return;
          }
          const token = `TOKEN${++logins}`;
          activeTokens.add(token);
          res.writeHead(200);
          res.end(JSON.stringify({ token: { token, timeout: 1200 } }));
        } else if (req.url?.startsWith('/missing')) {
          res.writeHead(404);
          res.end('{}');
        } else {
          const token = req.headers[TOKEN_HEADER.toLowerCase()] as string;
          res.writeHead(activeTokens.has(token) ? 200 : 401);
          res.end('{}');
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    axios.defaults.adapter = defaultAdapter;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    activeTokens = new Set();
    logins = 0;
  });

  it('shares one sign-in across executions, so many runs stay under the token limit', async () => {
    const store = createTokenStore();

    expect(await execute(store)).toBe(200);
    const statuses: unknown[] = [];
    for (let batch = 0; batch < 15; batch++) {
      statuses.push(...(await Promise.all(Array.from({ length: 10 }, () => execute(store)))));
    }

    expect(statuses).toEqual(Array(150).fill(200));
    expect(logins).toBe(1);
  });

  it('throws the 401 of a token ended elsewhere, and the next execution signs in again', async () => {
    const store = createTokenStore();
    expect(await execute(store)).toBe(200);

    activeTokens.clear();

    expect(await execute(store)).toBe(401);
    expect(store.deleteConnectorTokens).toHaveBeenCalledWith({ connectorId: 'bigip-1' });
    expect(await execute(store)).toBe(200);
    expect(await execute(store)).toBe(200);
    expect(logins).toBe(2);
  });

  it('keeps the shared token after a 404', async () => {
    const store = createTokenStore();
    expect(await execute(store)).toBe(200);

    expect(await execute(store, '/missing/object')).toBe(404);
    expect(await execute(store)).toBe(200);

    expect(store.deleteConnectorTokens).not.toHaveBeenCalled();
    expect(logins).toBe(1);
  });
});
