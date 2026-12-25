/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { CheckPointFirewall } from './check_point_firewall';
import { API, API_KEY, ctx, httpError, mockClient, run, SID } from './test_helpers';

const READ_TOOLS = [
  'showGroup',
  'showHost',
  'showNetwork',
  'showAccessRulebase',
  'listThreatIndicators',
  'verifyPolicy',
  'showTask',
  'listGateways',
];
const NOT_TOOLS: Array<[string, 'write' | 'destroy']> = [
  ['blockIp', 'write'],
  ['unblockIp', 'destroy'],
  ['updateGroupMembers', 'destroy'],
  ['addNetwork', 'destroy'],
  ['deleteHost', 'destroy'],
  ['addAccessRule', 'write'],
  ['setAccessRule', 'destroy'],
  ['deleteAccessRule', 'destroy'],
  ['addThreatIndicator', 'write'],
  ['deleteThreatIndicator', 'destroy'],
  ['publishSession', 'write'],
  ['discardSession', 'destroy'],
  ['installPolicy', 'destroy'],
];

const parseConfig = (config: Record<string, unknown>) =>
  CheckPointFirewall.schema?.safeParse(config);

const testConnection = (context: ActionContext = ctx) => {
  const handler = CheckPointFirewall.test?.handler;
  if (!handler) throw new Error('test handler missing');
  return handler(context);
};

describe('Check Point Firewall', () => {
  it('has the expected metadata, tools and scopes', () => {
    expect(CheckPointFirewall.metadata).toMatchObject({
      id: '.check_point_firewall',
      displayName: 'Check Point Firewall',
      minimumLicense: 'enterprise',
      isTechnicalPreview: true,
      supportedFeatureIds: ['agentBuilder', 'workflows'],
    });
    expect(Object.keys(CheckPointFirewall.actions).sort()).toEqual(
      [...READ_TOOLS, ...NOT_TOOLS.map(([name]) => name)].sort()
    );
    for (const name of READ_TOOLS) {
      expect(CheckPointFirewall.actions[name]).toMatchObject({ isTool: true, scope: 'read' });
    }
    for (const [name, scope] of NOT_TOOLS) {
      expect(CheckPointFirewall.actions[name]).toMatchObject({ isTool: false, scope });
    }
  });

  it('authenticates with the API key and TLS options', () => {
    expect(CheckPointFirewall.auth?.types[0]).toMatchObject({ type: 'api_key_header_with_tls' });
    expect(CheckPointFirewall.test?.enabled).toBe(true);
  });

  describe('config', () => {
    it('accepts an https URL with a port and an optional domain', () => {
      expect(parseConfig({ url: 'https://mgmt.example.com:4434' })?.success).toBe(true);
      expect(parseConfig({ url: 'https://10.0.0.5', domain: ' SOC ' })?.data).toEqual({
        url: 'https://10.0.0.5',
        domain: 'SOC',
      });
    });

    it.each(['http://mgmt.example.com', 'http://localhost:4434', 'ftp://mgmt.example.com', 'x'])(
      'rejects %s',
      (url) => {
        expect(parseConfig({ url })?.success).toBe(false);
      }
    );

    it('rejects an unknown field', () => {
      expect(parseConfig({ url: 'https://mgmt.example.com', apiUrl: 'x' })?.success).toBe(false);
    });

    it('accepts a URL of 2048 characters and rejects 2049', () => {
      const url = (length: number) =>
        `https://mgmt.example.com/${'a'.repeat(length - 'https://mgmt.example.com/'.length)}`;
      expect(parseConfig({ url: url(2048) })?.success).toBe(true);
      expect(parseConfig({ url: url(2049) })?.success).toBe(false);
    });

    it('does not accept the removed apiVersion field', () => {
      expect(parseConfig({ url: 'https://mgmt.example.com', apiVersion: '1.9.1' })?.success).toBe(
        false
      );
    });
  });

  describe('login and the test connection', () => {
    it('logs in with the API key in the body only and reports the API version', async () => {
      mockClient.post.mockResolvedValueOnce({ data: { sid: SID, 'api-server-version': '2.2.1' } });
      await expect(testConnection()).resolves.toEqual({
        message: 'Connected to the Check Point management server (API version 2.2.1)',
      });
      expect(mockClient.post).toHaveBeenCalledTimes(1);
      expect(mockClient.post).toHaveBeenCalledWith(
        `${API}/login`,
        { 'api-key': API_KEY, 'continue-last-session': true },
        { headers: { Authorization: null }, maxRedirects: 0 }
      );
    });

    it('does not follow a redirect of the login, so the API key is sent once', async () => {
      mockClient.post.mockRejectedValueOnce(httpError(307));
      await expect(run('showHost', { name: 'block_192.0.2.77' })).rejects.toThrow(
        'Check Point showHost login failed: Request failed with status code 307'
      );
      expect(mockClient.post).toHaveBeenCalledTimes(1);
      expect(mockClient.post.mock.calls[0][2]).toMatchObject({ maxRedirects: 0 });
    });

    it('sends the trimmed domain when set and drops the path of the URL', async () => {
      const domainCtx = {
        ...ctx,
        // The framework hands the handler the config as the schema parsed it.
        config: parseConfig({ url: 'https://mgmt.example.com:4434/some/path', domain: ' SOC ' })
          ?.data,
      } as unknown as ActionContext;
      mockClient.post.mockResolvedValueOnce({ data: { sid: SID } });
      await expect(testConnection(domainCtx)).resolves.toEqual({
        message: 'Connected to the Check Point management server (API version unknown)',
      });
      expect(mockClient.post.mock.calls[0].slice(0, 2)).toEqual([
        `${API}/login`,
        { 'api-key': API_KEY, 'continue-last-session': true, domain: 'SOC' },
      ]);
    });

    it('fails when the login reply has no session id, for example an HTML page', async () => {
      mockClient.post.mockResolvedValueOnce({ data: '<html>login</html>' });
      await expect(testConnection()).rejects.toThrow(
        'Check Point test login failed: the reply has no session id. Check that the URL is the address of the management server.'
      );
    });

    it('keeps the status of a refused login and adds the vendor code and message', async () => {
      mockClient.post.mockRejectedValueOnce(
        httpError(400, { code: 'err_login_failed', message: 'Authentication to server failed.' })
      );
      const error = await testConnection().catch((e) => e);
      expect(error.message).toBe(
        'Check Point test login failed: Request failed with status code 400 (err_login_failed: Authentication to server failed.)'
      );
      expect(error.response.status).toBe(400);
    });

    it('passes the login rate limit refusal through without retrying', async () => {
      mockClient.post.mockRejectedValueOnce(
        httpError(429, { code: 'err_too_many_requests', message: 'Too many requests.' })
      );
      await expect(run('showTask', { taskId: 't-1' })).rejects.toThrow(
        'Check Point showTask login failed: Request failed with status code 429 (err_too_many_requests: Too many requests.)'
      );
      expect(mockClient.post).toHaveBeenCalledTimes(1);
    });
  });

  describe('command errors', () => {
    it('names the action, keeps the status and adds the vendor code', async () => {
      mockClient.post.mockResolvedValueOnce({ data: { sid: SID } }).mockRejectedValueOnce(
        httpError(404, {
          code: 'generic_err_object_not_found',
          message: 'Requested object [x] not found',
        })
      );
      const error = await run('showHost', { name: 'x' }).catch((e) => e);
      expect(error.message).toBe(
        'Check Point showHost failed: Request failed with status code 404 (generic_err_object_not_found: Requested object [x] not found)'
      );
      expect(error.response.status).toBe(404);
      expect(mockClient.post).toHaveBeenCalledTimes(2);
    });

    it('adds no vendor part when the error body is not a Check Point error', async () => {
      mockClient.post
        .mockResolvedValueOnce({ data: { sid: SID } })
        .mockRejectedValueOnce(httpError(502, '<html>Bad gateway</html>'));
      await expect(run('listGateways', {})).rejects.toThrow(
        /^Check Point listGateways failed: Request failed with status code 502$/
      );
    });

    it('sends a failed write once, without retrying', async () => {
      mockClient.post
        .mockResolvedValueOnce({ data: { sid: SID } })
        .mockRejectedValueOnce(httpError(500, { code: 'generic_error', message: 'Internal' }));
      await expect(run('publishSession', {})).rejects.toThrow(
        'Check Point publishSession failed: Request failed with status code 500 (generic_error: Internal)'
      );
      expect(mockClient.post).toHaveBeenCalledTimes(2);
    });

    it('returns a reply with warnings unchanged', async () => {
      const reply = { uid: 'g-1', members: [], warnings: [{ message: 'Object is not used' }] };
      mockClient.post.mockResolvedValueOnce({ data: { sid: SID } });
      mockClient.post.mockResolvedValueOnce({ data: reply });
      await expect(run('updateGroupMembers', { name: 'g', removeMembers: ['h'] })).resolves.toEqual(
        reply
      );
    });
  });

  describe('repeat calls', () => {
    const CHANGES: Array<[string, Record<string, unknown>]> = [
      ['blockIp', { ip: '192.0.2.7', groupName: 'g' }],
      ['unblockIp', { ip: '192.0.2.7', groupName: 'g' }],
      ['updateGroupMembers', { name: 'g', addMembers: ['h'] }],
      ['addNetwork', { name: 'n', subnet: '192.0.2.0', maskLength: 24 }],
      ['deleteHost', { name: 'h' }],
      ['addAccessRule', { layer: 'Network', name: 'r', position: 'top' }],
      ['setAccessRule', { layer: 'Network', name: 'r', enabled: false }],
      ['deleteAccessRule', { layer: 'Network', name: 'r' }],
      ['addThreatIndicator', { name: 'i', observableType: 'mail-to', observableValue: 'a@b.c' }],
      ['deleteThreatIndicator', { name: 'i' }],
      ['publishSession', {}],
      ['discardSession', {}],
      ['installPolicy', { policyPackage: 'Standard', targets: ['gw-1'] }],
    ];

    it.each(CHANGES)(
      '%s logs in again, sends the same request and passes the second answer through',
      async (action, input) => {
        mockClient.post.mockResolvedValueOnce({ data: { sid: SID } });
        mockClient.post.mockResolvedValueOnce({ data: {} });
        await run(action, input);
        const first = mockClient.post.mock.calls.slice(0, 2);

        mockClient.post.mockResolvedValueOnce({ data: { sid: SID } });
        mockClient.post.mockRejectedValueOnce(
          httpError(409, { code: 'err_validation_failed', message: 'Validation failed' })
        );
        await expect(run(action, input)).rejects.toThrow(
          `Check Point ${action} failed: Request failed with status code 409 (err_validation_failed: Validation failed)`
        );
        expect(mockClient.post.mock.calls.slice(2)).toEqual(first);
      }
    );
  });

  describe('session reuse', () => {
    const WRONG_SESSION = {
      code: 'generic_err_wrong_session_id',
      message: 'Wrong session id [sid]. Session may be expired.',
    };
    const sessionCache = { get: jest.fn(), set: jest.fn(), delete: jest.fn() };
    const cacheCtx = { ...ctx, sessionCache } as unknown as ActionContext;
    const showHost = () =>
      CheckPointFirewall.actions.showHost.handler(
        cacheCtx,
        CheckPointFirewall.actions.showHost.input.parse({ name: 'h' })
      );
    const urls = () => mockClient.post.mock.calls.map(([url]) => String(url).split('/').pop());
    const sids = () =>
      mockClient.post.mock.calls.map(([, , config]) => config?.headers?.['X-chkp-sid']);

    beforeEach(() => {
      sessionCache.get.mockResolvedValue(null);
      sessionCache.set.mockResolvedValue(undefined);
      sessionCache.delete.mockResolvedValue(undefined);
    });

    it('logs in, keeps the session id 60 seconds short of the server timeout and sends the command', async () => {
      mockClient.post
        .mockResolvedValueOnce({ data: { sid: SID, 'session-timeout': 600 } })
        .mockResolvedValueOnce({ data: { uid: 'h-1' } });
      await expect(showHost()).resolves.toEqual({ uid: 'h-1' });
      expect(sessionCache.set).toHaveBeenCalledWith(SID, { expiresInSec: 540 });
      expect(urls()).toEqual(['login', 'show-host']);
    });

    it('sends the command in the kept session without logging in', async () => {
      sessionCache.get.mockResolvedValue('kept-sid');
      mockClient.post.mockResolvedValueOnce({ data: { uid: 'h-1' } });
      await expect(showHost()).resolves.toEqual({ uid: 'h-1' });
      expect(urls()).toEqual(['show-host']);
      expect(sids()).toEqual(['kept-sid']);
      expect(sessionCache.set).not.toHaveBeenCalled();
    });

    it.each([[undefined], [60], [30]])(
      'does not keep the session id when the server timeout is %p',
      async (timeout) => {
        mockClient.post
          .mockResolvedValueOnce({ data: { sid: SID, 'session-timeout': timeout } })
          .mockResolvedValueOnce({ data: {} });
        await showHost();
        expect(sessionCache.set).not.toHaveBeenCalled();
      }
    );

    it('drops a kept session id the server no longer knows, logs in again and sends the command once more', async () => {
      sessionCache.get.mockResolvedValueOnce('stale-sid');
      mockClient.post
        .mockRejectedValueOnce(httpError(401, WRONG_SESSION))
        .mockResolvedValueOnce({ data: { sid: SID, 'session-timeout': 600 } })
        .mockResolvedValueOnce({ data: { uid: 'h-1' } });
      await expect(showHost()).resolves.toEqual({ uid: 'h-1' });
      expect(sessionCache.delete).toHaveBeenCalledWith('stale-sid');
      expect(sessionCache.set).toHaveBeenCalledWith(SID, { expiresInSec: 540 });
      expect(urls()).toEqual(['show-host', 'login', 'show-host']);
      expect(sids()).toEqual(['stale-sid', undefined, SID]);
    });

    it('sends the command only twice when the new session is refused too', async () => {
      sessionCache.get.mockResolvedValueOnce('stale-sid');
      mockClient.post
        .mockRejectedValueOnce(httpError(401, WRONG_SESSION))
        .mockResolvedValueOnce({ data: { sid: SID, 'session-timeout': 600 } })
        .mockRejectedValueOnce(httpError(401, WRONG_SESSION));
      await expect(showHost()).rejects.toThrow(
        'Check Point showHost failed: Request failed with status code 401 (generic_err_wrong_session_id'
      );
      expect(mockClient.post).toHaveBeenCalledTimes(3);
    });

    it('does not retry a session id from a login made for this call', async () => {
      mockClient.post
        .mockResolvedValueOnce({ data: { sid: SID, 'session-timeout': 600 } })
        .mockRejectedValueOnce(httpError(401, WRONG_SESSION));
      await expect(showHost()).rejects.toThrow('Check Point showHost failed');
      expect(mockClient.post).toHaveBeenCalledTimes(2);
      expect(sessionCache.delete).not.toHaveBeenCalled();
    });

    it.each([
      [500, { code: 'generic_err_server', message: 'x' }],
      [401, { code: 'err_login_failed', message: 'x' }],
      [404, { code: 'generic_err_object_not_found', message: 'x' }],
    ])('keeps the session id and does not retry on a %p error', async (status, body) => {
      sessionCache.get.mockResolvedValueOnce('kept-sid');
      mockClient.post.mockRejectedValueOnce(httpError(status, body));
      await expect(showHost()).rejects.toThrow('Check Point showHost failed');
      expect(mockClient.post).toHaveBeenCalledTimes(1);
      expect(sessionCache.delete).not.toHaveBeenCalled();
    });
  });
});
