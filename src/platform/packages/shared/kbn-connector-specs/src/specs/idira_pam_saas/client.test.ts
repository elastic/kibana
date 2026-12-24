/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import {
  IdiraApiError,
  REQUEST_TIMEOUT_MS,
  buildAccountsFilter,
  getApiUrl,
  idiraPage,
  idiraRequest,
  isSecureApiUrl,
  isSecureTokenUrl,
  nextOffsetFrom,
  parseRetryAfter,
  pathSegment,
  requestTimeout,
} from './client';
import type { IdiraRequestOptions } from './client';

const API_URL = 'https://acme.privilegecloud.cyberark.cloud';

const httpError = (status: number, data: unknown = {}, headers: Record<string, string> = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data, headers, statusText: '' },
  });

const createContext = (config: Record<string, unknown> = { apiUrl: API_URL }) => {
  const request = jest.fn();
  const ctx = {
    client: { request },
    config,
    secrets: {
      authType: 'oauth_client_credentials',
      tokenUrl: 'https://abc1234.id.cyberark.cloud/oauth2/platformtoken',
      clientId: 'svc-kibana@acme',
      clientSecret: 'client-secret',
    },
    log: { debug: jest.fn(), error: jest.fn(), warn: jest.fn(), info: jest.fn() },
  } as unknown as ActionContext;
  return { ctx, request };
};

const get = (overrides: Partial<IdiraRequestOptions> = {}): IdiraRequestOptions => ({
  method: 'GET',
  path: '/Accounts/12_3',
  ...overrides,
});

describe('Idira PAM SaaS client', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('getApiUrl', () => {
    it.each([
      [API_URL, API_URL],
      [`${API_URL}/`, API_URL],
      [`${API_URL}/PasswordVault`, API_URL],
      [`${API_URL}/PasswordVault/API/`, API_URL],
      [`${API_URL}/passwordvault/api`, API_URL],
      ['  https://acme.privilegecloud.cyberark.com  ', 'https://acme.privilegecloud.cyberark.com'],
    ])('normalizes %s to %s', (configured, expected) => {
      const { ctx } = createContext({ apiUrl: configured });
      expect(getApiUrl(ctx)).toBe(expected);
    });

    it('throws when the URL is missing', () => {
      const { ctx } = createContext({});
      expect(() => getApiUrl(ctx)).toThrow('missing the Privilege Cloud URL');
    });

    it('refuses plain http to a remote host, because the token would travel in clear text', () => {
      const { ctx } = createContext({ apiUrl: 'http://acme.privilegecloud.cyberark.cloud' });
      expect(() => getApiUrl(ctx)).toThrow(
        'must be an https address on privilegecloud.cyberark.cloud'
      );
    });

    it.each(['https://evil.example.com', 'http://localhost:18080'])(
      'refuses %s, because the access token may go only to a Privilege Cloud host',
      async (apiUrl) => {
        const { ctx, request } = createContext({ apiUrl });
        await expect(idiraRequest(ctx, get())).rejects.toThrow(
          'must be an https address on privilegecloud.cyberark.cloud'
        );
        expect(request).not.toHaveBeenCalled();
      }
    );

    it.each([
      ['http://abc1234.id.cyberark.cloud/oauth2/platformtoken', false],
      ['https://abc1234.id.cyberark.cloud/oauth2/platformtoken', true],
      ['http://localhost:18080/oauth2/platformtoken', false],
      ['https://token.example.com/oauth2/platformtoken', false],
    ])('token URL %s is accepted: %s', (tokenUrl, accepted) => {
      const { ctx } = createContext();
      (ctx.secrets as Record<string, unknown>).tokenUrl = tokenUrl;
      if (accepted) {
        expect(getApiUrl(ctx)).toBe(API_URL);
      } else {
        expect(() => getApiUrl(ctx)).toThrow(
          'The token URL must be an https address on id.cyberark.cloud'
        );
      }
    });

    it.each([`${API_URL}/?tenant=acme`, `${API_URL}/#portal`, `${API_URL}?`])(
      'refuses %s, because the action path would land outside the URL path',
      async (apiUrl) => {
        const { ctx, request } = createContext({ apiUrl });
        expect(() => getApiUrl(ctx)).toThrow('cannot contain a query string (?) or a fragment (#)');
        await expect(idiraRequest(ctx, get())).rejects.toThrow('cannot contain a query string');
        expect(request).not.toHaveBeenCalled();
      }
    );

    it('sends no request when the token URL is plain http to a remote host', async () => {
      const { ctx, request } = createContext();
      (ctx.secrets as Record<string, unknown>).tokenUrl = 'http://abc1234.id.cyberark.cloud/token';
      await expect(idiraRequest(ctx, get())).rejects.toThrow(
        'The token URL must be an https address on id.cyberark.cloud'
      );
      expect(request).not.toHaveBeenCalled();
    });
  });

  describe('isSecureApiUrl', () => {
    it.each([
      ['https://acme.privilegecloud.cyberark.cloud', true],
      ['https://acme.privilegecloud.cyberark.com', true],
      ['https://ACME.PrivilegeCloud.CyberArk.Cloud:443', true],
      ['http://acme.privilegecloud.cyberark.cloud', false],
      ['http://localhost:18080', false],
      ['http://127.0.0.1:18080', false],
      ['https://privilegecloud.cyberark.cloud', false],
      ['https://acme.privilegecloud.cyberark.cloud.evil.example.com', false],
      ['https://evilprivilegecloud.cyberark.cloud', false],
      ['https://acme.privilegecloud.cyberark.cloud@evil.example.com', false],
      ['https://abc1234.id.cyberark.cloud', false],
      // Not a URL: left to the URL schema, which rejects it with its own message.
      ['not a url', true],
    ])('%s -> %s', (url, expected) => {
      expect(isSecureApiUrl(url)).toBe(expected);
    });
  });

  describe('isSecureTokenUrl', () => {
    it.each([
      ['https://abc1234.id.cyberark.cloud/oauth2/platformtoken', true],
      ['http://abc1234.id.cyberark.cloud/oauth2/platformtoken', false],
      ['https://localhost:18080/oauth2/platformtoken', false],
      ['https://id.cyberark.cloud/oauth2/platformtoken', false],
      ['https://abc1234.id.cyberark.cloud.evil.example.com/oauth2/platformtoken', false],
      ['https://acme.privilegecloud.cyberark.cloud/oauth2/platformtoken', false],
      ['not a url', true],
    ])('%s -> %s', (url, expected) => {
      expect(isSecureTokenUrl(url)).toBe(expected);
    });
  });

  describe('idiraRequest', () => {
    it('sends the request under /PasswordVault/API with a timeout and no redirects', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: { id: '12_3' } });

      await expect(idiraRequest(ctx, get({ params: { limit: 1 } }))).resolves.toEqual({
        status: 200,
        data: { id: '12_3' },
      });
      expect(request).toHaveBeenCalledWith({
        method: 'GET',
        url: `${API_URL}/PasswordVault/API/Accounts/12_3`,
        params: { limit: 1 },
        data: undefined,
        timeout: REQUEST_TIMEOUT_MS,
        maxRedirects: 0,
      });
    });

    describe('errors', () => {
      it('keeps the HTTP error and adds the vendor ErrorMessage', async () => {
        const { ctx, request } = createContext();
        const failure = httpError(404, { ErrorCode: 'PASWS001E', ErrorMessage: 'Invalid request' });
        request.mockRejectedValue(failure);

        const error = await idiraRequest(ctx, get()).catch((e) => e);
        expect(error).toBe(failure);
        expect(error.response.status).toBe(404);
        expect(error.message).toBe('Request failed with status code 404: Invalid request');
        expect(request).toHaveBeenCalledTimes(1);
      });

      it('quotes the Message field that services behind PAM SaaS return', async () => {
        const { ctx, request } = createContext();
        request.mockRejectedValue(httpError(409, { Message: "SRS action 'verify-secret' failed" }));

        const error = await idiraRequest(ctx, get({ method: 'POST' })).catch((e) => e);
        expect(error.message).toBe(
          "Request failed with status code 409: SRS action 'verify-secret' failed"
        );
      });

      it('leaves the message alone when the answer has no vendor text', async () => {
        const { ctx, request } = createContext();
        request.mockRejectedValue(httpError(502, '<html>Bad gateway</html>'));

        const error = await idiraRequest(ctx, get()).catch((e) => e);
        expect(error.message).toBe('Request failed with status code 502');
      });

      it('does not retry a 429 and gives the Retry-After wait', async () => {
        const { ctx, request } = createContext();
        request.mockRejectedValue(
          httpError(429, { ErrorMessage: 'Too many' }, { 'retry-after': '30' })
        );

        const error = await idiraRequest(ctx, get()).catch((e) => e);
        expect(error.message).toBe(
          'Request failed with status code 429: Too many Retry after 30 s.'
        );
        expect(request).toHaveBeenCalledTimes(1);
      });

      it.each([
        [
          'a timeout',
          Object.assign(new Error('timeout of 30000ms exceeded'), { code: 'ECONNABORTED' }),
        ],
        ['a network failure', new Error('connect ECONNREFUSED')],
      ])('rethrows %s as it is', async (_name, failure) => {
        const { ctx, request } = createContext();
        request.mockRejectedValue(failure);

        await expect(idiraRequest(ctx, get())).rejects.toBe(failure);
      });

      it('never quotes the answer of a call that sends a secret, nor returns the request config', async () => {
        const { ctx, request } = createContext();
        const secret = 'Sup3r-Secret-Pw!';
        request.mockRejectedValue(
          Object.assign(httpError(409, { ErrorMessage: `bad value ${secret}` }), {
            config: { data: JSON.stringify({ NewCredentials: secret }) },
          })
        );

        const error = await idiraRequest(ctx, get({ method: 'POST', redact: [secret] })).catch(
          (e) => e
        );
        expect(error).toBeInstanceOf(IdiraApiError);
        expect(error.status).toBe(409);
        expect(error.config).toBeUndefined();
        expect(error.message).not.toContain(secret);
        expect(error.message).toContain('not quoted, because the request carried a secret');
      });
    });
    describe('request timeout', () => {
      const withConfiguredTimeout = (timeout: number | undefined) => {
        const { ctx, request } = createContext();
        Object.assign(ctx.client, { defaults: { timeout } });
        request.mockResolvedValue({ status: 200, data: {} });
        return { ctx, request };
      };

      it('uses the configured Actions timeout when it is lower', async () => {
        const { ctx, request } = withConfiguredTimeout(10_000);
        await idiraRequest(ctx, get());
        expect(requestTimeout(ctx)).toBe(10_000);
        expect(request.mock.calls[0][0].timeout).toBe(10_000);
      });

      it('keeps its own 30 s timeout when the configured one is higher', async () => {
        const { ctx, request } = withConfiguredTimeout(120_000);
        await idiraRequest(ctx, get());
        expect(request.mock.calls[0][0].timeout).toBe(REQUEST_TIMEOUT_MS);
      });

      it.each([undefined, 0])('keeps its own timeout when the configured one is %p', (value) => {
        const { ctx } = withConfiguredTimeout(value);
        expect(requestTimeout(ctx)).toBe(REQUEST_TIMEOUT_MS);
      });
    });
  });

  describe('parseRetryAfter', () => {
    it.each([
      ['3', 3000],
      [5, 5000],
      ['', undefined],
      ['soon', undefined],
      [undefined, undefined],
    ])('parseRetryAfter(%p) -> %p', (value, expected) => {
      expect(parseRetryAfter(value)).toBe(expected);
    });

    it('parses an HTTP date', () => {
      const inTenSeconds = new Date(Date.now() + 10_000).toUTCString();
      expect(parseRetryAfter(inTenSeconds)).toBeGreaterThan(8_000);
    });
  });

  describe('nextOffsetFrom', () => {
    it.each([
      ['api/accounts?offset=50&limit=50', 0, 50, 50],
      ['/PasswordVault/API/Safes/S1/Members?limit=25&offset=75', 50, 25, 75],
      ['api/accounts?limit=50', 100, 50, 150],
      ['api/accounts?offset=abc', 0, 10, 10],
      ['', 0, 50, undefined],
      [undefined, 0, 50, undefined],
      ['api/accounts?limit=50', 0, 0, undefined],
    ])('nextLink %p at offset %p with %p items -> %p', (link, offset, length, expected) => {
      expect(nextOffsetFrom(link, offset, length)).toBe(expected);
    });

    it('never moves backwards, so a stale nextLink cannot loop', () => {
      expect(nextOffsetFrom('api/accounts?offset=0', 50, 50)).toBe(100);
    });
  });

  describe('pathSegment', () => {
    const resolvedPath = (segment: string) =>
      new URL(`${API_URL}/PasswordVault/API/Safes/S1/Members/${segment}`).pathname;

    it.each([
      ['an empty value', ''],
      ['a dot segment', '.'],
      ['a double dot segment', '..'],
      ['an encoded dot', '%2e'],
      ['an encoded double dot', '%2e%2e'],
      ['a mixed double dot', '.%2E'],
      ['an encoded slash', 'a%2Fb'],
      ['an encoded backslash', 'a%5cb'],
      ['a slash', 'a/b'],
      ['a trailing slash', 'jsmith/'],
      ['a backslash', 'a\\b'],
    ])('refuses %s (%p)', (_name, value) => {
      expect(() => pathSegment(value)).toThrow(IdiraApiError);
      expect(() => pathSegment(value)).toThrow('cannot be used as a name or ID in a request URL');
    });

    it.each([
      ['a query mark', 'a?b', 'a%3Fb'],
      ['a fragment mark', 'team #1', 'team%20%231'],
      ['three dots', '...', '...'],
      ['dots inside a name', 'a..b', 'a..b'],
      ['an e-mail style name', 'jsmith@corp.example.com', 'jsmith%40corp.example.com'],
      ['non-ASCII', 'jürgen', 'j%C3%BCrgen'],
    ])('encodes %s so it stays in its path segment', (_name, value, encoded) => {
      expect(pathSegment(value)).toBe(encoded);
      expect(resolvedPath(pathSegment(value))).toBe(
        `/PasswordVault/API/Safes/S1/Members/${encoded}`
      );
    });

    it('keeps a very long value in one segment', () => {
      const long = 'x'.repeat(10_000);
      expect(resolvedPath(pathSegment(long))).toBe(`/PasswordVault/API/Safes/S1/Members/${long}`);
    });

    it('shows why the check is needed: the URL parser resolves an unchecked ".."', () => {
      expect(resolvedPath(encodeURIComponent('..'))).toBe('/PasswordVault/API/Safes/S1/');
    });

    it('cuts a long refused value in the error message', () => {
      const error = (() => {
        try {
          pathSegment(`${'a'.repeat(300)}/`);
        } catch (e) {
          return e as Error;
        }
      })();
      expect(error?.message).toContain(`"${'a'.repeat(100)}"`);
      expect(error?.message).not.toContain('a'.repeat(101));
    });
  });

  describe('idiraPage', () => {
    it('returns the page with the vendor count and a parsed nextOffset, never the vendor nextLink, and requests only the API URL', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({
        status: 200,
        data: {
          value: [{ id: '12_3' }, { id: '12_4' }],
          count: 7,
          // A host in nextLink is ignored: only its offset is read, nothing is requested from it.
          nextLink: 'https://evil.example/api/accounts?offset=2&limit=2',
        },
      });

      const page = await idiraPage(ctx, { ...get({ path: '/Accounts' }), offset: 0 });
      expect(page).toEqual({
        value: [{ id: '12_3' }, { id: '12_4' }],
        count: 7,
        nextOffset: 2,
      });
      // The vendor URL is not handed to the caller: nextOffset carries the same information.
      expect(page).not.toHaveProperty('nextLink');
      expect(request).toHaveBeenCalledTimes(1);
      expect(request.mock.calls[0][0].url).toBe(`${API_URL}/PasswordVault/API/Accounts`);
    });

    it('omits nextOffset on the last page', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: { value: [{ id: '1_1' }], count: 1 } });

      await expect(idiraPage(ctx, { ...get({ path: '/Accounts' }), offset: 0 })).resolves.toEqual({
        value: [{ id: '1_1' }],
        count: 1,
      });
    });

    it('fails on a body without a value array instead of returning an empty page', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: '' });

      await expect(idiraPage(ctx, { ...get({ path: '/Accounts' }), offset: 0 })).rejects.toThrow(
        'answered GET /PasswordVault/API/Accounts with HTTP 200 and an empty body instead of the value list'
      );
    });
  });

  describe('buildAccountsFilter', () => {
    it('joins the conditions with AND', () => {
      expect(
        buildAccountsFilter({
          safeName: 'SOC Servers',
          filter: ' modificationTime gte 1700000000 ',
        })
      ).toBe('safeName eq SOC Servers AND modificationTime gte 1700000000');
    });

    it('returns undefined without conditions', () => {
      expect(buildAccountsFilter({ filter: '  ' })).toBeUndefined();
    });
  });
});
