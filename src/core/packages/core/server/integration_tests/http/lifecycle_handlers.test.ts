/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import supertest from 'supertest';
import { kibanaPackageJson } from '@kbn/repo-info';
import type { IRouter, RouteRegistrar } from '@kbn/core-http-server';
import { contextServiceMock } from '@kbn/core-http-server-internal/context.mocks';
import { createConfigService } from '@kbn/core-http-server-internal/test_helpers';
import { docLinksServiceMock } from '@kbn/core-doc-links-server/mocks';
import type { HttpService, HttpServerSetup } from '@kbn/core-http-server-internal';
import {
  createProvenanceTelemetryPostAuthHandler,
  PROVENANCE_TELEMETRY_COUNTER_TYPE,
} from '@kbn/core-http-server-internal';
import { executionContextServiceMock } from '@kbn/core-execution-context-server/mocks';
import { userActivityServiceMock } from '@kbn/core-user-activity-server/mocks';
import { schema } from '@kbn/config-schema';
import type { IConfigServiceMock } from '@kbn/config-mocks';
import type { Logger } from '@kbn/logging';
import { loggerMock } from '@kbn/logging-mocks';
import { KIBANA_BUILD_NR_HEADER } from '@kbn/core-http-common';
import { createInternalHttpService } from '../utilities';

const actualVersion = kibanaPackageJson.version;
const versionHeader = 'kbn-version';
const xsrfHeader = 'kbn-xsrf';
const nameHeader = 'kbn-name';
const allowlistedTestPath = '/xsrf/test/route/whitelisted';
const xsrfDisabledTestPath = '/xsrf/test/route/disabled';
const kibanaName = 'my-kibana-name';
const internalOriginHeader = 'x-elastic-internal-origin';
const internalProductQueryParam = 'elasticInternalOrigin';
const destructiveMethods = ['POST', 'PUT', 'DELETE'] as const;
const setupDeps = {
  context: contextServiceMock.createSetupContract(),
  executionContext: executionContextServiceMock.createInternalSetupContract(),
  userActivity: userActivityServiceMock.createInternalSetupContract(),
};

const testConfig: Parameters<typeof createConfigService>[0] = {
  server: {
    name: kibanaName,
    securityResponseHeaders: {
      // reflects default config, except for permissionsPolicy, which is disabled here so these
      // tests do not have to restate the whole policy. See the suite at the end of this file for
      // coverage of the generated header.
      strictTransportSecurity: null,
      xContentTypeOptions: 'nosniff',
      referrerPolicy: 'strict-origin-when-cross-origin',
      permissionsPolicy: null,
      crossOriginOpenerPolicy: 'same-origin',
    },
    customResponseHeaders: {
      'some-header': 'some-value',
      'referrer-policy': 'strict-origin', // overrides a header that is defined by securityResponseHeaders
    },
    xsrf: {
      disableProtection: false,
      allowlist: [allowlistedTestPath],
      allowedSchemes: [],
    },
    restrictInternalApis: false,
  },
};

describe('core lifecycle handlers', () => {
  let server: HttpService;
  let innerServer: HttpServerSetup['server'];
  let router: IRouter;
  let logger: jest.Mocked<Logger>;

  beforeEach(async () => {
    const configService = createConfigService(testConfig);
    logger = loggerMock.create();
    server = createInternalHttpService({ configService, logger });
    await server.preboot({
      context: contextServiceMock.createPrebootContract(),
      docLinks: docLinksServiceMock.createSetupContract(),
    });
    const serverSetup = await server.setup(setupDeps);
    router = serverSetup.createRouter('/');
    innerServer = serverSetup.server;
  });

  afterEach(async () => {
    await server.stop();
  });

  describe('versionCheck post-auth handler', () => {
    const testRoute = '/version_check/test/route';

    beforeEach(async () => {
      router.get(
        { path: testRoute, validate: false, security: { authz: { enabled: false, reason: '' } } },
        (context, req, res) => {
          return res.ok({ body: 'ok' });
        }
      );
      await server.start();
    });

    it('accepts requests with the correct version passed in the version header', async () => {
      await supertest(innerServer.listener)
        .get(testRoute)
        .set(versionHeader, actualVersion)
        .expect(200, 'ok');
    });

    it('accepts requests that do not include a version header', async () => {
      await supertest(innerServer.listener).get(testRoute).expect(200, 'ok');
    });

    it('rejects requests with an incorrect version passed in the version header', async () => {
      await supertest(innerServer.listener)
        .get(testRoute)
        .set(versionHeader, 'invalid-version')
        .expect(400, /Browser client is out of date/);
    });

    it('does not log a warning message about the build mismatch', async () => {
      await supertest(innerServer.listener)
        .get(testRoute)
        .set(versionHeader, 'invalid-version')
        .expect(400, /Browser client is out of date/);
      expect(logger.warn).not.toHaveBeenCalled();
    });
  });

  describe('customHeaders pre-response handler', () => {
    const testRoute = '/custom_headers/test/route';
    const testErrorRoute = '/custom_headers/test/error_route';

    const expectedHeaders = {
      [nameHeader]: kibanaName,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'strict-origin',
      'some-header': 'some-value',
    };

    beforeEach(async () => {
      router.get(
        { path: testRoute, validate: false, security: { authz: { enabled: false, reason: '' } } },
        (context, req, res) => {
          return res.ok({ body: 'ok' });
        }
      );
      router.get(
        {
          path: testErrorRoute,
          validate: false,
          security: { authz: { enabled: false, reason: '' } },
        },
        (context, req, res) => {
          return res.badRequest({ body: 'bad request' });
        }
      );
      await server.start();
    });

    it('adds the expected headers in case of success', async () => {
      const result = await supertest(innerServer.listener).get(testRoute).expect(200, 'ok');
      const headers = result.header as Record<string, string>;
      expect(headers).toEqual(expect.objectContaining(expectedHeaders));
    });

    it('adds the expected headers in case of error', async () => {
      const result = await supertest(innerServer.listener).get(testErrorRoute).expect(400);
      const headers = result.header as Record<string, string>;
      expect(headers).toEqual(expect.objectContaining(expectedHeaders));
    });
  });

  describe('xsrf post-auth handler', () => {
    const testPath = '/xsrf/test/route';
    const nonDestructiveMethods = ['GET', 'HEAD'];

    const getSupertest = (method: string, path: string): supertest.Test => {
      return (supertest(innerServer.listener) as any)[method.toLowerCase()](path) as supertest.Test;
    };

    beforeEach(async () => {
      router.get(
        { path: testPath, validate: false, security: { authz: { enabled: false, reason: '' } } },
        (context, req, res) => {
          return res.ok({ body: 'ok' });
        }
      );

      destructiveMethods.forEach((method) => {
        ((router as any)[method.toLowerCase()] as RouteRegistrar<any, any>)<any, any, any>(
          { path: testPath, validate: false, security: { authz: { enabled: false, reason: '' } } },
          (context, req, res) => {
            return res.ok({ body: 'ok' });
          }
        );
        ((router as any)[method.toLowerCase()] as RouteRegistrar<any, any>)<any, any, any>(
          {
            path: allowlistedTestPath,
            validate: false,
            security: { authz: { enabled: false, reason: '' } },
          },
          (context, req, res) => {
            return res.ok({ body: 'ok' });
          }
        );
        ((router as any)[method.toLowerCase()] as RouteRegistrar<any, any>)<any, any, any>(
          {
            path: xsrfDisabledTestPath,
            validate: false,
            security: { authz: { enabled: false, reason: '' } },
            options: { xsrfRequired: false },
          },
          (context, req, res) => {
            return res.ok({ body: 'ok' });
          }
        );
      });

      await server.start();
    });

    nonDestructiveMethods.forEach((method) => {
      describe(`When using non-destructive ${method} method`, () => {
        it('accepts requests without a token', async () => {
          await getSupertest(method.toLowerCase(), testPath).expect(
            200,
            method === 'HEAD' ? undefined : 'ok'
          );
        });

        it('accepts requests with the xsrf header', async () => {
          await getSupertest(method.toLowerCase(), testPath)
            .set(xsrfHeader, 'anything')
            .expect(200, method === 'HEAD' ? undefined : 'ok');
        });
      });
    });

    destructiveMethods.forEach((method) => {
      describe(`When using destructive ${method} method`, () => {
        it('accepts requests with the xsrf header', async () => {
          await getSupertest(method.toLowerCase(), testPath)
            .set(xsrfHeader, 'anything')
            .expect(200, 'ok');
        });

        it('accepts requests with the version header', async () => {
          await getSupertest(method.toLowerCase(), testPath)
            .set(versionHeader, actualVersion)
            .expect(200, 'ok');
        });

        it('rejects requests without either an xsrf or version header', async () => {
          await getSupertest(method.toLowerCase(), testPath).expect(400, {
            statusCode: 400,
            error: 'Bad Request',
            message: 'Request must contain a kbn-xsrf header.',
          });
        });

        it('accepts whitelisted requests without either an xsrf or version header', async () => {
          await getSupertest(method.toLowerCase(), allowlistedTestPath).expect(200, 'ok');
        });

        it('accepts requests on a route with disabled xsrf protection', async () => {
          await getSupertest(method.toLowerCase(), xsrfDisabledTestPath).expect(200, 'ok');
        });
      });
    });
  });

  describe('provenance telemetry post-auth handler (dry-run)', () => {
    const testPath = '/provenance/test/route';
    const publicTestPath = '/provenance/test/route_public';
    const browserUserAgent =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
    const incrementCounter = jest.fn();

    beforeEach(async () => {
      await server?.stop();
      incrementCounter.mockReset();
      const configService = createConfigService(testConfig);
      server = createInternalHttpService({ configService });
      await server.preboot({
        context: contextServiceMock.createPrebootContract(),
        docLinks: docLinksServiceMock.createSetupContract(),
      });
      const serverSetup = await server.setup(setupDeps);
      router = serverSetup.createRouter('/');
      innerServer = serverSetup.server;

      serverSetup.registerOnPostAuth(
        createProvenanceTelemetryPostAuthHandler(
          () => ({ xsrf: testConfig.server!.xsrf as any }),
          incrementCounter
        )
      );

      router.post(
        { path: testPath, validate: false, security: { authz: { enabled: false, reason: '' } } },
        (context, req, res) => res.ok({ body: 'ok' })
      );
      router.post(
        {
          path: allowlistedTestPath,
          validate: false,
          security: { authz: { enabled: false, reason: '' } },
        },
        (context, req, res) => res.ok({ body: 'ok' })
      );
      router.get(
        { path: testPath, validate: false, security: { authz: { enabled: false, reason: '' } } },
        (context, req, res) => res.ok({ body: 'ok' })
      );
      router.post(
        {
          path: publicTestPath,
          validate: false,
          security: { authz: { enabled: false, reason: '' } },
          options: { access: 'public' },
        },
        (context, req, res) => res.ok({ body: 'ok' })
      );

      await server.start();
    });

    it('counts a state-changing request without altering the response', async () => {
      await supertest(innerServer.listener)
        .post(testPath)
        .set(xsrfHeader, 'anything')
        .set('user-agent', 'curl/8.1.2')
        .expect(200, 'ok');

      const counterNames = incrementCounter.mock.calls.map(([params]) => params.counterName);
      expect(counterNames).toEqual([
        'sec_fetch_site:absent',
        'sec_fetch_mode:absent',
        'origin:absent',
        'user_agent:non_browser',
        'provenance_decision:would_allow',
        'method:post',
        'route_access:internal',
      ]);
      expect(incrementCounter).toHaveBeenCalledWith(
        expect.objectContaining({ counterType: PROVENANCE_TELEMETRY_COUNTER_TYPE })
      );
    });

    it('never blocks a request that would be rejected under the proposed provenance model', async () => {
      await supertest(innerServer.listener)
        .post(testPath)
        .set(xsrfHeader, 'anything')
        .set('sec-fetch-site', 'cross-site')
        .expect(200, 'ok');

      const counterNames = incrementCounter.mock.calls.map(([params]) => params.counterName);
      expect(counterNames).toContain('provenance_decision:would_block');
    });

    it('does not count allowlisted paths', async () => {
      await supertest(innerServer.listener).post(allowlistedTestPath).expect(200, 'ok');
      expect(incrementCounter).not.toHaveBeenCalled();
    });

    it('does not count safe methods', async () => {
      await supertest(innerServer.listener).get(testPath).expect(200, 'ok');
      expect(incrementCounter).not.toHaveBeenCalled();
    });

    it('flags the gap for a browser user agent missing provenance headers', async () => {
      await supertest(innerServer.listener)
        .post(testPath)
        .set(xsrfHeader, 'anything')
        .set('user-agent', browserUserAgent)
        .expect(200, 'ok');

      const counterNames = incrementCounter.mock.calls.map(([params]) => params.counterName);
      expect(counterNames).toEqual(
        expect.arrayContaining([
          'sec_fetch_mode:absent',
          'user_agent:browser',
          'gap:browser_missing_provenance',
        ])
      );
    });

    it('buckets a present Sec-Fetch-Mode value', async () => {
      await supertest(innerServer.listener)
        .post(testPath)
        .set(xsrfHeader, 'anything')
        .set('sec-fetch-mode', 'cors')
        .expect(200, 'ok');

      const counterNames = incrementCounter.mock.calls.map(([params]) => params.counterName);
      expect(counterNames).toContain('sec_fetch_mode:cors');
    });

    it('records public route access', async () => {
      await supertest(innerServer.listener)
        .post(publicTestPath)
        .set(xsrfHeader, 'anything')
        .expect(200, 'ok');

      const counterNames = incrementCounter.mock.calls.map(([params]) => params.counterName);
      expect(counterNames).toContain('route_access:public');
    });
  });

  describe('restrictInternalRoutes post-auth handler', () => {
    const testInternalRoute = '/restrict_internal_routes/test/route_internal';
    const testPublicRoute = '/restrict_internal_routes/test/route_public';

    beforeEach(async () => {
      await server?.stop();
      const configService = createConfigService({
        server: {
          ...testConfig.server,
          restrictInternalApis: true,
        },
      });
      server = createInternalHttpService({ configService });
      await server.preboot({
        context: contextServiceMock.createPrebootContract(),
        docLinks: docLinksServiceMock.createSetupContract(),
      });
      const serverSetup = await server.setup(setupDeps);
      router = serverSetup.createRouter('/');
      innerServer = serverSetup.server;
      router.get(
        {
          path: testInternalRoute,
          security: { authz: { enabled: false, reason: '' } },
          validate: { query: schema.object({ myValue: schema.string() }) },
          options: { access: 'internal' },
        },
        (context, req, res) => {
          return res.ok({ body: 'ok()' });
        }
      );
      router.get(
        {
          path: testPublicRoute,
          security: { authz: { enabled: false, reason: '' } },
          validate: { query: schema.object({ myValue: schema.string() }) },
          options: { access: 'public' },
        },
        (context, req, res) => {
          return res.ok({ body: 'ok()' });
        }
      );
      await server.start();
    });

    it('rejects requests to internal routes without special values', async () => {
      await supertest(innerServer.listener)
        .get(testInternalRoute)
        .query({ myValue: 'test' })
        .expect(400);
    });

    it('accepts requests with the internal origin header to internal routes', async () => {
      await supertest(innerServer.listener)
        .get(testInternalRoute)
        .set(internalOriginHeader, 'anything')
        .query({ myValue: 'test' })
        .expect(200, 'ok()');
    });

    it('accepts requests with the internal origin header to public routes', async () => {
      await supertest(innerServer.listener)
        .get(testPublicRoute)
        .set(internalOriginHeader, 'anything')
        .query({ myValue: 'test' })
        .expect(200, 'ok()');
    });

    it('accepts requests with the internal origin query param to internal routes', async () => {
      await supertest(innerServer.listener)
        .get(testInternalRoute)
        .query({ [internalProductQueryParam]: 'anything', myValue: 'test' })
        .expect(200, 'ok()');
    });

    it('accepts requests with the internal origin query param to public routes', async () => {
      await supertest(innerServer.listener)
        .get(testInternalRoute)
        .query({ [internalProductQueryParam]: 'anything', myValue: 'test' })
        .expect(200, 'ok()');
    });
  });
});

describe('xsrf post-auth handler with allowedSchemes (Authorization bypass)', () => {
  const testPath = '/xsrf/allowed_schemes/test/route';
  const schemeHeader = 'x-test-auth-scheme';

  let server: HttpService;
  let innerServer: HttpServerSetup['server'];

  const bootServer = async (allowedSchemes: Array<'apikey' | 'bearer'>) => {
    const configService = createConfigService({
      server: {
        ...testConfig.server,
        xsrf: {
          disableProtection: false,
          allowlist: [],
          allowedSchemes,
        },
      },
    });
    server = createInternalHttpService({ configService });
    await server.preboot({
      context: contextServiceMock.createPrebootContract(),
      docLinks: docLinksServiceMock.createSetupContract(),
    });
    const serverSetup = await server.setup(setupDeps);
    const { registerAuth } = serverSetup;
    registerAuth((req, res, toolkit) => {
      const scheme = req.headers[schemeHeader] as string | undefined;
      if (scheme == null) {
        // Authenticated request with no HTTP auth scheme (e.g. session/cookie auth).
        return toolkit.authenticated({ state: { http_authentication_scheme: null } });
      }
      return toolkit.authenticated({ state: { http_authentication_scheme: scheme } });
    });
    const router = serverSetup.createRouter('/');
    router.post(
      { path: testPath, validate: false, security: { authz: { enabled: false, reason: '' } } },
      (context, req, res) => res.ok({ body: 'ok' })
    );
    router.put(
      { path: testPath, validate: false, security: { authz: { enabled: false, reason: '' } } },
      (context, req, res) => res.ok({ body: 'ok' })
    );
    router.delete(
      { path: testPath, validate: false, security: { authz: { enabled: false, reason: '' } } },
      (context, req, res) => res.ok({ body: 'ok' })
    );
    innerServer = serverSetup.server;
    await server.start();
  };

  afterEach(async () => {
    await server.stop();
  });

  const getSupertest = (
    method: (typeof destructiveMethods)[number],
    path: string
  ): supertest.Test =>
    (supertest(innerServer.listener) as any)[method.toLowerCase()](path) as supertest.Test;

  // These integration tests exercise only the seam between the real registerAuth →
  // toolkit.authenticated({ state }) → getAuthState pipeline and the xsrf handler. The full
  // allow/deny decision matrix (scheme and config permutations) is already covered exhaustively
  // by the mocked-getAuthState unit tests in lifecycle_handlers.test.ts.

  it('rejects a POST with basic scheme even when apikey and bearer are allowed', async () => {
    await bootServer(['apikey', 'bearer']);
    await getSupertest('POST', testPath).set(schemeHeader, 'basic').expect(400, {
      statusCode: 400,
      error: 'Bad Request',
      message: 'Request must contain a kbn-xsrf header.',
    });
  });

  it.each(destructiveMethods)(
    'accepts a %s with an allowed scheme and no kbn-xsrf (confirms every destructive method routes through the handler)',
    async (method) => {
      await bootServer(['apikey', 'bearer']);
      await getSupertest(method, testPath).set(schemeHeader, 'apikey').expect(200, 'ok');
    }
  );
});

describe('core lifecycle handlers with restrict internal routes enforced', () => {
  let server: HttpService;
  let innerServer: HttpServerSetup['server'];
  let router: IRouter;
  let logger: jest.Mocked<Logger>;

  beforeEach(async () => {
    logger = loggerMock.create();
    const configService = createConfigService({ server: { restrictInternalApis: true } });
    server = createInternalHttpService({ configService, logger });

    await server.preboot({
      context: contextServiceMock.createPrebootContract(),
      docLinks: docLinksServiceMock.createSetupContract(),
    });
    const serverSetup = await server.setup(setupDeps);
    router = serverSetup.createRouter('/');
    innerServer = serverSetup.server;
  });

  afterEach(async () => {
    await server.stop();
  });

  describe('restrictInternalRoutes postauth handler', () => {
    const testInternalRoute = '/restrict_internal_routes/test/route_internal';
    const testPublicRoute = '/restrict_internal_routes/test/route_public';
    beforeEach(async () => {
      router.get(
        {
          path: testInternalRoute,
          validate: false,
          security: { authz: { enabled: false, reason: '' } },
          options: { access: 'internal' },
        },
        (context, req, res) => {
          return res.ok({ body: 'ok()' });
        }
      );
      router.get(
        {
          path: testPublicRoute,
          validate: false,
          security: { authz: { enabled: false, reason: '' } },
          options: { access: 'public' },
        },
        (context, req, res) => {
          return res.ok({ body: 'ok()' });
        }
      );
      await server.start();
    });

    it('rejects requests without the internal product header to internal routes', async () => {
      const result = await supertest(innerServer.listener).get(testInternalRoute).expect(400);
      expect(result.body.error).toBe('Bad Request');
      expect(logger.warn).toHaveBeenCalledTimes(0);
      expect(logger.error).toHaveBeenCalledTimes(1);
    });

    it('accepts requests with the internal product header to internal routes', async () => {
      await supertest(innerServer.listener)
        .get(testInternalRoute)
        .set(internalOriginHeader, 'anything')
        .expect(200, 'ok()');
      expect(logger.warn).toHaveBeenCalledTimes(0);
      expect(logger.error).toHaveBeenCalledTimes(0);
    });
  });
});

describe('core lifecycle handlers with no strict client version check', () => {
  const testRouteGood = '/no_version_check/test/ok';
  const testRouteBad = '/no_version_check/test/nok';
  let server: HttpService;
  let innerServer: HttpServerSetup['server'];
  let router: IRouter;
  let configService: IConfigServiceMock;
  let logger: jest.Mocked<Logger>;

  beforeEach(async () => {
    logger = loggerMock.create();
    configService = createConfigService({
      server: {
        versioned: {
          strictClientVersionCheck: false,
          versionResolution: 'newest',
          useVersionResolutionStrategyForInternalPaths: [],
        },
      },
    });
    server = createInternalHttpService({ configService, logger, buildNum: 1234 });
    await server.preboot({
      context: contextServiceMock.createPrebootContract(),
      docLinks: docLinksServiceMock.createSetupContract(),
    });
    const serverSetup = await server.setup(setupDeps);
    router = serverSetup.createRouter('/');
    router.get(
      { path: testRouteGood, validate: false, security: { authz: { enabled: false, reason: '' } } },
      (context, req, res) => {
        return res.ok({ body: 'ok' });
      }
    );
    router.get(
      { path: testRouteBad, validate: false, security: { authz: { enabled: false, reason: '' } } },
      (context, req, res) => {
        return res.custom({ body: 'nok', statusCode: 500 });
      }
    );
    innerServer = serverSetup.server;
    await server.start();
  });

  afterEach(async () => {
    await server.stop();
  });

  it('accepts requests that do not include a version header', async () => {
    await supertest(innerServer.listener).get(testRouteGood).expect(200, 'ok');
  });

  it('accepts requests with any version passed in the version header', async () => {
    await supertest(innerServer.listener)
      .get(testRouteGood)
      .set(versionHeader, 'what-have-you')
      .expect(200, 'ok');
  });

  it('logs a warning when a client build number is newer', async () => {
    await supertest(innerServer.listener)
      .get(testRouteBad)
      .set(KIBANA_BUILD_NR_HEADER, '12345')
      .expect(500, /nok/);

    expect(logger.warn).toHaveBeenCalledTimes(2);
    const message = logger.warn.mock.calls[1][0];
    expect(message).toMatch(
      /^Client build \(12345\) is newer than this Kibana server build \(1234\)/
    );
  });
  it('logs a warning when a client build number is older', async () => {
    await supertest(innerServer.listener)
      .get(testRouteBad)
      .set(KIBANA_BUILD_NR_HEADER, '123')
      .expect(500, /nok/);

    expect(logger.warn).toHaveBeenCalledTimes(2);
    const message = logger.warn.mock.calls[1][0];
    expect(message).toMatch(
      /^Client build \(123\) is older than this Kibana server build \(1234\)/
    );
  });
});

describe('Permissions-Policy header', () => {
  const testRoute = '/permissions_policy/test/route';
  const defaultPolicy =
    'camera=(), display-capture=(), fullscreen=(self "https://play.vidyard.com"), geolocation=(self), microphone=(), web-share=()';

  let server: HttpService;
  let innerServer: HttpServerSetup['server'];

  const startServer = async (config: Parameters<typeof createConfigService>[0]) => {
    server = createInternalHttpService({
      configService: createConfigService(config),
      logger: loggerMock.create(),
    });
    await server.preboot({
      context: contextServiceMock.createPrebootContract(),
      docLinks: docLinksServiceMock.createSetupContract(),
    });
    const serverSetup = await server.setup(setupDeps);
    innerServer = serverSetup.server;
    serverSetup
      .createRouter('/')
      .get(
        { path: testRoute, validate: false, security: { authz: { enabled: false, reason: '' } } },
        (context, req, res) => res.ok({ body: 'ok' })
      );
    await server.start();
  };

  afterEach(async () => {
    await server.stop();
  });

  it('sends the built-in policy when nothing is configured', async () => {
    await startServer({ server: { securityResponseHeaders: {} } });
    const { header } = await supertest(innerServer.listener).get(testRoute).expect(200);
    expect(header['permissions-policy']).toEqual(defaultPolicy);
  });

  it('adds per-directive configuration to the built-in policy', async () => {
    await startServer({
      server: { securityResponseHeaders: {} },
      permissionsPolicy: { camera: ['self', 'https://example.com'] },
    });
    const { header } = await supertest(innerServer.listener).get(testRoute).expect(200);
    expect(header['permissions-policy']).toEqual(
      'camera=(self "https://example.com"), display-capture=(), fullscreen=(self "https://play.vidyard.com"), geolocation=(self), microphone=(), web-share=()'
    );
  });

  it('attaches the report-to parameter to every directive', async () => {
    await startServer({
      server: { securityResponseHeaders: {} },
      permissionsPolicy: { report_to: ['violations-endpoint'] },
    });
    const { header } = await supertest(innerServer.listener).get(testRoute).expect(200);
    expect(header['permissions-policy']).toEqual(
      defaultPolicy
        .split(', ')
        .map((directive) => `${directive};report-to=violations-endpoint`)
        .join(', ')
    );
  });

  it('uses the deprecated wholesale policy verbatim when it is set', async () => {
    await startServer({
      server: { securityResponseHeaders: { permissionsPolicy: 'microphone=()' } },
    });
    const { header } = await supertest(innerServer.listener).get(testRoute).expect(200);
    expect(header['permissions-policy']).toEqual('microphone=()');
  });

  it('sends no header when the deprecated policy is set to null', async () => {
    await startServer({
      server: { securityResponseHeaders: { permissionsPolicy: null } },
    });
    const { header } = await supertest(innerServer.listener).get(testRoute).expect(200);
    expect(header['permissions-policy']).toBeUndefined();
  });

  it('sends no header when permissionsPolicy.enabled is false', async () => {
    await startServer({
      server: { securityResponseHeaders: {} },
      permissionsPolicy: { enabled: false },
    });
    const { header } = await supertest(innerServer.listener).get(testRoute).expect(200);
    expect(header['permissions-policy']).toBeUndefined();
  });

  it('still sends the report-only header when permissionsPolicy.enabled is false', async () => {
    await startServer({
      server: { securityResponseHeaders: {} },
      permissionsPolicy: {
        enabled: false,
        report_to: ['violations-endpoint'],
        report_only: { camera: ['self'] },
      },
    });
    const { header } = await supertest(innerServer.listener).get(testRoute).expect(200);
    expect(header['permissions-policy']).toBeUndefined();
    expect(header['permissions-policy-report-only']).toEqual(
      'camera=(self);report-to=violations-endpoint'
    );
  });

  it('refuses to start when the deprecated policy is combined with a directive', async () => {
    await expect(
      startServer({
        server: { securityResponseHeaders: { permissionsPolicy: 'microphone=()' } },
        permissionsPolicy: { camera: ['self'] },
      })
    ).rejects.toThrow(/cannot be used together with/);
  });
});
