/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock, httpServerMock, httpServiceMock } from '@kbn/core/server/mocks';
import { kibanaResponseFactory } from '@kbn/core/server';
import { loggerMock, type MockedLogger } from '@kbn/logging-mocks';
import type { RouteOptions } from '.';
import type { ProjectSwitcherRouteConfig } from './projects_route';
import { PROJECTS_API_TIMEOUT_MS, resolveProjectsApiUrl, setProjectsRoute } from './projects_route';

const API_URL = 'https://cloud.test.invalid/api/v1';
const UIAM_TOKEN = 'essu_session-access-token';
const SHARED_SECRET = 'kibana-uiam-shared-secret';
const EPHEMERAL_TOKEN = 'essu_mock-ephemeral-token';
const SESSION_HEADERS = {
  authorization: `Bearer ${UIAM_TOKEN}`,
  'x-client-authentication': SHARED_SECRET,
  cookie: 'sid=session-cookie',
};
const ENABLED_CONFIG: ProjectSwitcherRouteConfig = {
  enabled: true,
  isServerless: true,
  apiUrl: API_URL,
};

let logger: MockedLogger;
let fetchSpy: jest.SpyInstance<ReturnType<typeof fetch>, Parameters<typeof fetch>>;

const getRouteHandler = (projectSwitcher: ProjectSwitcherRouteConfig) => {
  const router = httpServiceMock.createSetupContract().createRouter();
  setProjectsRoute({ logger, router, projectSwitcher } as unknown as RouteOptions & {
    projectSwitcher: ProjectSwitcherRouteConfig;
  });
  return router.versioned.get.mock.results[0].value.addVersion.mock.calls[0][1];
};

const callRoute = ({
  projectSwitcher = ENABLED_CONFIG,
  headers = SESSION_HEADERS,
  core = coreMock.createRequestHandlerContext(),
}: {
  projectSwitcher?: ProjectSwitcherRouteConfig;
  headers?: Record<string, string>;
  core?: ReturnType<typeof coreMock.createRequestHandlerContext>;
} = {}) =>
  getRouteHandler(projectSwitcher)(
    coreMock.createCustomRequestHandlerContext({ core }),
    httpServerMock.createKibanaRequest({ method: 'get', headers }),
    kibanaResponseFactory
  );

const jsonResponse = (body: object, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const getLoggedMessages = () =>
  [logger.debug, logger.info, logger.warn, logger.error]
    .flatMap((method) => method.mock.calls)
    .map((args) => JSON.stringify(args))
    .join('\n');

beforeEach(() => {
  logger = loggerMock.create();
  // Rejects by default so no test can reach the network.
  fetchSpy = jest.spyOn(window, 'fetch').mockRejectedValue(new Error('Unexpected network call'));
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('GET /internal/cloud/projects', () => {
  describe('guards', () => {
    it('skips the call when the project switcher is disabled', async () => {
      const response = await callRoute({ projectSwitcher: { ...ENABLED_CONFIG, enabled: false } });

      expect(response.status).toBe(200);
      expect(response.payload).toEqual({ probe: null, skipped: 'disabled' });
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('skips the call when Kibana is not serverless', async () => {
      const response = await callRoute({
        projectSwitcher: { ...ENABLED_CONFIG, isServerless: false },
      });

      expect(response.payload).toEqual({ probe: null, skipped: 'not_serverless' });
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('skips the call when no Cloud API URL is configured', async () => {
      const response = await callRoute({
        projectSwitcher: { ...ENABLED_CONFIG, apiUrl: undefined },
      });

      expect(response.payload).toEqual({ probe: null, skipped: 'api_url_missing' });
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('skips the call when Kibana is not configured to use UIAM', async () => {
      const core = coreMock.createRequestHandlerContext();
      core.security.authz.uiam = null;

      const response = await callRoute({ core });

      expect(response.payload).toEqual({ probe: null, skipped: 'uiam_disabled' });
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it.each([
      ['no authorization header', {}],
      ['basic credentials', { authorization: 'Basic dXNlcjpwYXNz' }],
      ['a non-UIAM bearer token', { authorization: 'Bearer es-native-token' }],
      ['a UIAM API key', { authorization: `ApiKey ${UIAM_TOKEN}` }],
    ])('skips the call for %s', async (_, headers) => {
      const response = await callRoute({
        headers: { ...headers, 'x-client-authentication': SHARED_SECRET },
      });

      expect(response.payload).toEqual({ probe: null, skipped: 'not_uiam_credential' });
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });

  describe('exchanging the session for an ephemeral token', () => {
    it('asks UIAM for an ephemeral token before calling the Cloud API', async () => {
      const core = coreMock.createRequestHandlerContext();
      fetchSpy.mockResolvedValue(jsonResponse({ items: [] }));

      await callRoute({ core });

      expect(core.security.authz.uiam!.getEphemeralToken).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('reports a failed exchange with the UIAM status and does not call the Cloud API', async () => {
      const core = coreMock.createRequestHandlerContext();
      core.security.authz.uiam!.getEphemeralToken.mockRejectedValue(
        Object.assign(new Error(`denied ${UIAM_TOKEN}`), { output: { statusCode: 403 } })
      );

      const response = await callRoute({ core });

      expect(response.payload).toEqual({
        probe: {
          statusCode: 403,
          itemCount: null,
          latencyMs: expect.any(Number),
          error: 'token_exchange',
        },
      });
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringMatching(/^UIAM did not issue an ephemeral token \(status 403\) after \d+ ms$/)
      );
      expect(getLoggedMessages()).not.toContain(UIAM_TOKEN);
    });

    it('reports a failed exchange without a status as null', async () => {
      const core = coreMock.createRequestHandlerContext();
      core.security.authz.uiam!.getEphemeralToken.mockRejectedValue(new Error('socket hang up'));

      const response = await callRoute({ core });

      expect(response.payload).toEqual({
        probe: {
          statusCode: null,
          itemCount: null,
          latencyMs: expect.any(Number),
          error: 'token_exchange',
        },
      });
    });
  });

  describe('calling the Cloud projects API', () => {
    it('returns the status code, item count and latency', async () => {
      fetchSpy.mockResolvedValue(jsonResponse({ items: [{ id: 'a' }, { id: 'b' }] }));

      const response = await callRoute();

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy.mock.calls[0][0]).toBe(`${API_URL}/serverless/projects/elasticsearch`);
      expect(fetchSpy.mock.calls[0][1]).toEqual(
        expect.objectContaining({ method: 'GET', redirect: 'manual', signal: expect.any(Object) })
      );
      expect(response.status).toBe(200);
      expect(response.payload).toEqual({
        probe: { statusCode: 200, itemCount: 2, latencyMs: expect.any(Number), error: null },
      });
    });

    it('reports an error status without a count', async () => {
      fetchSpy.mockResolvedValue(jsonResponse({ errors: [{ message: 'forbidden' }] }, 403));

      const response = await callRoute();

      expect(response.payload).toEqual({
        probe: { statusCode: 403, itemCount: null, latencyMs: expect.any(Number), error: null },
      });
    });

    it('reports a redirect as its status instead of following it', async () => {
      fetchSpy.mockResolvedValue(
        new Response(null, { status: 302, headers: { location: 'https://elsewhere.example' } })
      );

      const response = await callRoute();

      expect(response.payload).toEqual({
        probe: { statusCode: 302, itemCount: null, latencyMs: expect.any(Number), error: null },
      });
    });

    it('reports a null count when a successful response has no items array', async () => {
      fetchSpy.mockResolvedValue(new Response('<html>not json</html>', { status: 200 }));

      const response = await callRoute();

      expect(response.payload).toEqual({
        probe: { statusCode: 200, itemCount: null, latencyMs: expect.any(Number), error: null },
      });
    });

    it('reports a network error and logs only its error code', async () => {
      const cause = Object.assign(new Error('getaddrinfo ENOTFOUND cloud.test.invalid'), {
        code: 'ENOTFOUND',
      });
      fetchSpy.mockRejectedValue(new TypeError('fetch failed', { cause }));

      const response = await callRoute();

      expect(response.payload).toEqual({
        probe: {
          statusCode: null,
          itemCount: null,
          latencyMs: expect.any(Number),
          error: 'network',
        },
      });
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringMatching(
          /^Cloud projects API request failed \(network: ENOTFOUND\) after \d+ ms$/
        )
      );
    });

    it('reports a timeout', async () => {
      fetchSpy.mockRejectedValue(new DOMException('The operation timed out', 'TimeoutError'));

      const response = await callRoute();

      expect(response.payload).toEqual({
        probe: {
          statusCode: null,
          itemCount: null,
          latencyMs: expect.any(Number),
          error: 'timeout',
        },
      });
      expect(PROJECTS_API_TIMEOUT_MS).toBe(5_000);
    });
  });

  describe('header redaction', () => {
    it('sends only the ephemeral token, never the session token, the UIAM shared secret or other headers', async () => {
      fetchSpy.mockResolvedValue(jsonResponse({ items: [] }));

      await callRoute();

      const headers = fetchSpy.mock.calls[0][1]?.headers;
      expect(headers).toEqual({ Authorization: `Bearer ${EPHEMERAL_TOKEN}` });
      expect(JSON.stringify(headers)).not.toContain(UIAM_TOKEN);
      expect(JSON.stringify(headers)).not.toContain(SHARED_SECRET);
      expect(JSON.stringify(headers).toLowerCase()).not.toContain('x-client-authentication');
      expect(JSON.stringify(headers)).not.toContain('sid=session-cookie');
    });

    it.each([
      ['a successful', () => jsonResponse({ items: [{ id: 'a', name: 'secret-project-name' }] })],
      ['a failed', () => jsonResponse({ message: 'secret-project-name' }, 401)],
    ])(
      'never returns or logs credentials, headers or the body of %s response',
      async (_, makeResponse) => {
        fetchSpy.mockResolvedValue(makeResponse());

        const response = await callRoute();

        const exposed = `${JSON.stringify(response.payload)}\n${JSON.stringify(
          response.options.headers ?? {}
        )}\n${getLoggedMessages()}`;
        for (const secret of [
          UIAM_TOKEN,
          EPHEMERAL_TOKEN,
          SHARED_SECRET,
          'sid=session-cookie',
          'secret-project-name',
        ]) {
          expect(exposed).not.toContain(secret);
        }
      }
    );

    it('never logs the error message of a failed request', async () => {
      fetchSpy.mockRejectedValue(new TypeError(`fetch failed for Bearer ${UIAM_TOKEN}`));

      await callRoute();

      expect(getLoggedMessages()).not.toContain(UIAM_TOKEN);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringMatching(/^Cloud projects API request failed \(network\) after \d+ ms$/)
      );
    });
  });
});

describe('resolveProjectsApiUrl', () => {
  it('derives the API URL from the Cloud base URL', () => {
    expect(resolveProjectsApiUrl({ baseUrl: 'https://cloud.elastic.co' })).toBe(
      'https://cloud.elastic.co/api/v1'
    );
    expect(resolveProjectsApiUrl({ baseUrl: 'https://cloud.elastic.co/' })).toBe(
      'https://cloud.elastic.co/api/v1'
    );
  });

  it('prefers the explicit API URL and strips trailing slashes', () => {
    expect(
      resolveProjectsApiUrl({
        apiUrl: 'https://api.elastic-cloud.com/api/v1/',
        baseUrl: 'https://cloud.elastic.co',
      })
    ).toBe('https://api.elastic-cloud.com/api/v1');
  });

  it('returns undefined when neither URL is configured', () => {
    expect(resolveProjectsApiUrl({})).toBeUndefined();
  });
});
