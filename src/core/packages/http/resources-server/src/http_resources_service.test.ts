/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { RouteConfig } from '@kbn/core-http-server';
import { mockCoreContext } from '@kbn/core-base-server/mocks';
import { httpServiceMock, httpServerMock } from '@kbn/core-http-server-internal/mocks';
import { renderingServiceMock } from '@kbn/core-rendering-server-internal/mocks';
import type { PrebootDeps, SetupDeps } from './http_resources_service';
import { HttpResourcesService } from './http_resources_service';
import type { HttpResources } from './types';
import { createCoreRequestHandlerContextMock } from './test_helpers/http_resources_service_test_mocks';
import { httpResourcesMock } from './http_resources_server.mock';

const coreContext = mockCoreContext.create();

describe('HttpResources service', () => {
  let service: HttpResourcesService;
  let prebootDeps: PrebootDeps;
  let setupDeps: SetupDeps;
  let router: ReturnType<typeof httpServiceMock.createRouter>;
  const kibanaRequest = httpServerMock.createKibanaRequest();
  const context = createCoreRequestHandlerContextMock();
  const { createResponseFactory: createHttpResourcesResponseFactory } = httpResourcesMock;

  describe('#createRegistrar', () => {
    beforeEach(() => {
      prebootDeps = {
        http: httpServiceMock.createInternalPrebootContract(),
        rendering: renderingServiceMock.createPrebootContract(),
      };
      setupDeps = {
        http: httpServiceMock.createInternalSetupContract(),
        rendering: renderingServiceMock.createSetupContract(),
      };
      service = new HttpResourcesService(coreContext);
      router = httpServiceMock.createRouter();
    });

    function runRegisterTestSuite(
      name: string,
      initializer: () => Promise<HttpResources['register']>,
      getDeps: () => PrebootDeps | SetupDeps
    ) {
      describe(`${name} register`, () => {
        const routeConfig: RouteConfig<any, any, any, 'get'> = {
          path: '/',
          validate: false,
          security: {
            authz: {
              requiredPrivileges: ['foo'],
            },
          },
        };
        let register: HttpResources['register'];

        beforeEach(async () => {
          register = await initializer();
        });

        it('registration defaults to "public" access', () => {
          register(routeConfig, async (ctx, req, res) => res.ok());
          const [[registeredRouteConfig]] = router.get.mock.calls;
          expect(registeredRouteConfig.options?.access).toBe('public');
        });

        it('registration does not allow changing "httpResource"', () => {
          register(
            { ...routeConfig, options: { ...routeConfig.options, httpResource: undefined } },
            async (ctx, req, res) => res.ok()
          );
          register(
            { ...routeConfig, options: { ...routeConfig.options, httpResource: true } },
            async (ctx, req, res) => res.ok()
          );
          register(
            { ...routeConfig, options: { ...routeConfig.options, httpResource: false } },
            async (ctx, req, res) => res.ok()
          );
          const [[first], [second], [third]] = router.get.mock.calls;
          expect(first.options?.httpResource).toBe(true);
          expect(second.options?.httpResource).toBe(true);
          expect(third.options?.httpResource).toBe(true);
        });

        it('registration can set access to "internal"', () => {
          register({ ...routeConfig, options: { access: 'internal' } }, async (ctx, req, res) =>
            res.ok()
          );
          const [[registeredRouteConfig]] = router.get.mock.calls;
          expect(registeredRouteConfig.options?.access).toBe('internal');
        });

        it('registration defaults to excluded from OAS', () => {
          register({ ...routeConfig, options: { access: 'internal' } }, async (ctx, req, res) =>
            res.ok()
          );
          const [[registeredRouteConfig]] = router.get.mock.calls;
          expect(registeredRouteConfig.options?.excludeFromOAS).toBe(true);
        });

        it('registration allows being included in OAS', () => {
          register(
            { ...routeConfig, options: { access: 'internal', excludeFromOAS: false } },
            async (ctx, req, res) => res.ok()
          );
          const [[registeredRouteConfig]] = router.get.mock.calls;
          expect(registeredRouteConfig.options?.excludeFromOAS).toBe(false);
        });

        describe('renderCoreApp', () => {
          it('formats successful response', async () => {
            register(routeConfig, async (ctx, req, res) => {
              return res.renderCoreApp();
            });
            const [[, routeHandler]] = router.get.mock.calls;

            const responseFactory = createHttpResourcesResponseFactory();
            await routeHandler(context, kibanaRequest, responseFactory);
            expect(getDeps().rendering.render).toHaveBeenCalledWith(
              kibanaRequest,
              {
                client: (await context.core).uiSettings.client,
                globalClient: (await context.core).uiSettings.globalClient,
              },
              {
                isAnonymousPage: false,
              }
            );
          });

          it('merges Set-Cookie from rendering with caller-provided headers', async () => {
            register(routeConfig, async (ctx, req, res) => {
              return res.renderCoreApp({ headers: { 'x-extra': 'yes' } });
            });
            const [[, routeHandler]] = router.get.mock.calls;

            const responseFactory = createHttpResourcesResponseFactory();
            await routeHandler(context, kibanaRequest, responseFactory);

            expect(responseFactory.ok).toHaveBeenCalledWith(
              expect.objectContaining({
                headers: expect.objectContaining({
                  'set-cookie': expect.arrayContaining([expect.stringContaining('KBN_LOCALE=')]),
                  'x-extra': 'yes',
                }),
              })
            );
          });

          it('preserves both KBN_LOCALE and a caller-provided set-cookie', async () => {
            register(routeConfig, async (ctx, req, res) => {
              return res.renderCoreApp({ headers: { 'set-cookie': 'foo=bar' } });
            });
            const [[, routeHandler]] = router.get.mock.calls;

            const responseFactory = createHttpResourcesResponseFactory();
            await routeHandler(context, kibanaRequest, responseFactory);

            const { headers } = (responseFactory.ok as jest.Mock).mock.calls[0][0];
            const cookies: string[] = Array.isArray(headers['set-cookie'])
              ? headers['set-cookie']
              : [headers['set-cookie']];
            expect(cookies.some((c: string) => c.includes('KBN_LOCALE='))).toBe(true);
            expect(cookies.some((c: string) => c.includes('foo=bar'))).toBe(true);
          });
        });

        describe('renderAnonymousCoreApp', () => {
          it('formats successful response', async () => {
            register(routeConfig, async (ctx, req, res) => {
              return res.renderAnonymousCoreApp();
            });
            const [[, routeHandler]] = router.get.mock.calls;

            const responseFactory = createHttpResourcesResponseFactory();
            await routeHandler(context, kibanaRequest, responseFactory);
            expect(getDeps().rendering.render).toHaveBeenCalledWith(
              kibanaRequest,
              {
                client: (await context.core).uiSettings.client,
                globalClient: (await context.core).uiSettings.globalClient,
              },
              {
                isAnonymousPage: true,
              }
            );
          });

          it('preserves both KBN_LOCALE and a caller-provided set-cookie', async () => {
            register(routeConfig, async (ctx, req, res) => {
              return res.renderAnonymousCoreApp({ headers: { 'set-cookie': 'foo=bar' } });
            });
            const [[, routeHandler]] = router.get.mock.calls;

            const responseFactory = createHttpResourcesResponseFactory();
            await routeHandler(context, kibanaRequest, responseFactory);

            const { headers } = (responseFactory.ok as jest.Mock).mock.calls[0][0];
            const cookies: string[] = Array.isArray(headers['set-cookie'])
              ? headers['set-cookie']
              : [headers['set-cookie']];
            expect(cookies.some((c: string) => c.includes('KBN_LOCALE='))).toBe(true);
            expect(cookies.some((c: string) => c.includes('foo=bar'))).toBe(true);
          });
        });

        describe('renderHtml', () => {
          it('formats successful response', async () => {
            const htmlBody = '<html><body /></html>';
            register(routeConfig, async (ctx, req, res) => {
              return res.renderHtml({ body: htmlBody });
            });
            const [[, routeHandler]] = router.get.mock.calls;

            const responseFactory = createHttpResourcesResponseFactory();
            await routeHandler(context, kibanaRequest, responseFactory);
            expect(responseFactory.ok).toHaveBeenCalledWith({
              body: htmlBody,
              headers: {
                'content-type': 'text/html',
              },
            });
          });

          it('can attach headers, except the "content-type" header', async () => {
            const htmlBody = '<html><body /></html>';
            register(routeConfig, async (ctx, req, res) => {
              return res.renderHtml({
                body: htmlBody,
                headers: {
                  'content-type': 'text/html5',
                  'x-kibana': '42',
                },
              });
            });

            const [[, routeHandler]] = router.get.mock.calls;

            const responseFactory = createHttpResourcesResponseFactory();
            await routeHandler(context, kibanaRequest, responseFactory);

            expect(responseFactory.ok).toHaveBeenCalledWith({
              body: htmlBody,
              headers: {
                'content-type': 'text/html',
                'x-kibana': '42',
              },
            });
          });
        });

        describe('renderJs', () => {
          it('formats successful response', async () => {
            const jsBody = 'alert(1);';
            register(routeConfig, async (ctx, req, res) => {
              return res.renderJs({ body: jsBody });
            });
            const [[, routeHandler]] = router.get.mock.calls;

            const responseFactory = createHttpResourcesResponseFactory();
            await routeHandler(context, kibanaRequest, responseFactory);
            expect(responseFactory.ok).toHaveBeenCalledWith({
              body: jsBody,
              headers: {
                'content-type': 'text/javascript',
              },
            });
          });

          it('can attach headers, except the "content-type" header', async () => {
            const jsBody = 'alert(1);';
            register(routeConfig, async (ctx, req, res) => {
              return res.renderJs({
                body: jsBody,
                headers: {
                  'content-type': 'text/html',
                  'x-kibana': '42',
                },
              });
            });

            const [[, routeHandler]] = router.get.mock.calls;

            const responseFactory = createHttpResourcesResponseFactory();
            await routeHandler(context, kibanaRequest, responseFactory);

            expect(responseFactory.ok).toHaveBeenCalledWith({
              body: jsBody,
              headers: {
                'content-type': 'text/javascript',
                'x-kibana': '42',
              },
            });
          });
        });

        describe('renderCss', () => {
          it('formats successful response', async () => {
            const cssBody = `body {border: 1px solid red;}`;
            register(routeConfig, async (ctx, req, res) => {
              return res.renderCss({ body: cssBody });
            });
            const [[, routeHandler]] = router.get.mock.calls;

            const responseFactory = createHttpResourcesResponseFactory();
            await routeHandler(context, kibanaRequest, responseFactory);
            expect(responseFactory.ok).toHaveBeenCalledWith({
              body: cssBody,
              headers: {
                'content-type': 'text/css',
              },
            });
          });

          it('can attach headers, except the "content-type" header', async () => {
            const cssBody = `body {border: 1px solid red;}`;
            register(routeConfig, async (ctx, req, res) => {
              return res.renderCss({
                body: cssBody,
                headers: {
                  'content-type': 'text/css5',
                  'x-kibana': '42',
                },
              });
            });

            const [[, routeHandler]] = router.get.mock.calls;

            const responseFactory = createHttpResourcesResponseFactory();
            await routeHandler(context, kibanaRequest, responseFactory);

            expect(responseFactory.ok).toHaveBeenCalledWith({
              body: cssBody,
              headers: {
                'content-type': 'text/css',
                'x-kibana': '42',
              },
            });
          });
        });
      });
    }

    runRegisterTestSuite(
      '#preboot',
      async () => {
        const { createRegistrar } = await service.preboot(prebootDeps);
        return createRegistrar(router).register;
      },
      () => prebootDeps
    );

    runRegisterTestSuite(
      '#setup',
      async () => {
        await service.preboot(prebootDeps);
        const { createRegistrar } = await service.setup(setupDeps);
        return createRegistrar(router).register;
      },
      () => setupDeps
    );
  });
});
