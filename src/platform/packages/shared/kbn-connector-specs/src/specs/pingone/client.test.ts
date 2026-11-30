/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosInstance } from 'axios';
import type { ActionContext, AuthContext } from '../../connector_spec';
import { OAuth } from '../../auth_types/oauth';
import {
  apiUrlProblem,
  checkNextLink,
  describeError,
  effectiveTimeout,
  getApiOrigin,
  getEnvironmentId,
  nextLinkOf,
  pingRequest,
  scimString,
  tokenUrlProblem,
} from './client';
import { NEXT_LINK_MAX, REQUEST_TIMEOUT_MS } from './constants';
import { PingOne } from './pingone';
import {
  API,
  ctx,
  ctxWithConfig,
  ctxWithConfiguredTimeout,
  ENV_ID,
  httpError,
  ok,
  ORIGIN,
  request,
  resetMocksAroundEachTest,
  sent,
  USER_API,
  USER_ID,
  vendorError,
} from './test_helpers';

resetMocksAroundEachTest();

describe('apiUrlProblem', () => {
  it.each([
    'https://api.pingone.com',
    'https://api.pingone.eu/',
    'https://api.pingone.com.au',
    'http://localhost:8080',
    'http://127.0.0.1:9000',
    'http://[::1]:9000',
  ])('accepts %s', (url) => {
    expect(apiUrlProblem(url)).toBeUndefined();
  });

  it.each([
    ['http://api.pingone.com', 'must use https'],
    ['ftp://api.pingone.com', 'must use https'],
    ['not a url', 'not a valid URL'],
    ['https://user:pass@api.pingone.com', 'user name or password'],
    ['https://api.pingone.com/v1', 'must not have a path'],
    ['https://api.pingone.com/v1/environments', 'must not have a path'],
    ['https://api.pingone.com?x=1', 'query string or fragment'],
    ['https://api.pingone.com/?', 'query string or fragment'],
    ['https://api.pingone.com#frag', 'query string or fragment'],
    ['http://localhost.evil.example', 'must use https'],
  ])('refuses %s', (url, message) => {
    expect(apiUrlProblem(url)).toContain(message);
  });
});

describe('tokenUrlProblem', () => {
  it.each([
    `https://auth.pingone.com/${ENV_ID}/as/token`,
    `https://auth.pingone.asia/${ENV_ID}/as/token/`,
    'https://login.example.com/as/token',
    `http://localhost:9000/${ENV_ID}/as/token`,
  ])('accepts %s', (url) => {
    expect(tokenUrlProblem(url)).toBeUndefined();
  });

  it.each([
    [`http://auth.pingone.com/${ENV_ID}/as/token`, 'must use https'],
    [`https://auth.pingone.com/${ENV_ID}/as/authorize`, 'must end in /as/token'],
    [`https://auth.pingone.com/${ENV_ID}/as/token?x=1`, 'query string or fragment'],
    [`https://u:p@auth.pingone.com/${ENV_ID}/as/token`, 'user name, password'],
    ['nonsense', 'not a valid URL'],
  ])('refuses %s', (url, message) => {
    expect(tokenUrlProblem(url)).toContain(message);
  });
});

describe('config readers', () => {
  it('uses the North America API when no URL is configured', () => {
    expect(getApiOrigin(ctxWithConfig({ apiUrl: undefined }))).toBe('https://api.pingone.com');
  });

  it('trims the configured API URL and keeps only its origin', () => {
    expect(getApiOrigin(ctxWithConfig({ apiUrl: '  https://api.pingone.ca/  ' }))).toBe(
      'https://api.pingone.ca'
    );
  });

  it('throws on an unusable API URL instead of sending a request', () => {
    expect(() => getApiOrigin(ctxWithConfig({ apiUrl: 'http://api.pingone.com' }))).toThrow(
      'must use https'
    );
  });

  it.each([undefined, '', 'not-a-uuid', `${ENV_ID}/..`])(
    'refuses the environment ID %p',
    (environmentId) => {
      expect(() => getEnvironmentId(ctxWithConfig({ environmentId }))).toThrow('must be a UUID');
    }
  );
});

describe('effectiveTimeout', () => {
  it('keeps the wanted timeout when the configured one is higher', () => {
    expect(effectiveTimeout(60_000, 120_000)).toBe(60_000);
  });

  it('uses the configured timeout when it is lower', () => {
    expect(effectiveTimeout(60_000, 5_000)).toBe(5_000);
  });

  it('ignores a missing or zero configured timeout', () => {
    expect(effectiveTimeout(60_000, undefined)).toBe(60_000);
    expect(effectiveTimeout(60_000, 0)).toBe(60_000);
  });
});

describe('pingRequest', () => {
  const get = (context: ActionContext = ctx, extra = {}) =>
    pingRequest(context, {
      action: 'getUser',
      method: 'GET',
      path: `/environments/${ENV_ID}/users/${USER_ID}`,
      mutating: false,
      notFound: `user ${USER_ID}`,
      ...extra,
    });

  it('refuses redirects and sends the request once to the configured region', async () => {
    request.mockResolvedValueOnce(ok({ id: USER_ID }));
    await get();
    expect(request).toHaveBeenCalledTimes(1);
    expect(sent()).toMatchObject({
      method: 'GET',
      url: USER_API,
      maxRedirects: 0,
      timeout: REQUEST_TIMEOUT_MS,
    });
  });

  it('caps the request timeout with a lower configured Actions timeout', async () => {
    request.mockResolvedValueOnce(ok({}));
    await get(ctxWithConfiguredTimeout(7_000));
    expect(sent().timeout).toBe(7_000);
  });

  it('keeps its own timeout under a higher configured Actions timeout', async () => {
    request.mockResolvedValueOnce(ok({}));
    await get(ctxWithConfiguredTimeout(300_000));
    expect(sent().timeout).toBe(REQUEST_TIMEOUT_MS);
  });

  it('throws a 429 once, keeping the status and Retry-After on error.response', async () => {
    request.mockRejectedValueOnce(
      httpError(429, vendorError('REQUEST_LIMITED', 'Too many requests'), { 'retry-after': '3' })
    );
    const error = await get().catch((e) => e);
    expect(request).toHaveBeenCalledTimes(1);
    expect(error.message).toBe(
      'PingOne rate limit reached for getUser (429): REQUEST_LIMITED Too many requests. Retry after 3 seconds.'
    );
    expect(error.response).toEqual({ status: 429, headers: { 'retry-after': '3' } });
    expect(error.statusCode).toBe(429);
  });

  it('does not retry a 503 and does not copy the request config (the token) onto the error', async () => {
    const failure = httpError(503, 'unavailable');
    Object.assign(failure, { config: { headers: { Authorization: 'Bearer secret-token' } } });
    request.mockRejectedValueOnce(failure);
    const error = await get().catch((e) => e);
    expect(request).toHaveBeenCalledTimes(1);
    expect(error.message).toBe('PingOne getUser failed (503): unavailable');
    expect(JSON.stringify(error)).not.toContain('secret-token');
    expect(error.config).toBeUndefined();
  });

  it('adds the may-already-be-applied note to a 5xx of a state-changing request', async () => {
    request.mockRejectedValueOnce(httpError(500, vendorError('UNEXPECTED_ERROR', 'boom')));
    await expect(get(ctx, { mutating: true, method: 'PUT' })).rejects.toThrow(
      'The change may already have been applied; check before repeating it.'
    );
  });

  it('reports a timeout without an HTTP status', async () => {
    request.mockRejectedValueOnce(
      Object.assign(new Error('timeout of 60000ms exceeded'), {
        isAxiosError: true,
        code: 'ECONNABORTED',
      })
    );
    await expect(get()).rejects.toThrow('PingOne getUser request failed: timed out after 60 s.');
  });

  it.each([
    [
      400,
      vendorError('INVALID_DATA', 'The request could not be completed.', 'ACCOUNT_NOT_USABLE'),
      'PingOne rejected the request (400): INVALID_DATA The request could not be completed. (ACCOUNT_NOT_USABLE ACCOUNT_NOT_USABLE detail). ACCOUNT_NOT_USABLE means the user is disabled',
    ],
    [
      401,
      vendorError('INVALID_TOKEN', 'The access token was invalid.'),
      'PingOne rejected the access token (401): INVALID_TOKEN The access token was invalid. Check the client ID and secret',
    ],
    [
      403,
      vendorError('ACCESS_FAILED', 'You do not have access to this resource.'),
      "PingOne getUser is not allowed (403): ACCESS_FAILED You do not have access to this resource. The worker application's role needs dir:read:user (and dir:read:userPassword for the password state) on this user's population.",
    ],
    [
      404,
      vendorError('NOT_FOUND', 'Unable to find user.'),
      `PingOne could not find user ${USER_ID} in environment ${ENV_ID} (404): NOT_FOUND Unable to find user.`,
    ],
    [
      429,
      vendorError('REQUEST_LIMITED', 'Too many requests'),
      'PingOne rate limit reached for getUser (429): REQUEST_LIMITED Too many requests. Try again later.',
    ],
  ])('maps HTTP %s to its own message', async (status, data, message) => {
    request.mockRejectedValueOnce(httpError(status, data));
    const error = await get().catch((e) => e);
    expect(error.message).toContain(message);
    expect(error.response.status).toBe(status);
  });

  it('gives a 401 ACCESS_FAILED on a membership change the permission message, not the token message', async () => {
    request.mockRejectedValueOnce(httpError(401, vendorError('ACCESS_FAILED', 'Not allowed.')));
    const error = await pingRequest(ctx, {
      action: 'addUserToGroup',
      method: 'POST',
      path: '/x',
      mutating: true,
    }).catch((e) => e);
    expect(error.message).toContain('refused addUserToGroup (401 ACCESS_FAILED)');
    expect(error.message).not.toContain('client ID and secret');
  });

  it('keeps the token message for a 401 ACCESS_FAILED outside membership changes', async () => {
    request.mockRejectedValueOnce(httpError(401, vendorError('ACCESS_FAILED', 'Not allowed.')));
    await expect(get()).rejects.toThrow('rejected the access token (401)');
  });

  it.each([
    [
      409,
      vendorError('UNIQUENESS_VIOLATION', 'The resource already exists.'),
      'UNIQUENESS_VIOLATION The resource already exists.',
    ],
    [
      500,
      vendorError('UNEXPECTED_ERROR', 'An unexpected error occurred.'),
      'UNEXPECTED_ERROR An unexpected error occurred.',
    ],
    [502, 'Bad Gateway', 'Bad Gateway'],
    [504, 'Gateway Timeout', 'Gateway Timeout'],
  ])(
    'throws HTTP %s once without a retry, keeping the status and response headers',
    async (status, data, detail) => {
      request.mockRejectedValueOnce(httpError(status, data, { 'x-request-id': 'req-1' }));
      const error = await get().catch((e) => e);
      expect(request).toHaveBeenCalledTimes(1);
      expect(error.message).toBe(`PingOne getUser failed (${status}): ${detail}`);
      expect(error.response).toEqual({ status, headers: { 'x-request-id': 'req-1' } });
      expect(error.statusCode).toBe(status);
    }
  );

  it('throws a 401 for an expired or revoked token once, with no second request', async () => {
    request.mockRejectedValueOnce(
      httpError(401, vendorError('INVALID_TOKEN', 'The access token has expired.'))
    );
    const error = await get().catch((e) => e);
    expect(request).toHaveBeenCalledTimes(1);
    expect(error.message).toContain('PingOne rejected the access token (401)');
    expect(error.response.status).toBe(401);
  });
});

describe('access token', () => {
  const [authType] = PingOne.auth?.types ?? [];
  const secrets = {
    tokenUrl: `https://auth.pingone.eu/${ENV_ID}/as/token`,
    clientId: 'unit-test-client',
    clientSecret: 'unit-test-secret',
    tokenEndpointAuthMethod: 'client_secret_basic' as const,
  };
  const axiosInstance = (): AxiosInstance =>
    ({ defaults: { headers: { common: {} } } } as unknown as AxiosInstance);

  it('uses the client credentials grant with HTTP Basic at the token URL', () => {
    expect(authType).toMatchObject({
      type: 'oauth_client_credentials',
      defaults: { tokenEndpointAuthMethod: 'client_secret_basic' },
    });
  });

  it('asks the framework token cache for the token on every run, so a new token follows an expired one', async () => {
    const getToken = jest
      .fn()
      .mockResolvedValueOnce('Bearer cached-token')
      .mockResolvedValueOnce('Bearer new-token');
    const authContext = { getToken } as unknown as AuthContext;
    const first = await OAuth.configure(authContext, axiosInstance(), secrets);
    const second = await OAuth.configure(authContext, axiosInstance(), secrets);
    expect(first.defaults.headers.common.Authorization).toBe('Bearer cached-token');
    expect(second.defaults.headers.common.Authorization).toBe('Bearer new-token');
    expect(getToken).toHaveBeenCalledTimes(2);
    expect(getToken).toHaveBeenLastCalledWith(
      expect.objectContaining({
        tokenUrl: secrets.tokenUrl,
        tokenEndpointAuthMethod: 'client_secret_basic',
      })
    );
  });
});

describe('describeError', () => {
  it.each([
    [undefined, 'no details'],
    ['', 'no details'],
    ['plain text', 'plain text'],
    [{ other: 1 }, '{"other":1}'],
    [vendorError('INVALID_FILTER', 'Bad filter'), 'INVALID_FILTER Bad filter'],
  ])('describes %p', (data, text) => {
    expect(describeError(data)).toBe(text);
  });

  it('cuts a long error body to 1000 characters', () => {
    expect(describeError('x'.repeat(5000))).toHaveLength(1003);
  });
});

describe('checkNextLink', () => {
  // Each refusal is checked for its own message, so a case cannot pass because another rule refused the link first.
  const REFUSAL = {
    MUST_POINT: 'nextLink must point to',
    NOT_VALID: 'nextLink is not a valid absolute URL',
    NO_CREDS: 'nextLink must not contain a user name or password',
  };
  const path = `/environments/${ENV_ID}/users/${USER_ID}/memberOfGroups`;
  const good = `${USER_API}/memberOfGroups?expand=group&cursor=abc`;

  it('returns a link on the configured host and the action path', () => {
    expect(checkNextLink(ctx, good, path)).toBe(good);
  });

  it('accepts a link of exactly the nextLink input length limit and refuses one character more', () => {
    const base = `${USER_API}/memberOfGroups?cursor=`;
    const atLimit = `${base}${'a'.repeat(NEXT_LINK_MAX - base.length)}`;
    expect(checkNextLink(ctx, atLimit, path)).toBe(atLimit);
    expect(() => checkNextLink(ctx, `${atLimit}a`, path)).toThrow(
      `nextLink must not be longer than ${NEXT_LINK_MAX} characters`
    );
  });

  it('measures the length after trimming, like the input schema', () => {
    const base = `${USER_API}/memberOfGroups?cursor=`;
    const atLimit = `${base}${'a'.repeat(NEXT_LINK_MAX - base.length)}`;
    expect(checkNextLink(ctx, `  ${atLimit}  `, path)).toBe(atLimit);
  });

  it('drops a fragment from an accepted link', () => {
    expect(checkNextLink(ctx, `${good}#x`, path)).toBe(good);
  });

  it.each([
    [
      'another host',
      `https://evil.example/v1/environments/${ENV_ID}/users/${USER_ID}/memberOfGroups`,
      REFUSAL.MUST_POINT,
    ],
    [
      'a protocol-relative link',
      `//evil.example/v1/environments/${ENV_ID}/users/${USER_ID}/memberOfGroups`,
      REFUSAL.NOT_VALID,
    ],
    [
      'another region',
      `https://api.pingone.com/v1/environments/${ENV_ID}/users/${USER_ID}/memberOfGroups`,
      REFUSAL.MUST_POINT,
    ],
    [
      'plain http',
      `http://api.pingone.eu/v1/environments/${ENV_ID}/users/${USER_ID}/memberOfGroups`,
      REFUSAL.MUST_POINT,
    ],
    [
      'another user',
      `${API}/users/9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b/memberOfGroups`,
      REFUSAL.MUST_POINT,
    ],
    ['another collection', `${USER_API}/devices`, REFUSAL.MUST_POINT],
    ['a dot segment', `${USER_API}/memberOfGroups/../devices`, REFUSAL.MUST_POINT],
    [
      'credentials',
      `https://u:p@api.pingone.eu/v1/environments/${ENV_ID}/users/${USER_ID}/memberOfGroups`,
      REFUSAL.NO_CREDS,
    ],
    ['a relative link', '?cursor=abc', REFUSAL.NOT_VALID],
    ['a trailing slash', `${USER_API}/memberOfGroups/?cursor=abc`, REFUSAL.MUST_POINT],
    [
      'an encoded separator',
      `${USER_API}/memberOfGroups%2F..%2Fdevices?cursor=abc`,
      REFUSAL.MUST_POINT,
    ],
    [
      'an encoded dot segment',
      `${USER_API}/memberOfGroups/%2e%2e/devices?cursor=abc`,
      REFUSAL.MUST_POINT,
    ],
  ])('refuses %s with its own reason', (_name, link, reason) => {
    expect(() => checkNextLink(ctx, link, path)).toThrow(reason);
  });

  it.each([
    ['cursor, limit and expand', `${USER_API}/memberOfGroups?expand=group&limit=2&cursor=abc`],
  ])("accepts PingOne's own paging query: %s", (_name, link) => {
    expect(checkNextLink(ctx, link, path)).toBe(link);
  });

  it.each([
    ['no query', `${USER_API}/memberOfGroups`],
    ['an empty query', `${USER_API}/memberOfGroups?`],
    ['a limit without a cursor', `${USER_API}/memberOfGroups?limit=2`],
    ['an expand without a cursor', `${USER_API}/memberOfGroups?expand=group`],
    ['an empty cursor', `${USER_API}/memberOfGroups?limit=2&cursor=`],
    ['a blank cursor', `${USER_API}/memberOfGroups?cursor=%20%20`],
  ])('refuses a link without a usable cursor: %s', (_name, link) => {
    expect(() => checkNextLink(ctx, link, path)).toThrow('nextLink must carry a cursor');
  });

  it.each([
    ['a filter', `${good}&filter=${encodeURIComponent('memberOfGroups[id eq "x"]')}`, 'filter'],
    ['an order', `${good}&order=-createdAt`, 'order'],
    ['an encoded filter key', `${good}&%66ilter=x`, 'filter'],
    ['an empty key', `${good}&=x`, 'an empty name'],
    ['a non-ASCII key', `${good}&fïlter=x`, 'fïlter'],
  ])('refuses a query with %s', (_name, link, named) => {
    expect(() => checkNextLink(ctx, link, path)).toThrow(
      `nextLink may carry only the cursor, limit and expand parameters, not ${named};`
    );
  });

  it('shortens a very long unknown key in the error', () => {
    // Longer than the 50 characters the error keeps, but a link far under the nextLink length limit,
    // so the unknown-key rule (and not the length rule) is the one that refuses it.
    const key = 'k'.repeat(300);
    const link = `${good}&${key}=x`;
    expect(link.length).toBeLessThan(NEXT_LINK_MAX / 2);
    const error = (() => {
      try {
        return checkNextLink(ctx, link, path);
      } catch (e) {
        return e as Error;
      }
    })();
    expect(error).toBeInstanceOf(Error);
    const { message } = error as Error;
    expect(message).toContain('nextLink may carry only the cursor, limit and expand parameters');
    expect(message).toContain(`${'k'.repeat(50)}...`);
    expect(message).not.toContain('k'.repeat(51));
    expect(message.length).toBeLessThan(250);
  });
});

describe('nextLinkOf', () => {
  const page = `${USER_API}/devices?expand=accessingDevices`;

  it('returns the next link of a page', () => {
    const next = `${page}&cursor=abc`;
    expect(nextLinkOf(ctx, { _links: { next: { href: next } } }, page)).toBe(next);
  });

  it('drops a next link equal to the page that was read', () => {
    expect(nextLinkOf(ctx, { _links: { next: { href: page } } }, page)).toBeNull();
  });

  it.each([{}, { _links: {} }, { _links: { next: { href: '' } } }, { _links: { next: 5 } }])(
    'returns null without a next link (%p)',
    (data) => {
      expect(nextLinkOf(ctx, data, page)).toBeNull();
    }
  );
});

describe('scimString', () => {
  it('quotes a value and escapes backslashes before quotes', () => {
    expect(scimString('a"b\\c')).toBe('"a\\"b\\\\c"');
  });

  it('cannot be closed early by a value ending in a backslash', () => {
    expect(scimString('x\\')).toBe('"x\\\\"');
  });
});

it('uses the region origin of the test context', () => {
  expect(getApiOrigin(ctx)).toBe(ORIGIN);
});
