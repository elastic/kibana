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
  GraphRequestError,
  buildGraphUrl,
  callGraph,
  callGraphAllowNotFound,
  checkNextLink,
  getGraphOrigin,
  graphRequest,
  toGraphError,
  userSegment,
} from './graph_client';

const graphError = (status: number, code = 'Code', message = 'Graph says no', headers = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data: { error: { code, message } }, headers },
  });

const makeContext = (config: Record<string, unknown> = {}) => {
  const request = jest.fn();
  const ctx = {
    client: { request },
    config,
    secrets: { authType: 'oauth_client_credentials' },
    log: { debug: jest.fn(), error: jest.fn(), warn: jest.fn() },
  } as unknown as ActionContext;
  return { ctx, request };
};

describe('graph_client', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('getGraphOrigin', () => {
    it.each([
      ['global', 'https://graph.microsoft.com'],
      ['usGovL4', 'https://graph.microsoft.us'],
      ['usGovL5', 'https://dod-graph.microsoft.us'],
      ['china', 'https://microsoftgraph.chinacloudapi.cn'],
    ])('maps the cloud %s to %s', (cloud, origin) => {
      expect(getGraphOrigin(makeContext({ cloud }).ctx)).toBe(origin);
    });

    it('defaults to the global host when no cloud is set', () => {
      expect(getGraphOrigin(makeContext().ctx)).toBe('https://graph.microsoft.com');
    });

    it('refuses an unknown cloud and ignores a host given in the config', () => {
      expect(() => getGraphOrigin(makeContext({ cloud: 'https://evil.example' }).ctx)).toThrow(
        /Unknown cloud/
      );
      expect(getGraphOrigin(makeContext({ graphBaseUrl: 'https://evil.example' }).ctx)).toBe(
        'https://graph.microsoft.com'
      );
    });
  });

  describe('URLs', () => {
    it('encodes user ids and uses the key form for a userPrincipalName starting with $', () => {
      expect(userSegment('a b/c@contoso.com')).toBe('users/a%20b%2Fc%40contoso.com');
      expect(userSegment("$adm'in@contoso.com")).toBe("users('%24adm''in%40contoso.com')");
    });

    it('builds the URL with literal $ keys, percent-encoded values and no undefined entries', () => {
      const { ctx } = makeContext();
      expect(
        buildGraphUrl(ctx, '/users', {
          $filter: "mail eq 'a+b@contoso.com'",
          $top: 5,
          $count: undefined,
        })
      ).toBe(
        "https://graph.microsoft.com/v1.0/users?$filter=mail%20eq%20'a%2Bb%40contoso.com'&$top=5"
      );
      expect(buildGraphUrl(ctx, '/me', {}, 'beta')).toBe('https://graph.microsoft.com/beta/me');
    });
  });

  describe('toGraphError', () => {
    it('gives 401 and 403 different explanations and keeps Graph code and message', () => {
      const unauthorized = toGraphError(graphError(401, 'InvalidAuthenticationToken'), 'getUser');
      const forbidden = toGraphError(graphError(403, 'Authorization_RequestDenied'), 'getUser');
      expect(unauthorized.message).toBe(
        'getUser failed: authentication failed (InvalidAuthenticationToken): Graph says no. Check the client ID, the client secret or certificate, and the tenant ID in the token URL'
      );
      expect(forbidden.message).toContain('access denied (Authorization_RequestDenied)');
      expect(forbidden.message).toContain('Microsoft Entra ID P2');
      expect(forbidden.message).not.toContain('client secret');
    });

    it.each([
      [400, 'Microsoft Graph rejected the request (Code): Graph says no'],
      [404, 'not found (Code): Graph says no'],
      [409, 'conflict (Code): Graph says no'],
      [429, 'Microsoft Graph rate limit reached; try again later (Code): Graph says no'],
      [503, 'temporarily unavailable (HTTP 503)'],
      [500, 'HTTP 500 (Code): Graph says no'],
    ])('maps %s', (status, text) => {
      expect(toGraphError(graphError(status), 'x').message).toContain(text);
    });

    it('reads the text and code of a directory error sent as a JSON string in error.message', () => {
      const directoryError = JSON.stringify({
        'odata.error': {
          code: 'directory_error',
          message: { lang: 'en', value: "A key with identifier 'k1' was not found for user 'u1'" },
          values: [{ item: 'subCode', value: 'error_key_not_found' }],
        },
      });
      expect(
        toGraphError(graphError(404, 'Request_ResourceNotFound', directoryError), 'x').message
      ).toBe(
        "x failed: not found (Request_ResourceNotFound): A key with identifier 'k1' was not found for user 'u1'"
      );
      const withoutOuterCode = Object.assign(new Error('status 404'), {
        response: { status: 404, data: { error: { message: directoryError } }, headers: {} },
      });
      expect(toGraphError(withoutOuterCode, 'x').message).toBe(
        "x failed: not found (directory_error): A key with identifier 'k1' was not found for user 'u1'"
      );
    });

    it.each([
      ['{not json', '{not json'],
      ['{"other":{"message":"m"}}', '{"other":{"message":"m"}}'],
      [
        '{"odata.error":{"code":"c","message":{"lang":"en"}}}',
        '{"odata.error":{"code":"c","message":{"lang":"en"}}}',
      ],
    ])(
      'keeps an error message that is not a readable directory error as sent: %s',
      (raw, shown) => {
        expect(toGraphError(graphError(400, 'Code', raw), 'x').message).toBe(
          `x failed: Microsoft Graph rejected the request (Code): ${shown}`
        );
      }
    );

    it('reports a transport failure with its own message', () => {
      expect(toGraphError(new Error('socket hang up'), 'x').message).toBe(
        'x failed: socket hang up'
      );
    });
  });

  describe('toGraphError keeps the response', () => {
    it('keeps the status, the headers and the body of the failed request', () => {
      const error = toGraphError(
        graphError(429, 'TooManyRequests', 'slow down', { 'retry-after': '7' }),
        'listUsers'
      );
      expect(error).toBeInstanceOf(GraphRequestError);
      expect(error).toMatchObject({
        status: 429,
        response: {
          status: 429,
          headers: { 'retry-after': '7' },
          data: { error: { code: 'TooManyRequests', message: 'slow down' } },
        },
      });
    });

    it('has no response for a transport failure', () => {
      const error = toGraphError(new Error('socket hang up'), 'x') as GraphRequestError;
      expect(error.status).toBeUndefined();
      expect(error.response).toBeUndefined();
    });
  });

  describe('graphRequest', () => {
    it('sends the request once, as given, and returns the response', async () => {
      const { ctx, request } = makeContext();
      request.mockResolvedValue({ status: 200, data: { ok: 1 } });
      const response = await graphRequest(ctx, { method: 'GET', url: 'u' });
      expect(response.data).toEqual({ ok: 1 });
      expect(request).toHaveBeenCalledTimes(1);
      expect(request).toHaveBeenCalledWith({ method: 'GET', url: 'u', maxRedirects: 0 });
    });

    it.each([429, 503])('does not retry a %s: the original error is thrown', async (status) => {
      const { ctx, request } = makeContext();
      const original = graphError(status, 'c', 'm', { 'retry-after': '1' });
      request.mockRejectedValue(original);
      await expect(graphRequest(ctx, { method: 'GET', url: 'u' })).rejects.toBe(original);
      expect(request).toHaveBeenCalledTimes(1);
    });

    it('callGraph throws one readable error naming the action, with the response kept', async () => {
      const { ctx, request } = makeContext();
      request.mockRejectedValue(
        graphError(429, 'TooManyRequests', 'slow down', { 'retry-after': '50' })
      );
      await expect(callGraph(ctx, 'listUsers', { method: 'GET', url: 'u' })).rejects.toMatchObject({
        message:
          'listUsers failed: Microsoft Graph rate limit reached; try again later (TooManyRequests): slow down',
        response: { status: 429, headers: { 'retry-after': '50' } },
      });
      expect(request).toHaveBeenCalledTimes(1);
    });

    it('callGraphAllowNotFound returns a 404 as notFound and throws other errors', async () => {
      const { ctx, request } = makeContext();
      request.mockRejectedValueOnce(graphError(404, 'Request_ResourceNotFound', 'gone'));
      await expect(
        callGraphAllowNotFound(ctx, 'getUser', { method: 'GET', url: 'u' })
      ).resolves.toEqual({ notFound: true, message: 'gone' });
      request.mockRejectedValueOnce(graphError(400, 'Request_BadRequest', 'bad'));
      await expect(
        callGraphAllowNotFound(ctx, 'getUser', { method: 'GET', url: 'u' })
      ).rejects.toMatchObject({ status: 400, response: { status: 400 } });
    });
  });

  describe('checkNextLink', () => {
    const { ctx } = makeContext();
    const users = /^\/v1\.0\/users\/?$/i;

    it('accepts a link on the configured host and collection', () => {
      const link = 'https://graph.microsoft.com/v1.0/users?$skiptoken=abc';
      expect(checkNextLink(ctx, link, users)).toBe(link);
    });

    it('resolves a relative link against the configured host', () => {
      expect(checkNextLink(ctx, '/v1.0/users?$skiptoken=abc', users)).toBe(
        'https://graph.microsoft.com/v1.0/users?$skiptoken=abc'
      );
    });

    it.each([
      'https://evil.example/v1.0/users?$skiptoken=abc',
      '//evil.example/v1.0/users?$skiptoken=abc',
      'http://graph.microsoft.com/v1.0/users',
      'https://graph.microsoft.com.evil.example/v1.0/users',
    ])('refuses the off-origin link %s', (link) => {
      expect(() => checkNextLink(ctx, link, users)).toThrow(/configured Microsoft Graph host/);
    });

    it.each([
      'https://graph.microsoft.com/v1.0/users/x/messages',
      'https://graph.microsoft.com/beta/users',
      'https://graph.microsoft.com/v1.0/groups',
    ])('refuses a link for another collection: %s', (link) => {
      expect(() => checkNextLink(ctx, link, users)).toThrow(/does not belong to this action/);
    });

    it('follows the Graph host of the configured national cloud', () => {
      const gov = makeContext({ cloud: 'usGovL4' }).ctx;
      expect(() =>
        checkNextLink(gov, 'https://graph.microsoft.com/v1.0/users?$skiptoken=a', users)
      ).toThrow(/https:\/\/graph.microsoft.us/);
    });
  });
});
