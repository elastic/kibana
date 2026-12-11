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
import {
  AUTH_SESSION_TOKEN_TYPE,
  SESSION_TOKEN_TYPE,
} from './single_file_connectors/create_session_cache';

const LOGIN_PATH = '/api/fmc_platform/v1/auth/generatetoken';
const TOKEN_HEADER = 'X-auth-access-token';
const SECRETS = {
  authType: 'basic_login_header_token',
  username: 'api-user',
  password: 'secret',
  loginPath: LOGIN_PATH,
  tokenHeader: TOKEN_HEADER,
};

/** The connector token store, in memory: tracks tokens keyed by tokenType. */
const createTokenStore = () => {
  const storedByType = new Map<string, ConnectorToken>();
  const client = {
    get: jest.fn(async ({ tokenType = 'access_token' }: { tokenType?: string }) => ({
      hasErrors: false,
      connectorToken: storedByType.get(tokenType) ?? null,
    })),
    create: jest.fn(
      async ({
        connectorId,
        token,
        expiresAtMillis,
        tokenType = 'access_token',
      }: {
        connectorId: string;
        token: string;
        expiresAtMillis?: string;
        tokenType?: string;
      }) => {
        const record: ConnectorToken = {
          id: `shared:${tokenType}-1`,
          connectorId,
          tokenType,
          token,
          createdAt: new Date().toISOString(),
          expiresAt: expiresAtMillis,
        };
        storedByType.set(tokenType, record);
        return record;
      }
    ),
    update: jest.fn(
      async ({
        id,
        token,
        expiresAtMillis,
        tokenType = 'access_token',
      }: {
        id: string;
        token: string;
        expiresAtMillis?: string;
        tokenType?: string;
      }) => {
        const existing = storedByType.get(tokenType);
        const record: ConnectorToken = {
          id,
          connectorId: existing?.connectorId ?? 'fmc-1',
          tokenType,
          token,
          createdAt: existing?.createdAt ?? new Date().toISOString(),
          expiresAt: expiresAtMillis,
        };
        storedByType.set(tokenType, record);
        return record;
      }
    ),
    deleteConnectorTokens: jest.fn(async ({ tokenType }: { tokenType?: string }) => {
      if (tokenType) {
        storedByType.delete(tokenType);
      } else {
        storedByType.clear();
      }
    }),
  };
  return client as unknown as jest.Mocked<ConnectorTokenClientContract>;
};

describe('getAxiosInstanceWithAuth with basic_login_header_token', () => {
  let server: http.Server;
  let baseUrl: string;
  // Like Cisco FMC: a sign-in of the same user ends the earlier session.
  let currentToken: string | undefined;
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
    path = '/api/fmc_config/v1/domain/d/policy/accesspolicies'
  ) => {
    const instance = await getAxiosInstance({
      connectorId: 'fmc-1',
      secrets: SECRETS,
      connectorTokenClient,
    });
    return instance.get(`${baseUrl}${path}`).then(
      ({ status }) => status,
      (error) => error.response?.status ?? error.message
    );
  };

  /** A sign-in from elsewhere with the same user, such as the FMC web interface. */
  const signInElsewhere = () => {
    currentToken = `token-elsewhere-${++logins}`;
  };

  beforeAll(async () => {
    // The Node HTTP adapter, as in Kibana (the jsdom test environment would pick XHR).
    axios.defaults.adapter = 'http';
    server = http.createServer((req, res) => {
      if (req.url === LOGIN_PATH && req.method === 'POST') {
        currentToken = `token-${++logins}`;
        res.writeHead(204, { [TOKEN_HEADER]: currentToken });
      } else if (req.url?.startsWith('/missing')) {
        res.writeHead(404);
      } else {
        res.writeHead(req.headers[TOKEN_HEADER.toLowerCase()] === currentToken ? 200 : 401);
      }
      res.end();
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
    currentToken = undefined;
    logins = 0;
  });

  it('shares one sign-in across parallel executions of the connector', async () => {
    const store = createTokenStore();

    expect(await execute(store)).toBe(200);
    const statuses = await Promise.all(Array.from({ length: 6 }, () => execute(store)));

    expect(statuses).toEqual(Array(6).fill(200));
    expect(logins).toBe(1);
  });

  it('throws the 401 of a session ended elsewhere, and the next execution signs in again', async () => {
    const store = createTokenStore();
    expect(await execute(store)).toBe(200);

    signInElsewhere();

    expect(await execute(store)).toBe(401);
    expect(store.deleteConnectorTokens).toHaveBeenCalledWith({
      connectorId: 'fmc-1',
      tokenType: AUTH_SESSION_TOKEN_TYPE,
    });
    expect(await execute(store)).toBe(200);
    expect(await execute(store)).toBe(200);
    expect(logins).toBe(3);
  });

  it('keeps the shared session after a 404', async () => {
    const store = createTokenStore();
    expect(await execute(store)).toBe(200);

    expect(await execute(store, '/missing/object')).toBe(404);
    expect(await execute(store)).toBe(200);

    expect(store.deleteConnectorTokens).not.toHaveBeenCalledWith({
      connectorId: 'fmc-1',
      tokenType: AUTH_SESSION_TOKEN_TYPE,
    });
    expect(logins).toBe(1);
  });

  it('keeps auth session tokens isolated from ActionContext sessionCache entries', async () => {
    const store = createTokenStore();
    await store.create({
      connectorId: 'fmc-1',
      token: 'action-session-token',
      expiresAtMillis: new Date(Date.now() + 60_000).toISOString(),
      tokenType: SESSION_TOKEN_TYPE,
    });

    expect(await execute(store)).toBe(200);
    signInElsewhere();
    expect(await execute(store)).toBe(401);

    const actionEntry = await store.get({
      connectorId: 'fmc-1',
      tokenType: SESSION_TOKEN_TYPE,
    });
    expect(actionEntry.connectorToken?.token).toBe('action-session-token');
  });
});
