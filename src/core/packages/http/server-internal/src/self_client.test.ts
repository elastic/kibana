/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { NEVER } from 'rxjs';
import type {
  AuthHeaders,
  HttpSelfCredentialRefresher,
  HttpSelfUnauthorizedErrorHandler,
  IAuthHeadersStorage,
  KibanaRequest,
} from '@kbn/core-http-server';
import {
  ES_CLIENT_AUTHENTICATION_HEADER,
  UIAM_INTERNAL_CALLER_ATTESTATION_HEADER,
} from '@kbn/core-security-server';
import { X_ELASTIC_INTERNAL_ORIGIN_REQUEST } from '@kbn/core-http-common';
import { loggingSystemMock } from '@kbn/core-logging-server/mocks';
import { mockRouter } from '@kbn/core-http-router-server-internal/mocks';
import { AuthHeadersStorage } from './auth_headers_storage';
import type { HttpConfig } from './http_config';
import {
  createInternalHttpSelfClient,
  SELF_CALL_MTLS_ERROR,
  SELF_CALL_RECURSION_ERROR,
  type SelfClientOwnClientAuthenticationCheck,
  type SelfClientUiamAttestationGetter,
} from './self_client';
import { SelfHttpDispatcherProvider } from './self_client_dispatcher';
import { SELF_CALL_AUTH_CHALLENGE_HEADER } from './self_client_observer';

const originalFetch = global.fetch;

const createRequest = (overrides: Partial<KibanaRequest> = {}): KibanaRequest =>
  ({
    basePath: '/base/s/my-space',
    events: {
      aborted$: NEVER,
      completed$: NEVER,
    },
    headers: {},
    route: {
      method: 'post',
      path: '/internal/source/{sourceId}',
      options: {},
    },
    url: new URL('https://source.example/base/s/my-space/internal/source/private-source-id'),
    ...overrides,
  }) as KibanaRequest;

const createFakeRequest = (headers: Record<string, string> = {}, spaceId?: string): KibanaRequest =>
  mockRouter.createFakeKibanaRequest({ headers, spaceId });

const createClient = ({
  publicBaseUrl = 'https://kibana.example.com/base',
  authHeaders = { authorization: 'test-auth-token' },
  authRequestHeaders: suppliedAuthRequestHeaders,
  hostname = '0.0.0.0',
  target = 'auto',
  getHttpConfig = jest.fn().mockReturnValue({
    ssl: { enabled: false, requestCert: false },
    selfHttp: { ssl: { verificationMode: 'full' } },
  } as HttpConfig),
  serverProtocol = 'http',
  getUiamAttestationGetter,
  getOwnClientAuthenticationCheck,
  unauthorizedErrorHandler,
  credentialRefresher,
}: {
  publicBaseUrl?: string | null;
  authHeaders?: AuthHeaders;
  authRequestHeaders?: IAuthHeadersStorage;
  target?: 'auto' | 'local';
  getHttpConfig?: jest.MockedFunction<() => HttpConfig>;
  serverProtocol?: 'http' | 'https';
  hostname?: string;
  getUiamAttestationGetter?: () => SelfClientUiamAttestationGetter | undefined;
  getOwnClientAuthenticationCheck?: () => SelfClientOwnClientAuthenticationCheck | undefined;
  unauthorizedErrorHandler?: HttpSelfUnauthorizedErrorHandler;
  credentialRefresher?: HttpSelfCredentialRefresher;
} = {}) => {
  const authRequestHeaders =
    suppliedAuthRequestHeaders ??
    ({
      get: jest.fn().mockReturnValue(authHeaders),
      set: jest.fn(),
    } as jest.Mocked<IAuthHeadersStorage>);
  const log = loggingSystemMock.createLogger();

  const self = createInternalHttpSelfClient({
    authRequestHeaders,
    basePath: {
      publicBaseUrl: publicBaseUrl ?? undefined,
      serverBasePath: '/base',
      get: jest.fn(),
      prepend: jest.fn(),
      remove: jest.fn(),
    },
    getServerInfo: jest.fn().mockReturnValue({
      name: 'kibana',
      hostname,
      port: 5601,
      protocol: serverProtocol,
    }),
    getHttpConfig,
    kibanaVersion: '9.9.9',
    log,
    target,
    getUiamAttestationGetter,
    getOwnClientAuthenticationCheck,
    getUnauthorizedErrorHandler: () => unauthorizedErrorHandler,
    getCredentialRefresher: () => credentialRefresher,
  });

  return { authRequestHeaders, getHttpConfig, log, self };
};

const okResponse = () =>
  new Response(JSON.stringify({ ok: true }), {
    headers: { 'content-type': 'application/json' },
  });

const unauthorizedResponse = ({ marked = true }: { marked?: boolean } = {}) =>
  new Response(JSON.stringify({ message: 'Unauthorized' }), {
    status: 401,
    statusText: 'Unauthorized',
    headers: {
      'content-type': 'application/json',
      ...(marked ? { [SELF_CALL_AUTH_CHALLENGE_HEADER]: 'true' } : {}),
    },
  });

const mockFetchResponses = (...responses: Response[]) => {
  const fetchMock = global.fetch as jest.Mock;
  fetchMock.mockReset();
  responses.forEach((response) => fetchMock.mockResolvedValueOnce(response));
  fetchMock.mockResolvedValue(okResponse());
};

/** The `Request` handed to `fetch` on the nth attempt (0 = first attempt). */
const sentRequest = (attempt = 0) => (global.fetch as jest.Mock).mock.calls[attempt][0] as Request;

const flushPromises = () => new Promise((resolve) => setImmediate(resolve));

describe('InternalHttpSelfScopedClient', () => {
  beforeEach(() => {
    global.fetch = jest.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ ok: true }), {
          headers: { 'content-type': 'application/json' },
        })
      )
    );
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.clearAllMocks();
  });

  it('supports buffered raw bodies and rejects streams', async () => {
    const { self } = createClient();
    await self.asScoped(createRequest()).fetch('/api/upload', {
      method: 'POST',
      rawBody: new URLSearchParams({ value: 'one' }),
    });
    const request = (global.fetch as jest.Mock).mock.calls[0][0] as Request;
    expect(request.headers.get('content-type')).toContain('application/x-www-form-urlencoded');
    await expect(
      self.asScoped(createRequest()).fetch('/api/upload', {
        method: 'POST',
        rawBody: new ReadableStream(),
      } as any)
    ).rejects.toThrow();
  });

  it('uses the local listener when a call explicitly targets local', async () => {
    const { self } = createClient({ publicBaseUrl: 'https://public.example.com/base' });
    await self.asScoped(createRequest()).fetch('/api/status', { target: 'local' });
    const request = (global.fetch as jest.Mock).mock.calls[0][0] as Request;
    expect(request.url).toBe('http://localhost:5601/base/s/my-space/api/status');
  });

  it('passes a headers timeout to the dispatcher', async () => {
    const { self } = createClient();
    await self.asScoped(createRequest()).fetch('/api/status', { headersTimeout: 60_000 });

    const fetchInit = (global.fetch as jest.Mock).mock.calls[0][1];
    expect(fetchInit.dispatcher).toBeDefined();
    await self.close();
  });

  it('rejects a non-integer headers timeout', async () => {
    const { self } = createClient();

    await expect(
      self.asScoped(createRequest()).fetch('/api/status', { headersTimeout: 1.5 })
    ).rejects.toThrow(
      'Invalid self HTTP options, headersTimeout must be a positive integer or zero.'
    );
    await self.close();
  });

  it('rejects a negative headers timeout', async () => {
    const { self } = createClient();

    await expect(
      self.asScoped(createRequest()).fetch('/api/status', { headersTimeout: -1 })
    ).rejects.toThrow(
      'Invalid self HTTP options, headersTimeout must be a positive integer or zero.'
    );
    await self.close();
  });

  it('brackets an IPv6 listener address on the local target', async () => {
    const { self } = createClient({
      hostname: '::1',
      publicBaseUrl: 'https://public.example.com/base',
    });
    await self.asScoped(createRequest()).fetch('/api/status', { target: 'local' });
    const request = (global.fetch as jest.Mock).mock.calls[0][0] as Request;
    expect(request.url).toBe('http://[::1]:5601/base/s/my-space/api/status');
  });

  it('calls publicBaseUrl with request base path, query, auth headers, and self markers', async () => {
    const { authRequestHeaders, self } = createClient();
    const setTimeoutSpy = jest.spyOn(global, 'setTimeout');

    const result = await self.asScoped(createRequest()).fetch('/api/status', {
      query: { foo: 'bar', multi: ['one', 'two'] },
    });

    expect(result).toEqual({ ok: true });
    expect(authRequestHeaders.get).toHaveBeenCalled();

    const request = (global.fetch as jest.Mock).mock.calls[0][0] as Request;
    expect(request.url).toBe(
      'https://kibana.example.com/base/s/my-space/api/status?foo=bar&multi=one&multi=two'
    );
    expect(request.headers.get('authorization')).toBe('test-auth-token');
    expect(request.headers.get('kbn-version')).toBe('9.9.9');
    expect(request.headers.get('x-kbn-self-call')).toBe('true');
    expect(request.headers.has(X_ELASTIC_INTERNAL_ORIGIN_REQUEST)).toBe(false);
    expect(request.headers.get('user-agent')).toBe('KibanaSelfHttpClient/9.9.9');
    expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 60_000);
    setTimeoutSpy.mockRestore();
  });

  it('logs the effective local target for a per-call local override', async () => {
    const { log, self } = createClient({ publicBaseUrl: 'https://public.example.com/base' });
    await self.asScoped(createRequest()).fetch('/api/status', { target: 'local' });
    expect(log.debug).toHaveBeenCalledWith(expect.any(Function), {
      labels: expect.objectContaining({ self_http_target_mode: 'local' }),
    });
  });

  it('logs only the source route template and methods plus the target mode', async () => {
    const { log, self } = createClient();

    await self.asScoped(createRequest()).fetch('/api/private-target/private-target-id', {
      method: 'PATCH',
      query: { sensitive: 'private-query-value' },
      body: { sensitive: 'private-body-value' },
      headers: { 'x-private-header': 'private-header-value' },
    });

    expect(log.debug).toHaveBeenCalledWith(expect.any(Function), {
      labels: {
        self_http_source_method: 'POST',
        self_http_source_route_template: '/internal/source/{sourceId}',
        self_http_target_method: 'PATCH',
        self_http_target_mode: 'public',
        self_http_retry: 'false',
      },
    });
    const [[message]] = (log.debug as jest.Mock).mock.calls;
    expect(message()).toBe('Kibana scoped self HTTP call attempted');
    const serializedLog = JSON.stringify((log.debug as jest.Mock).mock.calls);
    expect(serializedLog).not.toContain('private-source-id');
    expect(serializedLog).not.toContain('private-target');
    expect(serializedLog).not.toContain('private-query-value');
    expect(serializedLog).not.toContain('private-body-value');
    expect(serializedLog).not.toContain('private-header-value');
  });

  it('safely logs attempts made from a fake Kibana request', async () => {
    const { log, self } = createClient();
    const request = createFakeRequest();

    expect(request.isFakeRequest).toBe(true);
    await self.asScoped(request).fetch('/api/private-target/private-target-id');

    expect(log.debug).toHaveBeenCalledWith(expect.any(Function), {
      labels: {
        self_http_source_method: 'GET',
        self_http_source_route_template: '/',
        self_http_target_method: 'GET',
        self_http_target_mode: 'public',
        self_http_retry: 'false',
      },
    });
    const serializedLog = JSON.stringify((log.debug as jest.Mock).mock.calls);
    expect(serializedLog).not.toContain('private-target');
    expect(serializedLog).not.toContain('fake-request');
  });

  it('logs a connect failure with the origin, mode, and underlying TLS cause', async () => {
    const { log, self } = createClient();
    const tlsCause = Object.assign(new Error("Hostname/IP does not match certificate's altnames"), {
      code: 'ERR_TLS_CERT_ALTNAME_INVALID',
    });
    (global.fetch as jest.Mock).mockRejectedValueOnce(
      Object.assign(new Error('fetch failed'), { cause: tlsCause })
    );

    await expect(self.asScoped(createRequest()).fetch('/api/status')).rejects.toMatchObject({
      name: 'HttpSelfFetchError',
      message:
        "Kibana self HTTP call failed: GET https://kibana.example.com: ERR_TLS_CERT_ALTNAME_INVALID: Hostname/IP does not match certificate's altnames",
      cause: expect.objectContaining({ message: 'fetch failed', cause: tlsCause }),
    });
    expect(log.error).toHaveBeenCalledWith(
      'Kibana scoped self HTTP call failed',
      expect.objectContaining({
        error: expect.objectContaining({
          message:
            "Kibana self HTTP call failed: GET https://kibana.example.com: ERR_TLS_CERT_ALTNAME_INVALID: Hostname/IP does not match certificate's altnames",
          name: 'HttpSelfFetchError',
          cause: expect.objectContaining({
            name: 'Error',
            cause: expect.objectContaining({
              name: 'Error',
              code: 'ERR_TLS_CERT_ALTNAME_INVALID',
              message: "Hostname/IP does not match certificate's altnames",
            }),
          }),
        }),
        http: { request: { method: 'GET' } },
        labels: {
          self_http_target_method: 'GET',
          self_http_target_mode: 'public',
          self_http_target_origin: 'https://kibana.example.com',
          self_http_error_code: 'ERR_TLS_CERT_ALTNAME_INVALID',
        },
      })
    );
    expect(JSON.stringify((log.error as jest.Mock).mock.calls)).not.toContain('my-space');
  });

  it('logs a non-success response with status and omits the path and query', async () => {
    const { log, self } = createClient();
    (global.fetch as jest.Mock).mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'nope' }), {
        status: 502,
        headers: { 'content-type': 'application/json' },
      })
    );

    await expect(
      self
        .asScoped(createRequest())
        .fetch('/api/items/raw-id', { query: { token: 'secret-query' } })
    ).rejects.toThrow('Kibana self HTTP call failed: GET https://kibana.example.com → 502');
    expect(log.error).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledWith(
      'Kibana scoped self HTTP call failed',
      expect.objectContaining({
        http: { request: { method: 'GET' }, response: { status_code: 502 } },
        labels: expect.objectContaining({
          self_http_target_origin: 'https://kibana.example.com',
          self_http_status_class: '5xx',
        }),
      })
    );
    const serializedLog = JSON.stringify((log.warn as jest.Mock).mock.calls);
    expect(serializedLog).not.toContain('secret-query');
    expect(serializedLog).not.toContain('raw-id');
    expect(serializedLog).not.toContain('nope');
  });

  it('does not log outbound client-error statuses', async () => {
    const { log, self } = createClient();
    (global.fetch as jest.Mock).mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'missing' }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      })
    );

    await expect(self.asScoped(createRequest()).fetch('/api/status')).rejects.toThrow(
      'Kibana self HTTP call failed: GET https://kibana.example.com → 404'
    );
    expect(log.warn).not.toHaveBeenCalled();
    expect(log.error).not.toHaveBeenCalled();
  });

  it('warns on a raw 5xx response without throwing', async () => {
    const { log, self } = createClient();
    (global.fetch as jest.Mock).mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'nope' }), {
        status: 502,
        headers: { 'content-type': 'application/json' },
      })
    );

    await expect(
      self.asScoped(createRequest()).fetch('/api/status', { asResponse: true, rawResponse: true })
    ).resolves.toEqual(
      expect.objectContaining({
        response: expect.objectContaining({ status: 502 }),
      })
    );
    expect(log.error).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledWith(
      'Kibana scoped self HTTP call failed',
      expect.objectContaining({
        http: { request: { method: 'GET' }, response: { status_code: 502 } },
      })
    );
  });

  it('does not treat a name-colliding error as a self-fetch error', async () => {
    const { log, self } = createClient();
    (global.fetch as jest.Mock).mockRejectedValueOnce(
      Object.assign(new Error('boom'), { name: 'HttpSelfFetchError' })
    );

    await expect(self.asScoped(createRequest()).fetch('/api/status')).rejects.toEqual(
      expect.objectContaining({
        name: 'HttpSelfFetchError',
        message: expect.stringContaining('Kibana self HTTP call failed'),
        request: expect.any(Request),
      })
    );
    expect(log.error).toHaveBeenCalledTimes(1);
  });

  it('keeps the HTTP status when the error body cannot be parsed', async () => {
    const { log, self } = createClient();
    (global.fetch as jest.Mock).mockResolvedValueOnce(
      new Response('{not-json', {
        status: 502,
        headers: { 'content-type': 'application/json' },
      })
    );

    await expect(self.asScoped(createRequest()).fetch('/api/status')).rejects.toThrow(
      'Kibana self HTTP call failed: GET https://kibana.example.com → 502: invalid JSON response body'
    );
    expect(log.error).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledWith(
      'Kibana scoped self HTTP call failed',
      expect.objectContaining({
        http: { request: { method: 'GET' }, response: { status_code: 502 } },
        labels: expect.objectContaining({
          self_http_target_origin: 'https://kibana.example.com',
          self_http_status_class: '5xx',
        }),
      })
    );
  });

  it('builds a local URL from server info when publicBaseUrl is absent', async () => {
    const { self } = createClient({ publicBaseUrl: null });

    await self.asScoped(createRequest({ basePath: '' })).fetch('/api/status');

    const request = (global.fetch as jest.Mock).mock.calls[0][0] as Request;
    expect(request.url).toBe('http://localhost:5601/api/status');
  });

  it('builds a local URL when configured to ignore publicBaseUrl', async () => {
    const { self } = createClient({ target: 'local' });

    await self.asScoped(createRequest()).fetch('/api/status');

    const request = (global.fetch as jest.Mock).mock.calls[0][0] as Request;
    expect(request.url).toBe('http://localhost:5601/base/s/my-space/api/status');
  });

  describe('with selfHttp.url', () => {
    const createSelfUrlConfig = () =>
      ({
        ssl: { enabled: false, requestCert: false },
        selfHttp: {
          url: 'https://kibana.internal.example.com/base',
          ssl: { verificationMode: 'full' },
        },
      }) as HttpConfig;
    const getSelfUrlConfig = () => jest.fn().mockReturnValue(createSelfUrlConfig());

    it('calls selfHttp.url instead of publicBaseUrl', async () => {
      const { log, self } = createClient({ getHttpConfig: getSelfUrlConfig() });

      await self.asScoped(createRequest()).fetch('/api/status', { query: { foo: 'bar' } });

      expect(sentRequest().url).toBe(
        'https://kibana.internal.example.com/base/s/my-space/api/status?foo=bar'
      );
      expect(log.debug).toHaveBeenCalledWith(expect.any(Function), {
        labels: expect.objectContaining({ self_http_target_mode: 'public' }),
      });
    });

    it('calls selfHttp.url when publicBaseUrl is absent', async () => {
      const { self } = createClient({ publicBaseUrl: null, getHttpConfig: getSelfUrlConfig() });

      await self.asScoped(createRequest()).fetch('/api/status');

      expect(sentRequest().url).toBe(
        'https://kibana.internal.example.com/base/s/my-space/api/status'
      );
    });

    it('still uses the local listener when a call explicitly targets local', async () => {
      const { self } = createClient({ getHttpConfig: getSelfUrlConfig() });

      await self.asScoped(createRequest()).fetch('/api/status', { target: 'local' });

      expect(sentRequest().url).toBe('http://localhost:5601/base/s/my-space/api/status');
    });

    it('keeps the target it resolved when the config reloads during the call', async () => {
      let httpConfig = createSelfUrlConfig();
      const getSpy = jest.spyOn(SelfHttpDispatcherProvider.prototype, 'get');
      const { log, self } = createClient({
        publicBaseUrl: null,
        getHttpConfig: jest.fn(() => httpConfig),
        credentialRefresher: jest.fn((options, toolkit) => {
          // A reload that drops selfHttp.url after the URL is built but before dispatch.
          httpConfig = { ...httpConfig, selfHttp: { ...httpConfig.selfHttp, url: undefined } };
          return toolkit.notHandled();
        }) as HttpSelfCredentialRefresher,
      });

      await self.asScoped(createRequest()).fetch('/api/status');

      expect(sentRequest().url).toBe(
        'https://kibana.internal.example.com/base/s/my-space/api/status'
      );
      expect(getSpy).toHaveBeenCalledWith(expect.any(URL), 'public', undefined);
      expect(log.debug).toHaveBeenCalledWith(expect.any(Function), {
        labels: expect.objectContaining({ self_http_target_mode: 'public' }),
      });
      getSpy.mockRestore();
      await self.close();
    });
  });

  it('rejects full URLs and caller-provided protected headers', async () => {
    const { self } = createClient();
    const scoped = self.asScoped(createRequest());

    await expect(scoped.fetch('https://attacker.example/api/status')).rejects.toThrow(
      'Invalid self HTTP path'
    );
    await expect(scoped.fetch('/\\attacker.example/api/status')).rejects.toThrow(
      'Invalid self HTTP path'
    );
    await expect(
      scoped.fetch('/api/status', { headers: { authorization: 'Bearer attacker' } })
    ).rejects.toThrow('protected headers are not allowed');
    await expect(
      scoped.fetch('/api/status', {
        headers: { 'x-kbn-uiam-internal-caller-attestation': 'forged' },
      })
    ).rejects.toThrow('protected headers are not allowed');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('sets the internal origin header only when explicitly requested', async () => {
    const { self } = createClient({
      authHeaders: {
        authorization: 'test-auth-token',
        'x-elastic-internal-origin': 'untrusted-origin',
      },
    });
    const scoped = self.asScoped(createRequest());

    await scoped.fetch('/api/status');
    let request = (global.fetch as jest.Mock).mock.calls[0][0] as Request;
    expect(request.headers.has(X_ELASTIC_INTERNAL_ORIGIN_REQUEST)).toBe(false);

    await scoped.fetch('/internal/search', { access: 'internal' });
    request = (global.fetch as jest.Mock).mock.calls[1][0] as Request;
    expect(request.headers.get(X_ELASTIC_INTERNAL_ORIGIN_REQUEST)).toBe('Kibana');
  });

  it('rejects a second self-call hop before making a request', async () => {
    const { self } = createClient();

    await expect(
      self.asScoped(createFakeRequest({ 'x-kbn-self-call': 'true' })).fetch('/api/status')
    ).rejects.toThrow(SELF_CALL_RECURSION_ERROR);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('allows optional client authentication and public calls through a required-client-auth proxy', async () => {
    const optionalClientAuth = createClient({
      publicBaseUrl: null,
      getHttpConfig: jest.fn().mockReturnValue({
        ssl: { enabled: true, requestCert: true, rejectUnauthorized: false },
        selfHttp: { ssl: { verificationMode: 'full' } },
      } as HttpConfig),
      serverProtocol: 'https',
    });

    await optionalClientAuth.self.asScoped(createFakeRequest()).fetch('/api/status');
    expect((global.fetch as jest.Mock).mock.calls[0][0]).toHaveProperty(
      'url',
      'https://localhost:5601/base/api/status'
    );

    const requiredClientAuth = createClient({
      getHttpConfig: jest.fn().mockReturnValue({
        ssl: { enabled: true, requestCert: true, rejectUnauthorized: true },
        selfHttp: { ssl: { verificationMode: 'full' } },
      } as HttpConfig),
    });

    await requiredClientAuth.self.asScoped(createFakeRequest()).fetch('/api/status');
    expect((global.fetch as jest.Mock).mock.calls[1][0]).toHaveProperty(
      'url',
      'https://kibana.example.com/base/api/status'
    );
  });

  it('rejects local self calls when client authentication becomes required after reload', async () => {
    let clientAuthenticationRequired = false;
    const getHttpConfig = jest.fn(
      () =>
        ({
          ssl: {
            enabled: clientAuthenticationRequired,
            requestCert: clientAuthenticationRequired,
            rejectUnauthorized: clientAuthenticationRequired,
          },
          selfHttp: { ssl: { verificationMode: 'full' } },
        }) as HttpConfig
    );
    const { self } = createClient({ publicBaseUrl: null, getHttpConfig });
    const scoped = self.asScoped(createFakeRequest());

    await scoped.fetch('/api/status');
    clientAuthenticationRequired = true;

    await expect(scoped.fetch('/api/status')).rejects.toThrow(SELF_CALL_MTLS_ERROR);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('denies redirects', async () => {
    const { self } = createClient();

    await self.asScoped(createFakeRequest()).fetch('/api/status');

    expect(global.fetch).toHaveBeenCalledWith(
      expect.any(Request),
      expect.objectContaining({ redirect: 'manual' })
    );
  });

  it('errors on a 3xx response when maxRedirects is 0', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { location: '/api/next' } })
    );
    const { log, self } = createClient();

    await expect(self.asScoped(createFakeRequest()).fetch('/api/status')).rejects.toThrow(
      'server.selfHttp.maxRedirects is 0'
    );
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(log.error).toHaveBeenCalledWith(
      'Kibana scoped self HTTP call failed',
      expect.objectContaining({
        http: { request: { method: 'GET' }, response: { status_code: 302 } },
      })
    );
  });

  it('follows a same-origin redirect when maxRedirects allows it', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: '/api/next' } })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
    const { self } = createClient({
      getHttpConfig: jest.fn().mockReturnValue({
        ssl: { enabled: false, requestCert: false },
        selfHttp: { maxRedirects: 1, ssl: { verificationMode: 'full' } },
      } as HttpConfig),
    });

    await expect(self.asScoped(createFakeRequest()).fetch('/api/status')).resolves.toEqual({
      ok: true,
    });
    expect(global.fetch).toHaveBeenCalledTimes(2);
    const secondRequest = (global.fetch as jest.Mock).mock.calls[1][0] as Request;
    expect(secondRequest.method).toBe('GET');
    expect(new URL(secondRequest.url).pathname).toBe('/api/next');
  });

  it('errors on a malformed redirect Location and discards the response body', async () => {
    const response = new Response('stranded body', {
      status: 302,
      headers: { location: 'http://[' },
    });
    const cancel = jest.spyOn(response.body!, 'cancel');
    (global.fetch as jest.Mock).mockResolvedValueOnce(response);
    const { self } = createClient({
      getHttpConfig: jest.fn().mockReturnValue({
        ssl: { enabled: false, requestCert: false },
        selfHttp: { maxRedirects: 1, ssl: { verificationMode: 'full' } },
      } as HttpConfig),
    });

    await expect(self.asScoped(createFakeRequest()).fetch('/api/status')).rejects.toMatchObject({
      name: 'HttpSelfFetchError',
      message: expect.stringContaining('invalid Location header'),
      response,
    });
    expect(cancel).toHaveBeenCalled();
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('refuses a cross-origin redirect even when maxRedirects allows hops', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: 'https://evil.example/steal' },
      })
    );
    const { self } = createClient({
      getHttpConfig: jest.fn().mockReturnValue({
        ssl: { enabled: false, requestCert: false },
        selfHttp: { maxRedirects: 5, ssl: { verificationMode: 'full' } },
      } as HttpConfig),
    });

    await expect(self.asScoped(createFakeRequest()).fetch('/api/status')).rejects.toThrow(
      'cross-origin redirect'
    );
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('converts POST plus 302 into a GET follow-up without a body', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: '/api/next' } })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
    const { self } = createClient({
      getHttpConfig: jest.fn().mockReturnValue({
        ssl: { enabled: false, requestCert: false },
        selfHttp: { maxRedirects: 1, ssl: { verificationMode: 'full' } },
      } as HttpConfig),
    });

    await self.asScoped(createFakeRequest()).fetch('/api/status', {
      method: 'POST',
      body: { hello: 'world' },
    });

    const secondRequest = (global.fetch as jest.Mock).mock.calls[1][0] as Request;
    expect(secondRequest.method).toBe('GET');
    expect(secondRequest.headers.get('content-type')).toBeNull();
  });

  it('returns the last-hop request when asResponse follows a redirect', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: '/api/next' } })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
    const { self } = createClient({
      getHttpConfig: jest.fn().mockReturnValue({
        ssl: { enabled: false, requestCert: false },
        selfHttp: { maxRedirects: 1, ssl: { verificationMode: 'full' } },
      } as HttpConfig),
    });

    const result = await self.asScoped(createFakeRequest()).fetch('/api/status', {
      method: 'POST',
      body: { hello: 'world' },
      asResponse: true,
    });

    expect(result.request.method).toBe('GET');
    expect(new URL(result.request.url).pathname).toBe('/api/next');
    expect(result.body).toEqual({ ok: true });
  });

  it('preserves PUT on a 302 follow-up', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: '/api/next' } })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
    const { self } = createClient({
      getHttpConfig: jest.fn().mockReturnValue({
        ssl: { enabled: false, requestCert: false },
        selfHttp: { maxRedirects: 1, ssl: { verificationMode: 'full' } },
      } as HttpConfig),
    });

    await self.asScoped(createFakeRequest()).fetch('/api/status', {
      method: 'PUT',
      body: { hello: 'world' },
    });

    const secondRequest = (global.fetch as jest.Mock).mock.calls[1][0] as Request;
    expect(secondRequest.method).toBe('PUT');
  });

  it('uses and reloads verified custom TLS trust for local and public HTTPS targets', async () => {
    let localCertificate = 'local server certificate';
    const localConfig = jest.fn(
      () =>
        ({
          ssl: { enabled: true, requestCert: false, certificate: localCertificate },
          selfHttp: { ssl: { verificationMode: 'full' } },
        }) as HttpConfig
    );
    const local = createClient({
      publicBaseUrl: null,
      getHttpConfig: localConfig,
      serverProtocol: 'https',
    });

    const localScoped = local.self.asScoped(createFakeRequest());
    await localScoped.fetch('/api/status');
    const firstLocalDispatcher = (global.fetch as jest.Mock).mock.calls[0][1].dispatcher;
    expect(firstLocalDispatcher).toBeDefined();

    localCertificate = 'reloaded local server certificate';
    await localScoped.fetch('/api/status');
    expect((global.fetch as jest.Mock).mock.calls[1][1].dispatcher).not.toBe(firstLocalDispatcher);
    await local.self.close();

    const publicConfig = jest.fn().mockReturnValue({
      ssl: { enabled: true, requestCert: false },
      selfHttp: { ssl: { verificationMode: 'full', certificateAuthorities: ['public CA'] } },
    } as HttpConfig);
    const publicTarget = createClient({ getHttpConfig: publicConfig });

    await publicTarget.self.asScoped(createFakeRequest()).fetch('/api/status');
    expect((global.fetch as jest.Mock).mock.calls[2][1].dispatcher).toBeDefined();
    await publicTarget.self.close();
  });

  it('returns response details when asResponse is true', async () => {
    const { self } = createClient();

    const result = await self.asScoped(createRequest()).fetch('/api/status', { asResponse: true });

    expect(result.body).toEqual({ ok: true });
    expect(result.response).toBeInstanceOf(Response);
    expect(result.request).toBeInstanceOf(Request);
  });

  it('uses the authorization header from a fake request instead of auth header storage', async () => {
    const authRequestHeaders = new AuthHeadersStorage();
    const request = createFakeRequest({
      authorization: 'ApiKey fake-request-api-key',
      cookie: 'sid=must-not-forward',
      'x-elastic-internal-origin': 'must-not-forward',
    });
    authRequestHeaders.set(request, { authorization: 'Bearer auth-storage-token' });
    const { self } = createClient({ authRequestHeaders });

    await self.asScoped(request).fetch('/api/status');

    const outboundRequest = (global.fetch as jest.Mock).mock.calls[0][0] as Request;
    expect(outboundRequest.headers.get('authorization')).toBe('ApiKey fake-request-api-key');
    expect(outboundRequest.headers.get('cookie')).toBeNull();
    expect(outboundRequest.headers.get('x-elastic-internal-origin')).toBeNull();
  });

  it('does not add authorization for a fake request without it', async () => {
    const authRequestHeaders = new AuthHeadersStorage();
    const request = createFakeRequest({});
    authRequestHeaders.set(request, { authorization: 'Bearer auth-storage-token' });
    const { self } = createClient({ authRequestHeaders });

    await self.asScoped(request).fetch('/api/status', { forwardRequestHeaders: true });

    const outboundRequest = (global.fetch as jest.Mock).mock.calls[0][0] as Request;
    expect(outboundRequest.headers.has('authorization')).toBe(false);
  });

  it('preserves UIAM authorization from a fake request unchanged', async () => {
    const authRequestHeaders = new AuthHeadersStorage();
    const request = createFakeRequest({ authorization: 'ApiKey essu_credential_123' });
    authRequestHeaders.set(request, { authorization: 'Bearer auth-storage-token' });
    const { self } = createClient({ authRequestHeaders });

    await self.asScoped(request).fetch('/api/status');

    const outboundRequest = (global.fetch as jest.Mock).mock.calls[0][0] as Request;
    expect(outboundRequest.headers.get('authorization')).toBe('ApiKey essu_credential_123');
  });

  it('prepends the server base path for a fake request, which carries no base path', async () => {
    const { self } = createClient();

    await self.asScoped(createFakeRequest()).fetch('/api/status');

    const outboundRequest = (global.fetch as jest.Mock).mock.calls[0][0] as Request;
    expect(outboundRequest.url).toBe('https://kibana.example.com/base/api/status');
  });

  it('prepends the space prefix for a fake request scoped to a non-default space', async () => {
    const { self } = createClient();

    await self.asScoped(createFakeRequest({}, 'marketing')).fetch('/api/status');

    const outboundRequest = (global.fetch as jest.Mock).mock.calls[0][0] as Request;
    expect(outboundRequest.url).toBe('https://kibana.example.com/base/s/marketing/api/status');
  });

  it('honours prependBasePath: false for a fake request', async () => {
    const { self } = createClient();

    await self
      .asScoped(createFakeRequest({}, 'marketing'))
      .fetch('/base/api/status', { prependBasePath: false });

    const outboundRequest = (global.fetch as jest.Mock).mock.calls[0][0] as Request;
    expect(outboundRequest.url).toBe('https://kibana.example.com/base/api/status');
  });

  it('forwards safe request headers without forwarding cookies', async () => {
    const { self } = createClient({
      authHeaders: { authorization: 'test-auth-token', cookie: 'sid=normalized' },
    });
    const request = createFakeRequest({
      accept: 'application/json',
      authorization: 'test-token-placeholder',
      cookie: 'sid=attacker',
      host: 'attacker.example',
      origin: 'https://origin.example',
      referer: 'https://origin.example/app/home',
      'sec-fetch-site': 'same-origin',
      'x-elastic-internal-origin': 'attacker',
      'x-elastic-product-origin': 'observability',
      'x-kbn-context': '%7B%7D',
    });

    await self.asScoped(request).fetch('/api/status', { forwardRequestHeaders: true });

    const outboundRequest = (global.fetch as jest.Mock).mock.calls[0][0] as Request;
    expect(outboundRequest.headers.get('accept')).toBe('application/json');
    expect(outboundRequest.headers.get('origin')).toBe('https://origin.example');
    expect(outboundRequest.headers.get('referer')).toBe('https://origin.example/app/home');
    expect(outboundRequest.headers.get('sec-fetch-site')).toBeNull();
    expect(outboundRequest.headers.get('x-elastic-product-origin')).toBe('observability');
    expect(outboundRequest.headers.get('x-kbn-context')).toBe('%7B%7D');
    expect(outboundRequest.headers.get('authorization')).toBe('test-token-placeholder');
    expect(outboundRequest.headers.get('cookie')).toBeNull();
    expect(outboundRequest.headers.get('host')).toBeNull();
    expect(outboundRequest.headers.get('x-elastic-internal-origin')).toBeNull();
    expect(outboundRequest.headers.get('user-agent')).toBe('KibanaSelfHttpClient/9.9.9');
  });

  describe('UIAM attestation getter', () => {
    it('sets the attestation header from the string the getter returns', async () => {
      const getter = jest.fn().mockReturnValue('sig-123');
      const { self } = createClient({ getUiamAttestationGetter: () => getter });
      const request = createRequest();

      await self.asScoped(request).fetch('/api/status');

      const outboundRequest = (global.fetch as jest.Mock).mock.calls[0][0] as Request;
      expect(outboundRequest.headers.get('x-kbn-uiam-internal-caller-attestation')).toBe('sig-123');
      expect(outboundRequest.headers.get('x-kbn-self-call')).toBe('true');
      expect(getter).toHaveBeenCalledWith(request, 'test-auth-token');
    });

    it('leaves headers unchanged when the getter returns nothing', async () => {
      const getter = jest.fn().mockReturnValue(undefined);
      const { self } = createClient({ getUiamAttestationGetter: () => getter });

      await self.asScoped(createRequest()).fetch('/api/status');

      expect(getter).toHaveBeenCalledTimes(1);
      const outboundRequest = (global.fetch as jest.Mock).mock.calls[0][0] as Request;
      expect(outboundRequest.headers.get('x-kbn-uiam-internal-caller-attestation')).toBeNull();
      expect(outboundRequest.headers.get('x-kbn-self-call')).toBe('true');
      expect(outboundRequest.headers.get('authorization')).toBe('test-auth-token');
    });

    it('does not set the attestation header when no getter is available', async () => {
      const getUiamAttestationGetter = jest.fn().mockReturnValue(undefined);
      const withGetter = createClient({ getUiamAttestationGetter });
      await withGetter.self.asScoped(createRequest()).fetch('/api/status');
      expect(getUiamAttestationGetter).toHaveBeenCalledTimes(1);
      const requestWithGetter = (global.fetch as jest.Mock).mock.calls[0][0] as Request;
      expect(requestWithGetter.headers.get('x-kbn-uiam-internal-caller-attestation')).toBeNull();

      const withoutGetter = createClient();
      await withoutGetter.self.asScoped(createRequest()).fetch('/api/status');
      const requestWithoutGetter = (global.fetch as jest.Mock).mock.calls[1][0] as Request;
      expect(requestWithoutGetter.headers.get('x-kbn-uiam-internal-caller-attestation')).toBeNull();
    });
  });

  describe('UIAM client authentication', () => {
    const isOwnClientAuthentication = (value: string) => value === 'kibana-own-secret';

    it("strips Kibana's own client authentication from the stored auth headers", async () => {
      const { self } = createClient({
        authHeaders: {
          authorization: 'Bearer essu_token',
          [ES_CLIENT_AUTHENTICATION_HEADER]: 'kibana-own-secret',
        },
        getOwnClientAuthenticationCheck: () => isOwnClientAuthentication,
      });

      await self.asScoped(createRequest()).fetch('/api/status');

      expect(sentRequest().headers.get(ES_CLIENT_AUTHENTICATION_HEADER)).toBeNull();
      expect(sentRequest().headers.get('authorization')).toBe('Bearer essu_token');
    });

    it('relays client authentication supplied by an upstream caller', async () => {
      const { self } = createClient({
        authHeaders: {
          authorization: 'Bearer essu_token',
          [ES_CLIENT_AUTHENTICATION_HEADER]: 'upstream-secret',
        },
        getOwnClientAuthenticationCheck: () => isOwnClientAuthentication,
      });

      await self.asScoped(createRequest()).fetch('/api/status');

      expect(sentRequest().headers.get(ES_CLIENT_AUTHENTICATION_HEADER)).toBe('upstream-secret');
    });

    it("strips every entry of Kibana's own client authentication from an array value", async () => {
      const { self } = createClient({
        authHeaders: {
          authorization: 'Bearer essu_token',
          [ES_CLIENT_AUTHENTICATION_HEADER]: ['kibana-own-secret', 'kibana-own-secret'],
        },
        getOwnClientAuthenticationCheck: () => isOwnClientAuthentication,
      });

      await self.asScoped(createRequest()).fetch('/api/status');

      expect(sentRequest().headers.get(ES_CLIENT_AUTHENTICATION_HEADER)).toBeNull();
    });

    it('relays only the upstream entry of a mixed array value', async () => {
      const { self } = createClient({
        authHeaders: {
          authorization: 'Bearer essu_token',
          [ES_CLIENT_AUTHENTICATION_HEADER]: ['kibana-own-secret', 'upstream-secret'],
        },
        getOwnClientAuthenticationCheck: () => isOwnClientAuthentication,
      });

      await self.asScoped(createRequest()).fetch('/api/status');

      expect(sentRequest().headers.get(ES_CLIENT_AUTHENTICATION_HEADER)).toBe('upstream-secret');
    });

    it("strips Kibana's own client authentication regardless of header name case", async () => {
      const { self } = createClient({
        authHeaders: {
          authorization: 'Bearer essu_token',
          'X-Client-Authentication': 'kibana-own-secret',
        },
        getOwnClientAuthenticationCheck: () => isOwnClientAuthentication,
      });

      await self.asScoped(createRequest()).fetch('/api/status');

      expect(sentRequest().headers.get(ES_CLIENT_AUTHENTICATION_HEADER)).toBeNull();
    });

    it('leaves client authentication unchanged when no check is registered', async () => {
      const { self } = createClient({
        authHeaders: {
          authorization: 'Bearer essu_token',
          [ES_CLIENT_AUTHENTICATION_HEADER]: 'kibana-own-secret',
        },
        getOwnClientAuthenticationCheck: () => undefined,
      });

      await self.asScoped(createRequest()).fetch('/api/status');

      expect(sentRequest().headers.get(ES_CLIENT_AUTHENTICATION_HEADER)).toBe('kibana-own-secret');
    });

    it("strips Kibana's own client authentication from the retry as well", async () => {
      mockFetchResponses(unauthorizedResponse(), okResponse());
      const { self } = createClient({
        authHeaders: {
          authorization: 'Bearer essu_expired',
          [ES_CLIENT_AUTHENTICATION_HEADER]: 'kibana-own-secret',
        },
        getOwnClientAuthenticationCheck: () => isOwnClientAuthentication,
        getUiamAttestationGetter: () => () => 'attestation',
        unauthorizedErrorHandler: jest.fn(async (options, toolkit) =>
          toolkit.retry({ authHeaders: { authorization: 'Bearer essu_refreshed' } })
        ),
      });

      await self.asScoped(createRequest()).fetch('/api/status');

      expect(global.fetch).toHaveBeenCalledTimes(2);
      expect(sentRequest(0).headers.get(ES_CLIENT_AUTHENTICATION_HEADER)).toBeNull();
      expect(sentRequest(1).headers.get(ES_CLIENT_AUTHENTICATION_HEADER)).toBeNull();
      expect(sentRequest(1).headers.get('authorization')).toBe('Bearer essu_refreshed');
      expect(sentRequest(0).headers.get(UIAM_INTERNAL_CALLER_ATTESTATION_HEADER)).toBe(
        'attestation'
      );
      expect(sentRequest(1).headers.get(UIAM_INTERNAL_CALLER_ATTESTATION_HEADER)).toBe(
        'attestation'
      );
    });

    describe('together with the attestation getter', () => {
      const createWiredClient = (
        clientAuthentication: string | string[],
        getAttestation: SelfClientUiamAttestationGetter = jest.fn().mockReturnValue('attestation')
      ) => {
        const { self } = createClient({
          authHeaders: {
            authorization: 'Bearer essu_token',
            [ES_CLIENT_AUTHENTICATION_HEADER]: clientAuthentication,
          },
          getOwnClientAuthenticationCheck: () => isOwnClientAuthentication,
          getUiamAttestationGetter: () => getAttestation,
        });
        return { self, getAttestation };
      };

      it("attests when it strips Kibana's own client authentication", async () => {
        const { self } = createWiredClient('kibana-own-secret');

        await self.asScoped(createRequest()).fetch('/api/status');

        expect(sentRequest().headers.has(ES_CLIENT_AUTHENTICATION_HEADER)).toBe(false);
        expect(sentRequest().headers.get(UIAM_INTERNAL_CALLER_ATTESTATION_HEADER)).toBe(
          'attestation'
        );
      });

      it('attests regardless of client authentication on request.headers', async () => {
        const { self } = createWiredClient('kibana-own-secret');
        const request = createRequest({
          headers: { [ES_CLIENT_AUTHENTICATION_HEADER]: 'upstream-secret' },
        });

        await self.asScoped(request).fetch('/api/status');

        expect(sentRequest().headers.has(ES_CLIENT_AUTHENTICATION_HEADER)).toBe(false);
        expect(sentRequest().headers.get(UIAM_INTERNAL_CALLER_ATTESTATION_HEADER)).toBe(
          'attestation'
        );
      });

      it('does not attest relayed client authentication', async () => {
        const { self, getAttestation } = createWiredClient('upstream-secret');

        await self.asScoped(createRequest()).fetch('/api/status');

        expect(sentRequest().headers.get(ES_CLIENT_AUTHENTICATION_HEADER)).toBe('upstream-secret');
        expect(sentRequest().headers.has(UIAM_INTERNAL_CALLER_ATTESTATION_HEADER)).toBe(false);
        expect(getAttestation).not.toHaveBeenCalled();
      });

      it('does not attest the relayed entry of a mixed array value', async () => {
        const { self } = createWiredClient(['kibana-own-secret', 'upstream-secret']);

        await self.asScoped(createRequest()).fetch('/api/status');

        expect(sentRequest().headers.get(ES_CLIENT_AUTHENTICATION_HEADER)).toBe('upstream-secret');
        expect(sentRequest().headers.has(UIAM_INTERNAL_CALLER_ATTESTATION_HEADER)).toBe(false);
      });

      it('does not attest an empty relayed client authentication', async () => {
        const { self } = createWiredClient('');

        await self.asScoped(createRequest()).fetch('/api/status');

        expect(sentRequest().headers.get(ES_CLIENT_AUTHENTICATION_HEADER)).toBe('');
        expect(sentRequest().headers.has(UIAM_INTERNAL_CALLER_ATTESTATION_HEADER)).toBe(false);
      });

      it('does not attest when the getter declines the credential', async () => {
        const { self } = createWiredClient(
          'kibana-own-secret',
          jest.fn().mockReturnValue(undefined)
        );

        await self.asScoped(createRequest()).fetch('/api/status');

        expect(sentRequest().headers.has(ES_CLIENT_AUTHENTICATION_HEADER)).toBe(false);
        expect(sentRequest().headers.has(UIAM_INTERNAL_CALLER_ATTESTATION_HEADER)).toBe(false);
      });
    });
  });

  describe('401 retry', () => {
    const retryHandler = (authHeaders: Record<string, string>): HttpSelfUnauthorizedErrorHandler =>
      jest.fn(async (options, toolkit) => toolkit.retry({ authHeaders }));

    // Stands in for the Security-provided getter, binding the attestation to whichever credential
    // the client is about to send so a retry can be told apart from the first attempt.
    const attestationGetter = (_request: KibanaRequest, outboundAuthorization: string | null) =>
      outboundAuthorization
        ? `attestation-for-${outboundAuthorization.replace('Bearer ', '')}`
        : undefined;

    it('replays the call once with the refreshed credential', async () => {
      mockFetchResponses(unauthorizedResponse(), okResponse());
      const handler = retryHandler({ authorization: 'Bearer essu_refreshed' });
      const { self } = createClient({ unauthorizedErrorHandler: handler });

      const result = await self
        .asScoped(createFakeRequest({ authorization: 'Bearer essu_expired' }))
        .fetch('/api/status');

      expect(result).toEqual({ ok: true });
      expect(global.fetch).toHaveBeenCalledTimes(2);
      expect(sentRequest(0).headers.get('authorization')).toBe('Bearer essu_expired');
      expect(sentRequest(1).headers.get('authorization')).toBe('Bearer essu_refreshed');
      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({ path: '/api/status', responseHeaders: expect.any(Headers) }),
        expect.anything()
      );
    });

    it('re-resolves the dispatcher for the credential-refresh retry', async () => {
      mockFetchResponses(unauthorizedResponse(), okResponse());
      const getSpy = jest.spyOn(SelfHttpDispatcherProvider.prototype, 'get');
      const { self } = createClient({
        unauthorizedErrorHandler: retryHandler({ authorization: 'Bearer essu_refreshed' }),
      });

      await self
        .asScoped(createFakeRequest({ authorization: 'Bearer essu_expired' }))
        .fetch('/api/status');

      // One resolution per attempt, so a TLS config reload between attempts is honored.
      expect(getSpy).toHaveBeenCalledTimes(2);
      getSpy.mockRestore();
    });

    it('re-derives the attestation for the refreshed credential', async () => {
      mockFetchResponses(unauthorizedResponse(), okResponse());
      const { self } = createClient({
        unauthorizedErrorHandler: retryHandler({ authorization: 'Bearer essu_refreshed' }),
        getUiamAttestationGetter: () => attestationGetter,
      });

      await self
        .asScoped(createFakeRequest({ authorization: 'Bearer essu_expired' }))
        .fetch('/api/status');

      expect(sentRequest(0).headers.get(UIAM_INTERNAL_CALLER_ATTESTATION_HEADER)).toBe(
        'attestation-for-essu_expired'
      );
      expect(sentRequest(1).headers.get(UIAM_INTERNAL_CALLER_ATTESTATION_HEADER)).toBe(
        'attestation-for-essu_refreshed'
      );
    });

    it('ignores an attestation the handler tried to supply, and stamps its own', async () => {
      mockFetchResponses(unauthorizedResponse(), okResponse());
      const { log, self } = createClient({
        getUiamAttestationGetter: () => attestationGetter,
        unauthorizedErrorHandler: jest.fn(async (options, toolkit) =>
          toolkit.retry({
            authHeaders: {
              authorization: 'Bearer essu_refreshed',
              [UIAM_INTERNAL_CALLER_ATTESTATION_HEADER]: 'handler-invented',
            },
          })
        ),
      });

      await self
        .asScoped(createFakeRequest({ authorization: 'Bearer essu_expired' }))
        .fetch('/api/status');

      // Core derives the attestation from the credential it is about to send, so a handler that
      // names one is ignored rather than trusted.
      expect(sentRequest(1).headers.get(UIAM_INTERNAL_CALLER_ATTESTATION_HEADER)).toBe(
        'attestation-for-essu_refreshed'
      );
      expect(log.warn).toHaveBeenCalledWith(
        expect.stringContaining(UIAM_INTERNAL_CALLER_ATTESTATION_HEADER)
      );
    });

    it('preserves the method, URL, and body on the replayed call', async () => {
      mockFetchResponses(unauthorizedResponse(), okResponse());
      const { self } = createClient({
        unauthorizedErrorHandler: retryHandler({ authorization: 'Bearer essu_refreshed' }),
      });

      await self
        .asScoped(createFakeRequest({ authorization: 'Bearer essu_expired' }))
        .fetch('/api/thing', { method: 'POST', body: { name: 'value' } });

      const [first, second] = [sentRequest(0), sentRequest(1)];
      expect(second.method).toBe(first.method);
      expect(second.url).toBe(first.url);
      expect(await second.text()).toBe(JSON.stringify({ name: 'value' }));
      expect(second.headers.get('x-kbn-self-call')).toBe('true');
      expect(second.headers.get('kbn-version')).toBe('9.9.9');
    });

    it('does not replay a 401 that the authentication lifecycle did not raise', async () => {
      // A route handler can return 401 after performing a side effect (Core forwards an
      // Elasticsearch 401 thrown by a handler), so an unmarked 401 must never be replayed.
      mockFetchResponses(unauthorizedResponse({ marked: false }), okResponse());
      const handler = retryHandler({ authorization: 'Bearer essu_refreshed' });
      const { self } = createClient({ unauthorizedErrorHandler: handler });

      await expect(
        self
          .asScoped(createFakeRequest({ authorization: 'Bearer essu_expired' }))
          .fetch('/api/thing', {
            method: 'POST',
            body: { name: 'value' },
          })
      ).rejects.toThrow();

      expect(handler).not.toHaveBeenCalled();
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it('does not consult the handler for a non-401 response', async () => {
      mockFetchResponses(new Response('nope', { status: 403 }));
      const handler = retryHandler({ authorization: 'Bearer essu_refreshed' });
      const { self } = createClient({ unauthorizedErrorHandler: handler });

      await expect(
        self
          .asScoped(createFakeRequest({ authorization: 'Bearer essu_expired' }))
          .fetch('/api/status')
      ).rejects.toThrow();

      expect(handler).not.toHaveBeenCalled();
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it('surfaces the original 401 when the handler does not handle it', async () => {
      mockFetchResponses(unauthorizedResponse());
      const { self } = createClient({
        unauthorizedErrorHandler: jest.fn(async (options, toolkit) => toolkit.notHandled()),
      });

      await expect(
        self
          .asScoped(createFakeRequest({ authorization: 'Bearer essu_expired' }))
          .fetch('/api/status')
      ).rejects.toThrow('→ 401');
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it('does not replay when the handler returns the credential that was just sent', async () => {
      mockFetchResponses(unauthorizedResponse());
      const { self } = createClient({
        unauthorizedErrorHandler: retryHandler({ authorization: 'Bearer essu_expired' }),
      });

      await expect(
        self
          .asScoped(createFakeRequest({ authorization: 'Bearer essu_expired' }))
          .fetch('/api/status')
      ).rejects.toThrow();
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it('warns and does not replay when the handler throws', async () => {
      mockFetchResponses(unauthorizedResponse());
      const { log, self } = createClient({
        unauthorizedErrorHandler: jest.fn(async () => {
          throw new Error('mint exploded');
        }),
      });

      await expect(
        self
          .asScoped(createFakeRequest({ authorization: 'Bearer essu_expired' }))
          .fetch('/api/status')
      ).rejects.toThrow();
      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('mint exploded'));
    });

    it('behaves exactly as before when no handler is registered', async () => {
      mockFetchResponses(unauthorizedResponse());
      const { self } = createClient();

      await expect(
        self
          .asScoped(createFakeRequest({ authorization: 'Bearer essu_expired' }))
          .fetch('/api/status')
      ).rejects.toThrow();
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it('drops Core-owned headers from the overlay and warns', async () => {
      mockFetchResponses(unauthorizedResponse(), okResponse());
      const { log, self } = createClient({
        unauthorizedErrorHandler: retryHandler({
          authorization: 'Bearer essu_refreshed',
          'kbn-version': '0.0.0',
          host: 'evil.example',
          cookie: 'sid=1',
          'x-kbn-self-call': 'false',
          'x-elastic-internal-origin': 'Evil',
          'x-client-authentication': 'shared-secret',
          'es-secondary-x-client-authentication': 'shared-secret',
        }),
      });

      await self
        .asScoped(createFakeRequest({ authorization: 'Bearer essu_expired' }))
        .fetch('/api/status');

      const replay = sentRequest(1);
      expect(replay.headers.get('authorization')).toBe('Bearer essu_refreshed');
      expect(replay.headers.get('kbn-version')).toBe('9.9.9');
      expect(replay.headers.get('host')).not.toBe('evil.example');
      expect(replay.headers.get('cookie')).toBeNull();
      expect(replay.headers.get('x-kbn-self-call')).toBe('true');
      expect(replay.headers.get('x-elastic-internal-origin')).toBeNull();
      expect(replay.headers.get('x-client-authentication')).toBeNull();
      expect(replay.headers.get('es-secondary-x-client-authentication')).toBeNull();
      for (const name of [
        'kbn-version',
        'host',
        'cookie',
        'x-kbn-self-call',
        'x-elastic-internal-origin',
        'x-client-authentication',
        'es-secondary-x-client-authentication',
      ]) {
        expect(log.warn).toHaveBeenCalledWith(expect.stringContaining(`[${name}]`));
      }
    });

    it('cancels the discarded 401 body and returns the replayed raw response', async () => {
      const cancel = jest.fn().mockResolvedValue(undefined);
      const firstResponse = unauthorizedResponse();
      Object.defineProperty(firstResponse, 'body', { value: { cancel } });
      mockFetchResponses(firstResponse, okResponse());
      const { self } = createClient({
        unauthorizedErrorHandler: retryHandler({ authorization: 'Bearer essu_refreshed' }),
      });

      const { response } = await self
        .asScoped(createFakeRequest({ authorization: 'Bearer essu_expired' }))
        .fetch('/api/status', { asResponse: true, rawResponse: true });

      expect(cancel).toHaveBeenCalledTimes(1);
      expect(response.status).toBe(200);
    });

    it('logs the replay attempt separately from the first one', async () => {
      mockFetchResponses(unauthorizedResponse(), okResponse());
      const { log, self } = createClient({
        unauthorizedErrorHandler: retryHandler({ authorization: 'Bearer essu_refreshed' }),
      });

      await self
        .asScoped(createFakeRequest({ authorization: 'Bearer essu_expired' }))
        .fetch('/api/status');

      expect(log.debug).toHaveBeenCalledWith(
        expect.any(Function),
        expect.objectContaining({ labels: expect.objectContaining({ self_http_retry: 'false' }) })
      );
      expect(log.debug).toHaveBeenCalledWith(
        expect.any(Function),
        expect.objectContaining({ labels: expect.objectContaining({ self_http_retry: 'true' }) })
      );
    });

    describe('cancellation', () => {
      it('does not consult the handler when the call was already aborted', async () => {
        mockFetchResponses(unauthorizedResponse());
        const handler = retryHandler({ authorization: 'Bearer essu_refreshed' });
        const { self } = createClient({ unauthorizedErrorHandler: handler });
        const signal = AbortSignal.abort();

        await expect(
          self
            .asScoped(createFakeRequest({ authorization: 'Bearer essu_expired' }))
            .fetch('/api/status', { signal })
        ).rejects.toThrow();

        expect(handler).not.toHaveBeenCalled();
      });

      it('stops waiting on the refresh when the caller aborts', async () => {
        const cancel = jest.fn().mockResolvedValue(undefined);
        const firstResponse = unauthorizedResponse();
        Object.defineProperty(firstResponse, 'body', { value: { cancel } });
        mockFetchResponses(firstResponse, okResponse());
        const neverSettles = new Promise<never>(() => {});
        const { self } = createClient({
          unauthorizedErrorHandler: jest.fn(() => neverSettles),
        });
        const controller = new AbortController();

        const pending = self
          .asScoped(createFakeRequest({ authorization: 'Bearer essu_expired' }))
          .fetch('/api/status', { signal: controller.signal });
        await flushPromises();
        controller.abort();

        await expect(pending).rejects.toThrow();
        expect(global.fetch).toHaveBeenCalledTimes(1);
      });

      it('stops waiting on the refresh when the call times out', async () => {
        jest.useFakeTimers();
        try {
          mockFetchResponses(unauthorizedResponse(), okResponse());
          const { self } = createClient({
            unauthorizedErrorHandler: jest.fn(() => new Promise<never>(() => {})),
          });
          const startedAt = Date.now();

          const pending = self
            .asScoped(createFakeRequest({ authorization: 'Bearer essu_expired' }))
            .fetch('/api/status', { timeout: 1_000 });
          const assertion = expect(pending).rejects.toThrow();

          await jest.advanceTimersByTimeAsync(1_000);
          await assertion;
          // The whole call, both attempts included, stayed inside the caller's budget.
          expect(Date.now()).toBeLessThanOrEqual(1_000 + startedAt);
          expect(global.fetch).toHaveBeenCalledTimes(1);
        } finally {
          jest.useRealTimers();
        }
      });

      it('leaves a shared refresh running for the callers that did not abort', async () => {
        const responses = [unauthorizedResponse(), unauthorizedResponse(), okResponse()];
        mockFetchResponses(...responses);
        let releaseMint: (headers: Record<string, string>) => void = () => {};
        const mint = new Promise<Record<string, string>>((resolve) => {
          releaseMint = resolve;
        });
        const { self } = createClient({
          unauthorizedErrorHandler: jest.fn(async (options, toolkit) =>
            toolkit.retry({ authHeaders: await mint })
          ),
        });
        const request = createFakeRequest({ authorization: 'Bearer essu_expired' });
        const controller = new AbortController();

        const aborted = self.asScoped(request).fetch('/api/status', { signal: controller.signal });
        const survivor = self.asScoped(request).fetch('/api/status');
        await flushPromises();

        controller.abort();
        await expect(aborted).rejects.toThrow();

        releaseMint({ authorization: 'Bearer essu_refreshed' });
        await expect(survivor).resolves.toEqual({ ok: true });
        // Two first attempts plus exactly one replay: the aborted call never replayed.
        expect(global.fetch).toHaveBeenCalledTimes(3);
        expect(sentRequest(2).headers.get('authorization')).toBe('Bearer essu_refreshed');
      });

      it('ignores a handler that settles after the call was aborted', async () => {
        mockFetchResponses(unauthorizedResponse(), okResponse());
        let settle: (result: unknown) => void = () => {};
        const late = new Promise((resolve) => {
          settle = resolve;
        });
        const { self } = createClient({
          unauthorizedErrorHandler: jest.fn(async (options, toolkit) => {
            await late;
            return toolkit.retry({ authHeaders: { authorization: 'Bearer essu_refreshed' } });
          }),
        });
        const controller = new AbortController();

        const pending = self
          .asScoped(createFakeRequest({ authorization: 'Bearer essu_expired' }))
          .fetch('/api/status', { signal: controller.signal });
        await flushPromises();
        controller.abort();
        await expect(pending).rejects.toThrow();

        settle(undefined);
        await flushPromises();
        expect(global.fetch).toHaveBeenCalledTimes(1);
      });

      it('ignores a handler that rejects after the call was aborted', async () => {
        mockFetchResponses(unauthorizedResponse(), okResponse());
        let fail: (error: Error) => void = () => {};
        const late = new Promise<never>((_resolve, reject) => {
          fail = reject;
        });
        const { log, self } = createClient({ unauthorizedErrorHandler: jest.fn(() => late) });
        const controller = new AbortController();

        const pending = self
          .asScoped(createFakeRequest({ authorization: 'Bearer essu_expired' }))
          .fetch('/api/status', { signal: controller.signal });
        await flushPromises();
        controller.abort();
        await expect(pending).rejects.toThrow();

        fail(new Error('mint exploded'));
        await flushPromises();
        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(log.warn).not.toHaveBeenCalledWith(expect.stringContaining('mint exploded'));
      });
    });
  });

  describe('credential refresher', () => {
    const replacing = (authHeaders: Record<string, string>) =>
      jest.fn<ReturnType<HttpSelfCredentialRefresher>, Parameters<HttpSelfCredentialRefresher>>(
        (options, toolkit) => toolkit.replace({ authHeaders })
      );
    const notHandling = () =>
      jest.fn<ReturnType<HttpSelfCredentialRefresher>, Parameters<HttpSelfCredentialRefresher>>(
        (options, toolkit) => toolkit.notHandled()
      );

    const attestationGetter = (_request: KibanaRequest, outboundAuthorization: string | null) =>
      outboundAuthorization
        ? `attestation-for-${outboundAuthorization.replace('Bearer ', '')}`
        : undefined;

    it('sends the refreshed credential on the first attempt', async () => {
      mockFetchResponses(okResponse());
      const credentialRefresher = replacing({ authorization: 'Bearer essu_refreshed' });
      const { self } = createClient({ credentialRefresher });
      const request = createFakeRequest({ authorization: 'Bearer essu_expiring' });

      await expect(self.asScoped(request).fetch('/api/status')).resolves.toEqual({ ok: true });

      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(sentRequest(0).headers.get('authorization')).toBe('Bearer essu_refreshed');
      expect(credentialRefresher).toHaveBeenCalledWith(
        { request, path: '/api/status', timeoutMs: 60_000 },
        expect.anything()
      );
    });

    it("passes the call's own timeout", async () => {
      mockFetchResponses(okResponse());
      const credentialRefresher = notHandling();
      const { self } = createClient({ credentialRefresher });

      await self
        .asScoped(createFakeRequest({ authorization: 'Bearer essu_token' }))
        .fetch('/api/status', { timeout: 300_000 });

      expect(credentialRefresher).toHaveBeenCalledWith(
        expect.objectContaining({ timeoutMs: 300_000 }),
        expect.anything()
      );
    });

    it('sends the derived credential when the refresher does not handle the call', async () => {
      mockFetchResponses(okResponse());
      const { self } = createClient({ credentialRefresher: notHandling() });

      await self
        .asScoped(createFakeRequest({ authorization: 'Bearer essu_token' }))
        .fetch('/api/status');

      expect(sentRequest(0).headers.get('authorization')).toBe('Bearer essu_token');
    });

    it('sends the credential the request holds once the refresher is done', async () => {
      mockFetchResponses(okResponse());
      const request = createFakeRequest({ authorization: 'Bearer essu_before' });
      const { self } = createClient({
        credentialRefresher: jest.fn((options, toolkit) => {
          // Stands in for a registry that replaces the shared header while the refresher waits.
          (options.request.headers as Record<string, string>).authorization = 'Bearer essu_after';
          return toolkit.notHandled();
        }),
      });

      await self.asScoped(request).fetch('/api/status');

      expect(sentRequest(0).headers.get('authorization')).toBe('Bearer essu_after');
    });

    it('sends no credential when the refresher leaves the request without one', async () => {
      mockFetchResponses(okResponse());
      const request = createFakeRequest({ authorization: 'Bearer essu_released' });
      const { self } = createClient({
        credentialRefresher: jest.fn((options, toolkit) => {
          delete (options.request.headers as Record<string, string>).authorization;
          return toolkit.notHandled();
        }),
      });

      await self.asScoped(request).fetch('/api/status');

      expect(sentRequest(0).headers.has('authorization')).toBe(false);
    });

    it('derives the attestation from the refreshed credential', async () => {
      mockFetchResponses(okResponse());
      const { self } = createClient({
        credentialRefresher: replacing({ authorization: 'Bearer essu_refreshed' }),
        getUiamAttestationGetter: () => attestationGetter,
      });

      await self
        .asScoped(createFakeRequest({ authorization: 'Bearer essu_expiring' }))
        .fetch('/api/status');

      expect(sentRequest(0).headers.get(UIAM_INTERNAL_CALLER_ATTESTATION_HEADER)).toBe(
        'attestation-for-essu_refreshed'
      );
    });

    it('builds the outbound request once, after the refresher', async () => {
      mockFetchResponses(okResponse());
      const getAttestation = jest.fn(attestationGetter);
      const { self } = createClient({
        credentialRefresher: notHandling(),
        getUiamAttestationGetter: () => getAttestation,
      });

      await self
        .asScoped(createFakeRequest({ authorization: 'Bearer essu_token' }))
        .fetch('/api/status', { method: 'POST', body: { name: 'value' } });

      expect(getAttestation).toHaveBeenCalledTimes(1);
      expect(sentRequest(0).headers.get('content-type')).toBe('application/json');
      await expect(sentRequest(0).text()).resolves.toBe('{"name":"value"}');
    });

    it('rejects invalid options before consulting the refresher', async () => {
      const credentialRefresher = notHandling();
      const { self } = createClient({ credentialRefresher });

      await expect(
        self
          .asScoped(createFakeRequest({ authorization: 'Bearer essu_token' }))
          .fetch('/api/status', { method: 'POST', body: {}, rawBody: Buffer.from('raw') })
      ).rejects.toThrow('Invalid self HTTP options, body and rawBody are mutually exclusive.');
      expect(credentialRefresher).not.toHaveBeenCalled();
    });

    it('ignores headers the refresher may not set', async () => {
      mockFetchResponses(okResponse());
      const { log, self } = createClient({
        credentialRefresher: replacing({
          authorization: 'Bearer essu_refreshed',
          'kbn-version': '0.0.0',
        }),
      });

      await self
        .asScoped(createFakeRequest({ authorization: 'Bearer essu_expiring' }))
        .fetch('/api/status');

      expect(sentRequest(0).headers.get('authorization')).toBe('Bearer essu_refreshed');
      expect(sentRequest(0).headers.get('kbn-version')).toBe('9.9.9');
      expect(log.warn).toHaveBeenCalledWith(
        'Ignoring header [kbn-version] returned by the Kibana self HTTP credential refresher.'
      );
    });

    it('fails the call without sending it when the refresher rejects it', async () => {
      mockFetchResponses(okResponse());
      const refusal = Object.assign(new Error('The credential was refused.'), {
        code: 'CREDENTIAL_REFUSED',
      });
      const { self } = createClient({
        credentialRefresher: jest.fn((options, toolkit) => toolkit.reject({ error: refusal })),
      });

      const error = await self
        .asScoped(createFakeRequest({ authorization: 'Bearer essu_expiring' }))
        .fetch('/api/status')
        .catch((e: Error) => e);

      expect(global.fetch).not.toHaveBeenCalled();
      expect((error as Error).message).toMatch(
        /^Kibana self HTTP call failed: .*: CREDENTIAL_REFUSED: The credential was refused\.$/
      );
      expect((error as Error).cause).toBe(refusal);
    });

    it('treats a refresher that throws as broken and sends the call unchanged', async () => {
      mockFetchResponses(okResponse());
      const { log, self } = createClient({
        credentialRefresher: jest.fn(async () => {
          throw new Error('mint exploded');
        }),
      });

      await expect(
        self
          .asScoped(createFakeRequest({ authorization: 'Bearer essu_token' }))
          .fetch('/api/status')
      ).resolves.toEqual({ ok: true });

      expect(sentRequest(0).headers.get('authorization')).toBe('Bearer essu_token');
      expect(log.warn).toHaveBeenCalledWith(
        'Kibana self HTTP call could not refresh its credential before sending: mint exploded'
      );
    });

    it('still replays an authentication-stage 401 with the handler credential', async () => {
      mockFetchResponses(unauthorizedResponse(), okResponse());
      const { self } = createClient({
        credentialRefresher: replacing({ authorization: 'Bearer essu_refreshed' }),
        unauthorizedErrorHandler: jest.fn(async (options, toolkit) =>
          toolkit.retry({ authHeaders: { authorization: 'Bearer essu_reminted' } })
        ),
      });

      await self
        .asScoped(createFakeRequest({ authorization: 'Bearer essu_expiring' }))
        .fetch('/api/status');

      expect(global.fetch).toHaveBeenCalledTimes(2);
      expect(sentRequest(0).headers.get('authorization')).toBe('Bearer essu_refreshed');
      expect(sentRequest(1).headers.get('authorization')).toBe('Bearer essu_reminted');
    });

    it('does not replay with the credential the refresher already sent', async () => {
      mockFetchResponses(unauthorizedResponse(), okResponse());
      const { self } = createClient({
        credentialRefresher: replacing({ authorization: 'Bearer essu_refreshed' }),
        unauthorizedErrorHandler: jest.fn(async (options, toolkit) =>
          toolkit.retry({ authHeaders: { authorization: 'Bearer essu_refreshed' } })
        ),
      });

      await expect(
        self
          .asScoped(createFakeRequest({ authorization: 'Bearer essu_expiring' }))
          .fetch('/api/status')
      ).rejects.toThrow();

      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it('stops waiting on the refresher when the caller aborts', async () => {
      mockFetchResponses(okResponse());
      const { self } = createClient({
        credentialRefresher: jest.fn(() => new Promise<never>(() => {})),
      });
      const controller = new AbortController();

      const pending = self
        .asScoped(createFakeRequest({ authorization: 'Bearer essu_token' }))
        .fetch('/api/status', { signal: controller.signal });
      await flushPromises();
      controller.abort();

      await expect(pending).rejects.toThrow();
      expect(global.fetch).not.toHaveBeenCalled();
    });
  });
});
