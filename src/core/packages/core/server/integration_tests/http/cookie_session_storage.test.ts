/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import crypto from 'crypto';
import { setTimeout as timer } from 'timers/promises';
import { parse as parseCookie } from 'tough-cookie';
import supertest from 'supertest';
import { Server as HapiServer } from '@hapi/hapi';
import hapiAuthCookie from '@hapi/cookie';
import { duration as momentDuration } from 'moment';
import { REPO_ROOT } from '@kbn/repo-info';
import { ByteSizeValue } from '@kbn/config-schema';
import { Env } from '@kbn/config';
import { getEnvOptions } from '@kbn/config-mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { userActivityServiceMock } from '@kbn/core-user-activity-server-mocks';
import { executionContextServiceMock } from '@kbn/core-execution-context-server-mocks';
import type { CoreContext } from '@kbn/core-base-server-internal';
import { contextServiceMock } from '@kbn/core-http-context-server-mocks';
import { docLinksServiceMock } from '@kbn/core-doc-links-server-mocks';
import { ensureRawRequest } from '@kbn/core-http-router-server-internal';
import { HttpService, createCookieSessionStorageFactory } from '@kbn/core-http-server-internal';
import { httpServerMock, createConfigService } from '@kbn/core-http-server-mocks';

let server: HttpService;

let logger: ReturnType<typeof loggingSystemMock.create>;
let env: Env;
let coreContext: CoreContext;

const configService = createConfigService({
  server: {
    hosts: ['http://1.2.3.4'],
    maxPayload: new ByteSizeValue(1024),
    shutdownTimeout: momentDuration('5s'),
    autoListen: true,
    healthCheck: {
      delay: 2000,
    },
    ssl: {
      verificationMode: 'none',
    } as any,
    compression: { enabled: true, brotli: { enabled: false } as any },
    xsrf: {
      disableProtection: true,
      allowlist: [],
    },
    requestId: {
      allowFromAnyIp: true,
      ipAllowlist: [],
    },
    restrictInternalApis: false,
  } as any,
});
const contextSetup = contextServiceMock.createSetupContract();
const contextPreboot = contextServiceMock.createPrebootContract();

const docLinksPreboot = docLinksServiceMock.createSetupContract();

const setupDeps = {
  context: contextSetup,
  executionContext: executionContextServiceMock.createInternalSetupContract(),
  userActivity: userActivityServiceMock.createInternalSetupContract(),
};

const prebootDeps = {
  context: contextPreboot,
  docLinks: docLinksPreboot,
};

interface User {
  id: string;
  roles?: string[];
}

interface Storage {
  value: User;
  expires: number;
  path: string;
}

function retrieveSessionCookie(cookies: string) {
  const sessionCookie = parseCookie(cookies);
  if (!sessionCookie) {
    throw new Error('session cookie expected to be defined');
  }
  return sessionCookie;
}

const userData = { id: '42' };
const sessionDurationMs = 1000;
const path = '/';
const sessVal = () => ({ value: userData, expires: Date.now() + sessionDurationMs, path });

const cookieOptions = {
  name: 'sid',
  encryptionKey: 'something_at_least_32_characters',
  validate: (session: Storage | Storage[]) => {
    if (Array.isArray(session)) {
      session = session[0];
    }
    const isValid = session.path === path && session.expires > Date.now();
    return { isValid, path: session.path };
  },
  isSecure: false,
  path,
};

describe('Cookie based SessionStorage', () => {
  beforeEach(async () => {
    logger = loggingSystemMock.create();
    env = Env.createDefault(REPO_ROOT, getEnvOptions());

    coreContext = { coreId: Symbol(), env, logger, configService: configService as any };
    server = new HttpService(coreContext);
  });

  afterEach(async () => {
    await server.stop();
  });

  describe('#set()', () => {
    it('Should write to session storage & set cookies', async () => {
      await server.preboot(prebootDeps);
      const { server: innerServer, createRouter } = await server.setup(setupDeps);
      const router = createRouter('');

      router.get(
        { path, validate: false, security: { authz: { enabled: false, reason: '' } } },
        (context, req, res) => {
          const sessionStorage = factory.asScoped(req);
          sessionStorage.set(sessVal());
          return res.ok({});
        }
      );

      const factory = await createCookieSessionStorageFactory(
        logger.get(),
        innerServer,
        cookieOptions,
        true
      );
      await server.start();

      const response = await supertest(innerServer.listener).get('/').expect(200);

      const cookies = response.get('set-cookie')!;
      expect(cookies).toBeDefined();
      expect(cookies).toHaveLength(1);

      const sessionCookie = retrieveSessionCookie(cookies[0]);
      expect(sessionCookie).toBeDefined();
      expect(sessionCookie.key).toBe('sid');
      expect(sessionCookie.value).toBeDefined();
      expect(sessionCookie.path).toBe('/');
      expect(sessionCookie.httpOnly).toBe(true);
    });
  });

  describe('#get()', () => {
    it('reads from session storage', async () => {
      await server.preboot(prebootDeps);
      const { server: innerServer, createRouter } = await server.setup(setupDeps);
      const router = createRouter('');

      router.get(
        { path: '/', validate: false, security: { authz: { enabled: false, reason: '' } } },
        async (context, req, res) => {
          const sessionStorage = factory.asScoped(req);
          const sessionValue = await sessionStorage.get();
          if (!sessionValue) {
            sessionStorage.set(sessVal());
            return res.ok();
          }
          return res.ok({ body: { value: sessionValue.value } });
        }
      );

      const factory = await createCookieSessionStorageFactory(
        logger.get(),
        innerServer,
        cookieOptions,
        true
      );
      await server.start();

      const response = await supertest(innerServer.listener).get('/').expect(200);

      const cookies = response.get('set-cookie')!;
      expect(cookies).toBeDefined();
      expect(cookies).toHaveLength(1);

      const sessionCookie = retrieveSessionCookie(cookies[0]);

      await supertest(innerServer.listener)
        .get('/')
        .set('Cookie', `${sessionCookie.key}=${sessionCookie.value}`)
        .expect(200, { value: userData });
    });

    it('seals new cookies with the derived keys and without PBKDF2', async () => {
      await server.preboot(prebootDeps);
      const { server: innerServer, createRouter } = await server.setup(setupDeps);
      const router = createRouter('');

      router.get(
        { path: '/', validate: false, security: { authz: { enabled: false, reason: '' } } },
        async (context, req, res) => {
          const sessionStorage = factory.asScoped(req);
          const sessionValue = await sessionStorage.get();
          if (!sessionValue) {
            sessionStorage.set(sessVal());
            return res.ok();
          }
          return res.ok({ body: { value: sessionValue.value } });
        }
      );

      const factory = await createCookieSessionStorageFactory(
        logger.get(),
        innerServer,
        cookieOptions,
        true
      );
      await server.start();

      const pbkdf2Spy = jest.spyOn(crypto, 'pbkdf2');
      try {
        const response = await supertest(innerServer.listener).get('/').expect(200);
        const sessionCookie = retrieveSessionCookie(response.get('set-cookie')![0]);

        // iron's sealed format: prefix*password-id*salt*iv*encrypted*expiration*hmac-salt*hmac
        const [, passwordId, encryptionSalt] = sessionCookie.value.split('*');
        expect(passwordId).toBe('v2');
        expect(encryptionSalt).toBe('');

        await supertest(innerServer.listener)
          .get('/')
          .set('Cookie', `${sessionCookie.key}=${sessionCookie.value}`)
          .expect(200, { value: userData });

        expect(pbkdf2Spy).not.toHaveBeenCalled();
      } finally {
        pbkdf2Spy.mockRestore();
      }
    });

    it('reads cookies sealed by earlier versions', async () => {
      // Seal a cookie the way earlier Kibana versions did: the encryptionKey string as the iron
      // password, with the same iron options.
      const legacyServer = new HapiServer();
      await legacyServer.register({ plugin: hapiAuthCookie });
      legacyServer.auth.strategy('legacy-cookie', 'cookie', {
        cookie: {
          name: cookieOptions.name,
          password: cookieOptions.encryptionKey,
          isSecure: false,
          path,
          iron: {
            encryption: {
              saltBits: 256,
              algorithm: 'aes-256-cbc',
              iterations: 1000,
              minPasswordlength: 32,
            },
            integrity: {
              saltBits: 256,
              algorithm: 'sha256',
              iterations: 1000,
              minPasswordlength: 32,
            },
          },
        },
      });
      legacyServer.route({
        method: 'GET',
        path: '/',
        options: { auth: false },
        handler: (request) => {
          request.cookieAuth.set(sessVal());
          return 'ok';
        },
      });
      const legacyResponse = await legacyServer.inject('/');
      const legacyCookie = retrieveSessionCookie(
        ([] as string[]).concat(legacyResponse.headers['set-cookie']!)[0]
      );
      expect(legacyCookie.value.split('*')[1]).toBe('');

      await server.preboot(prebootDeps);
      const { server: innerServer, createRouter } = await server.setup(setupDeps);
      const router = createRouter('');

      router.get(
        { path: '/', validate: false, security: { authz: { enabled: false, reason: '' } } },
        async (context, req, res) => {
          const sessionValue = await factory.asScoped(req).get();
          return res.ok({ body: { value: sessionValue ? sessionValue.value : null } });
        }
      );

      const factory = await createCookieSessionStorageFactory(
        logger.get(),
        innerServer,
        cookieOptions,
        true
      );
      await server.start();

      await supertest(innerServer.listener)
        .get('/')
        .set('Cookie', `${legacyCookie.key}=${legacyCookie.value}`)
        .expect(200, { value: userData });
    });

    it('returns null for empty session', async () => {
      await server.preboot(prebootDeps);
      const { server: innerServer, createRouter } = await server.setup(setupDeps);

      const router = createRouter('');
      router.get(
        { path: '/', validate: false, security: { authz: { enabled: false, reason: '' } } },
        async (context, req, res) => {
          const sessionStorage = factory.asScoped(req);
          const sessionValue = await sessionStorage.get();
          return res.ok({ body: { value: sessionValue } });
        }
      );

      const factory = await createCookieSessionStorageFactory(
        logger.get(),
        innerServer,
        cookieOptions,
        true
      );
      await server.start();

      const response = await supertest(innerServer.listener).get('/').expect(200, { value: null });

      const cookies = response.get('set-cookie')!;
      expect(cookies).not.toBeDefined();
    });

    it('returns null for invalid session (expired) & clean cookies', async () => {
      await server.preboot(prebootDeps);
      const { server: innerServer, createRouter } = await server.setup(setupDeps);

      const router = createRouter('');

      let setOnce = false;
      router.get(
        { path: '/', validate: false, security: { authz: { enabled: false, reason: '' } } },
        async (context, req, res) => {
          const sessionStorage = factory.asScoped(req);
          if (!setOnce) {
            setOnce = true;
            sessionStorage.set(sessVal());
            return res.ok({ body: { value: userData } });
          }
          const sessionValue = await sessionStorage.get();
          return res.ok({ body: { value: sessionValue } });
        }
      );

      const factory = await createCookieSessionStorageFactory(
        logger.get(),
        innerServer,
        cookieOptions,
        true
      );
      await server.start();

      const response = await supertest(innerServer.listener)
        .get('/')
        .expect(200, { value: userData });

      const cookies = response.get('set-cookie')!;
      expect(cookies).toBeDefined();

      await timer(sessionDurationMs);

      const sessionCookie = retrieveSessionCookie(cookies[0]);
      const response2 = await supertest(innerServer.listener)
        .get('/')
        .set('Cookie', `${sessionCookie.key}=${sessionCookie.value}`)
        .expect(200, { value: null });

      const cookies2 = response2.get('set-cookie');
      expect(cookies2).toEqual([
        'sid=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Path=/',
      ]);
    });

    it('returns null for invalid session (incorrect path) & clean cookies accurately', async () => {
      await server.preboot(prebootDeps);
      const { server: innerServer, createRouter } = await server.setup(setupDeps);

      const router = createRouter('');

      let setOnce = false;
      router.get(
        { path: '/', validate: false, security: { authz: { enabled: false, reason: '' } } },
        async (context, req, res) => {
          const sessionStorage = factory.asScoped(req);
          if (!setOnce) {
            setOnce = true;
            sessionStorage.set({ ...sessVal(), path: '/foo' });
            return res.ok({ body: { value: userData } });
          }
          const sessionValue = await sessionStorage.get();
          return res.ok({ body: { value: sessionValue } });
        }
      );

      const factory = await createCookieSessionStorageFactory(
        logger.get(),
        innerServer,
        cookieOptions,
        true
      );
      await server.start();

      const response = await supertest(innerServer.listener)
        .get('/')
        .expect(200, { value: userData });

      const cookies = response.get('set-cookie')!;
      expect(cookies).toBeDefined();

      const sessionCookie = retrieveSessionCookie(cookies[0]);
      const response2 = await supertest(innerServer.listener)
        .get('/')
        .set('Cookie', `${sessionCookie.key}=${sessionCookie.value}`)
        .expect(200, { value: null });

      const cookies2 = response2.get('set-cookie');
      expect(cookies2).toEqual([
        'sid=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Path=/foo',
      ]);
    });

    // use mocks to simplify test setup
    it('returns null if multiple session cookies are detected.', async () => {
      const mockServer = {
        register: jest.fn(),
        auth: {
          strategy: jest.fn(),
          test: jest.fn(() => ({
            credentials: ['foo', 'bar'],
          })),
        },
      };

      const mockRequest = httpServerMock.createKibanaRequest();

      const factory = await createCookieSessionStorageFactory(
        logger.get(),
        mockServer as any,
        cookieOptions,
        true
      );

      expect(mockServer.register).toHaveBeenCalledTimes(1);
      expect(mockServer.auth.strategy).toHaveBeenCalledTimes(1);

      const session = await factory.asScoped(mockRequest).get();
      expect(session).toBe(null);

      expect(mockServer.auth.test).toHaveBeenCalledTimes(1);
      expect(mockServer.auth.test).toHaveBeenCalledWith(
        'security-cookie',
        ensureRawRequest(mockRequest)
      );

      expect(loggingSystemMock.collect(logger).warn).toEqual([
        ['Found multiple auth sessions. Found:[2] sessions. Checking equality...'],
      ]);

      expect(loggingSystemMock.collect(logger).error).toEqual([
        ['Found multiple auth sessions. Found:[2] unequal sessions'],
      ]);
    });

    it('returns sessions if multiple session cookies are detected and are equal.', async () => {
      const mockServer = {
        register: jest.fn(),
        auth: {
          strategy: jest.fn(),
          test: jest.fn(() => ({
            credentials: ['foo', 'foo'],
          })),
        },
      };

      const mockRequest = httpServerMock.createKibanaRequest();

      const factory = await createCookieSessionStorageFactory(
        logger.get(),
        mockServer as any,
        cookieOptions,
        true
      );

      expect(mockServer.register).toHaveBeenCalledTimes(1);
      expect(mockServer.auth.strategy).toHaveBeenCalledTimes(1);

      const session = await factory.asScoped(mockRequest).get();
      expect(session).toBe('foo');

      expect(mockServer.auth.test).toHaveBeenCalledTimes(1);
      expect(mockServer.auth.test).toHaveBeenCalledWith(
        'security-cookie',
        ensureRawRequest(mockRequest)
      );

      expect(loggingSystemMock.collect(logger).warn).toEqual([
        ['Found multiple auth sessions. Found:[2] sessions. Checking equality...'],
      ]);
      expect(loggingSystemMock.collect(logger).error).toEqual([
        ['Found multiple auth sessions. Found:[2] equal sessions'],
      ]);
    });

    it('returns session if single session cookie is in an array.', async () => {
      const mockServer = {
        register: jest.fn(),
        auth: {
          strategy: jest.fn(),
          test: jest.fn(() => ({
            credentials: ['foo'],
          })),
        },
      };

      const mockRequest = httpServerMock.createKibanaRequest();

      const factory = await createCookieSessionStorageFactory(
        logger.get(),
        mockServer as any,
        cookieOptions,
        true
      );

      expect(mockServer.register).toHaveBeenCalledTimes(1);
      expect(mockServer.auth.strategy).toHaveBeenCalledTimes(1);

      const session = await factory.asScoped(mockRequest).get();
      expect(session).toBe('foo');

      expect(mockServer.auth.test).toHaveBeenCalledTimes(1);
      expect(mockServer.auth.test).toHaveBeenCalledWith(
        'security-cookie',
        ensureRawRequest(mockRequest)
      );
    });

    it('logs the reason of validation function failure.', async () => {
      const mockServer = {
        register: jest.fn(),
        auth: {
          strategy: jest.fn(),
          test: () => {
            throw new Error('Invalid cookie.');
          },
        },
      };

      const mockRequest = httpServerMock.createKibanaRequest();

      const factory = await createCookieSessionStorageFactory(
        logger.get(),
        mockServer as any,
        cookieOptions,
        true
      );

      expect(mockServer.register).toHaveBeenCalledTimes(1);
      expect(mockServer.auth.strategy).toHaveBeenCalledTimes(1);

      const session = await factory.asScoped(mockRequest).get();
      expect(session).toBe(null);

      expect(loggingSystemMock.collect(logger).debug).toEqual([['Error: Invalid cookie.']]);
    });
  });

  describe('#clear()', () => {
    it('clears session storage & remove cookies', async () => {
      await server.preboot(prebootDeps);
      const { server: innerServer, createRouter } = await server.setup(setupDeps);

      const router = createRouter('');

      router.get(
        { path: '/', validate: false, security: { authz: { enabled: false, reason: '' } } },
        async (context, req, res) => {
          const sessionStorage = factory.asScoped(req);
          if (await sessionStorage.get()) {
            sessionStorage.clear();
            return res.ok({});
          }
          sessionStorage.set(sessVal());
          return res.ok({});
        }
      );

      const factory = await createCookieSessionStorageFactory(
        logger.get(),
        innerServer,
        cookieOptions,
        true
      );
      await server.start();

      const response = await supertest(innerServer.listener).get('/').expect(200);

      const cookies = response.get('set-cookie')!;
      const sessionCookie = retrieveSessionCookie(cookies[0]);

      const response2 = await supertest(innerServer.listener)
        .get('/')
        .set('Cookie', `${sessionCookie.key}=${sessionCookie.value}`)
        .expect(200);

      const cookies2 = response2.get('set-cookie');
      expect(cookies2).toEqual([
        'sid=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Path=/',
      ]);
    });
  });

  describe('#options', () => {
    describe('#SameSite', () => {
      it('throws an exception if "SameSite: None" set on not Secure connection', async () => {
        await server.preboot(prebootDeps);
        const { server: innerServer } = await server.setup(setupDeps);

        await expect(
          createCookieSessionStorageFactory(
            logger.get(),
            innerServer,
            {
              ...cookieOptions,
              sameSite: 'None',
            },
            true
          )
        ).rejects.toThrowErrorMatchingInlineSnapshot(
          `"\\"SameSite: None\\" requires Secure connection"`
        );
      });

      for (const sameSite of ['Strict', 'Lax', 'None'] as const) {
        it(`sets and parses SameSite = ${sameSite} correctly`, async () => {
          await server.preboot(prebootDeps);
          const { server: innerServer, createRouter } = await server.setup(setupDeps);
          const router = createRouter('');

          router.get(
            { path: '/', validate: false, security: { authz: { enabled: false, reason: '' } } },
            async (context, req, res) => {
              const sessionStorage = factory.asScoped(req);
              const sessionValue = await sessionStorage.get();
              if (!sessionValue) {
                sessionStorage.set(sessVal());
                return res.ok();
              }
              return res.ok({ body: { value: sessionValue.value } });
            }
          );

          const factory = await createCookieSessionStorageFactory(
            logger.get(),
            innerServer,
            {
              ...cookieOptions,
              isSecure: true,
              name: `sid-${sameSite}`,
              sameSite,
            },
            true
          );
          await server.start();

          const response = await supertest(innerServer.listener).get('/').expect(200);

          const cookies = response.get('set-cookie')!;
          expect(cookies).toBeDefined();
          expect(cookies).toHaveLength(1);

          const sessionCookie = retrieveSessionCookie(cookies[0]);
          expect(sessionCookie.sameSite).toEqual(sameSite.toLowerCase());

          await supertest(innerServer.listener)
            .get('/')
            .set('Cookie', `${sessionCookie.key}=${sessionCookie.value}`)
            .expect(200, { value: userData });
        });
      }
    });
  });
});
