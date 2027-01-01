/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, SessionCache } from '../../connector_spec';
import { ACCESS_TOKEN_TTL_SEC, cyberhavenRequest, exchangeApiKey } from './client';

const API_URL = 'https://acme.cyberhaven.io/public';
const TOKEN_URL = `${API_URL}/v2/auth/token/access`;
const USERS = { type: 'users', size: 1, resources: [{ id: 'u1', email: 'ana@example.com' }] };

const mockRequest = jest.fn();

/** The framework's per-connector session cache, in memory: one token with an expiry. */
const newSessionCache = (): jest.Mocked<SessionCache> => {
  let stored: { token: string; expiresAt: number } | undefined;
  return {
    get: jest.fn(async () => (stored && stored.expiresAt > Date.now() ? stored.token : null)),
    set: jest.fn(async (token, { expiresInSec }) => {
      stored = { token, expiresAt: Date.now() + expiresInSec * 1000 };
    }),
    delete: jest.fn(async (expectedToken) => {
      if (expectedToken === undefined || stored?.token === expectedToken) stored = undefined;
    }),
  };
};

/** The context of one execution. Executions of the same connector share its session cache. */
const newCtx = (sessionCache?: SessionCache, apiUrl = API_URL): ActionContext =>
  ({
    client: { request: mockRequest },
    config: { apiUrl },
    secrets: { authType: 'bearer', token: 'ch_key' },
    log: { debug: jest.fn() },
    sessionCache,
  }) as unknown as ActionContext;

const httpError = (status: number, data: unknown = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data },
  });

const getUser = (ctx: ActionContext) =>
  cyberhavenRequest(ctx, 'getUser', { method: 'GET', path: '/v2/management/users/u1' });

const tokenCalls = () => mockRequest.mock.calls.filter(([config]) => config.url === TOKEN_URL);
const lastAuthorization = () => mockRequest.mock.calls.at(-1)?.[0].headers.Authorization;

/** Answers the exchange with access-1, access-2, ... and every other request with USERS. */
const answerAll = () => {
  let issued = 0;
  mockRequest.mockImplementation(async ({ url }: { url: string }) =>
    url === TOKEN_URL ? { data: { access_token: `access-${++issued}` } } : { data: USERS }
  );
};

beforeEach(() => {
  jest.useFakeTimers();
  mockRequest.mockReset();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('Cyberhaven client', () => {
  it('exchanges the API key without an Authorization header, then sends the access token', async () => {
    answerAll();
    const ctx = newCtx(newSessionCache(), `${API_URL}/`);

    await expect(getUser(ctx)).resolves.toEqual(USERS);

    expect(mockRequest.mock.calls).toEqual([
      [
        {
          method: 'POST',
          url: TOKEN_URL,
          data: { refresh_token: 'ch_key' },
          headers: {
            Authorization: false,
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
        },
      ],
      [
        {
          method: 'GET',
          url: `${API_URL}/v2/management/users/u1`,
          data: undefined,
          params: undefined,
          headers: { Authorization: 'Bearer access-1' },
        },
      ],
    ]);
  });

  it('stores the access token in the session cache for 14 minutes', async () => {
    answerAll();
    const sessionCache = newSessionCache();

    await getUser(newCtx(sessionCache));

    expect(ACCESS_TOKEN_TTL_SEC).toBe(840);
    expect(sessionCache.set.mock.calls).toEqual([['access-1', { expiresInSec: 840 }]]);
  });

  it('shares the stored token between executions, then exchanges again once it expires', async () => {
    answerAll();
    const sessionCache = newSessionCache();

    await getUser(newCtx(sessionCache));
    jest.advanceTimersByTime(ACCESS_TOKEN_TTL_SEC * 1000 - 1);
    await getUser(newCtx(sessionCache));
    expect(tokenCalls()).toHaveLength(1);
    expect(lastAuthorization()).toBe('Bearer access-1');

    jest.advanceTimersByTime(1);
    await getUser(newCtx(sessionCache));
    expect(tokenCalls()).toHaveLength(2);
    expect(lastAuthorization()).toBe('Bearer access-2');
  });

  it('keeps one access token per connector', async () => {
    answerAll();
    await getUser(newCtx(newSessionCache()));
    await getUser(newCtx(newSessionCache()));

    expect(tokenCalls()).toHaveLength(2);
  });

  it('exchanges on every request when the connector has no session cache', async () => {
    answerAll();
    const ctx = newCtx();

    await getUser(ctx);
    await getUser(ctx);

    expect(tokenCalls()).toHaveLength(2);
    expect(lastAuthorization()).toBe('Bearer access-2');
  });

  it.each([401, 403])(
    'drops the stored token on %i without retrying, so the next action exchanges again',
    async (status) => {
      answerAll();
      const sessionCache = newSessionCache();
      await getUser(newCtx(sessionCache));
      mockRequest.mockRejectedValueOnce(
        httpError(status, { errors: [{ code: 16, message: 'no' }] })
      );

      await expect(getUser(newCtx(sessionCache))).rejects.toThrow(`[${status}] getUser: no`);
      expect(mockRequest).toHaveBeenCalledTimes(3);
      expect(sessionCache.delete.mock.calls).toEqual([['access-1']]);

      answerAll();
      await getUser(newCtx(sessionCache));
      expect(tokenCalls()).toHaveLength(2);
    }
  );

  it('keeps a token that another execution stored after the rejected one', async () => {
    answerAll();
    const sessionCache = newSessionCache();
    await getUser(newCtx(sessionCache));
    // This execution's request fails with the old token after another execution stored a new one.
    mockRequest.mockImplementationOnce(async () => {
      await sessionCache.set('access-new', { expiresInSec: ACCESS_TOKEN_TTL_SEC });
      throw httpError(401, { errors: [{ code: 401, message: 'Invalid bearer token' }] });
    });

    await expect(getUser(newCtx(sessionCache))).rejects.toThrow(
      '[401] getUser: Invalid bearer token'
    );

    await expect(sessionCache.get()).resolves.toBe('access-new');
    await getUser(newCtx(sessionCache));
    expect(tokenCalls()).toHaveLength(1);
    expect(lastAuthorization()).toBe('Bearer access-new');
  });

  it('fails with the 401 when the connector has no session cache', async () => {
    answerAll();
    mockRequest.mockImplementationOnce(async () => ({ data: { access_token: 'access-1' } }));
    mockRequest.mockRejectedValueOnce(
      httpError(401, { errors: [{ code: 401, message: 'Invalid bearer token' }] })
    );

    await expect(getUser(newCtx())).rejects.toThrow('[401] getUser: Invalid bearer token');
  });

  it('keeps the stored token on a 429 and on a 500, with the status and action in the message', async () => {
    answerAll();
    const sessionCache = newSessionCache();
    await getUser(newCtx(sessionCache));

    mockRequest.mockRejectedValueOnce(
      httpError(429, { errors: [{ code: 429, message: 'Rate limit exceeded' }] })
    );
    await expect(getUser(newCtx(sessionCache))).rejects.toThrow(
      '[429] getUser: Rate limit exceeded'
    );

    const error = httpError(500, { errors: [{ code: 13, message: 'internal error' }] });
    mockRequest.mockRejectedValueOnce(error);
    await expect(getUser(newCtx(sessionCache))).rejects.toBe(error);
    expect(error.message).toBe('[500] getUser: internal error');
    expect(error.response.status).toBe(500);

    expect(sessionCache.delete).not.toHaveBeenCalled();
    await getUser(newCtx(sessionCache));
    expect(tokenCalls()).toHaveLength(1);
  });

  it('keeps the platform message when Cyberhaven sends no error text', async () => {
    mockRequest.mockRejectedValueOnce(httpError(502, '<html>Bad gateway</html>'));

    await expect(getUser(newCtx(newSessionCache()))).rejects.toThrow(
      '[502] getUser: Request failed with status code 502'
    );
  });

  it('fails with the exchange status and stores nothing when Cyberhaven refuses the API key', async () => {
    const sessionCache = newSessionCache();
    mockRequest.mockRejectedValueOnce(
      httpError(403, { errors: [{ code: 403, message: 'Permission denied' }] })
    );

    await expect(getUser(newCtx(sessionCache))).rejects.toThrow('[403] getUser: Permission denied');
    expect(mockRequest).toHaveBeenCalledTimes(1);
    expect(sessionCache.set).not.toHaveBeenCalled();
  });

  it('fails and stores nothing when the exchange answers without an access token', async () => {
    const sessionCache = newSessionCache();
    mockRequest.mockResolvedValueOnce({ data: { errors: [{ code: 3, message: 'bad token' }] } });

    await expect(getUser(newCtx(sessionCache))).rejects.toThrow(
      'getUser: Cyberhaven returned no access token: bad token'
    );
    expect(sessionCache.set).not.toHaveBeenCalled();
  });

  it('rethrows a request that got no response unchanged', async () => {
    const error = Object.assign(new Error('connect ECONNREFUSED'), { isAxiosError: true });
    mockRequest.mockRejectedValueOnce(error);

    await expect(getUser(newCtx(newSessionCache()))).rejects.toThrow(/^connect ECONNREFUSED$/);
  });

  it('always exchanges for the connection test, and stores the new token', async () => {
    answerAll();
    const sessionCache = newSessionCache();
    await getUser(newCtx(sessionCache));

    await expect(exchangeApiKey(newCtx(sessionCache), 'test')).resolves.toBe('access-2');
    await getUser(newCtx(sessionCache));
    expect(tokenCalls()).toHaveLength(2);
    expect(lastAuthorization()).toBe('Bearer access-2');
  });

  it('exchanges for the connection test of a connector that is not saved yet', async () => {
    answerAll();

    await expect(exchangeApiKey(newCtx(), 'test')).resolves.toBe('access-1');
  });
});
