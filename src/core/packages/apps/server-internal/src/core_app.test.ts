/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { registerBundleRoutesMock } from './core_app.test.mocks';

const mockEuiLoadingRingDirExists = jest.fn();
// Only the EUI directory is faked: other modules check files too
jest.mock('fs', () => {
  const actual = jest.requireActual('fs');
  return {
    ...actual,
    existsSync: (path: string, ...rest: unknown[]) =>
      path.includes('loading_elastic_ring')
        ? mockEuiLoadingRingDirExists()
        : actual.existsSync(path, ...rest),
  };
});

import { mockCoreContext } from '@kbn/core-base-server-mocks';
import type { Request } from '@hapi/hapi';
import { mockRouter } from '@kbn/core-http-router-server-mocks';
import type { UiPlugins } from '@kbn/core-plugins-base-server-internal';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { httpResourcesMock } from '@kbn/core-http-resources-server-mocks';
import { PluginType } from '@kbn/core-base-common';
import type { RequestHandlerContext } from '@kbn/core-http-request-handler-context-server';
import { coreInternalLifecycleMock } from '@kbn/core-lifecycle-server-mocks';
import { of, ReplaySubject } from 'rxjs';
import { CoreAppsService } from './core_app';
import type { CoreAppConfig } from './core_app_config';

const emptyPlugins = (): UiPlugins => ({
  internal: new Map(),
  public: new Map(),
  browserConfigs: new Map(),
});

describe('CoreApp', () => {
  const config$ = new ReplaySubject<CoreAppConfig>(1);
  let coreContext: ReturnType<typeof mockCoreContext.create>;
  let coreApp: CoreAppsService;
  let internalCorePreboot: ReturnType<typeof coreInternalLifecycleMock.createInternalPreboot>;
  let prebootHTTPResourcesRegistrar: ReturnType<typeof httpResourcesMock.createRegistrar>;
  let internalCoreSetup: ReturnType<typeof coreInternalLifecycleMock.createInternalSetup>;
  let httpResourcesRegistrar: ReturnType<typeof httpResourcesMock.createRegistrar>;

  beforeEach(() => {
    jest.useFakeTimers();
    mockEuiLoadingRingDirExists.mockReturnValue(true);
    coreContext = mockCoreContext.create();

    coreContext.configService.atPath.mockReturnValue(config$);
    config$.next({ allowDynamicConfigOverrides: false });

    internalCorePreboot = coreInternalLifecycleMock.createInternalPreboot();

    internalCorePreboot.http.registerRoutes.mockImplementation((path, callback) =>
      callback(mockRouter.create())
    );
    prebootHTTPResourcesRegistrar = httpResourcesMock.createRegistrar();
    internalCorePreboot.httpResources.createRegistrar.mockReturnValue(
      prebootHTTPResourcesRegistrar
    );

    internalCoreSetup = coreInternalLifecycleMock.createInternalSetup();

    httpResourcesRegistrar = httpResourcesMock.createRegistrar();
    internalCoreSetup.httpResources.createRegistrar.mockReturnValue(httpResourcesRegistrar);
    coreApp = new CoreAppsService(coreContext);
  });

  afterEach(() => {
    registerBundleRoutesMock.mockReset();
    coreApp.stop();
    jest.clearAllTimers();
  });

  describe('Dynamic Config feature', () => {
    const persistedAttributes = (flagValue: boolean) => ({
      'feature_flags.overrides': { 'my-feature-flag': flagValue },
    });

    const startWithDynamicConfig = async () => {
      const routerMock = mockRouter.create();
      internalCoreSetup.http.createRouter.mockReturnValue(routerMock);

      coreContext.configService.atPath.mockReturnValue(of({ allowDynamicConfigOverrides: true }));
      const localCoreApp = new CoreAppsService(coreContext);
      await localCoreApp.setup(internalCoreSetup, emptyPlugins());

      const internalCoreStart = coreInternalLifecycleMock.createInternalStart();
      localCoreApp.start(internalCoreStart);

      return {
        repository: internalCoreStart.savedObjects.createInternalRepository.mock.results[0].value,
        settingsHandler: routerMock.versioned.getRoute('put', '/internal/core/_settings').versions[
          '1'
        ].handler,
      };
    };

    describe('`/internal/core/_settings` route', () => {
      it('is not registered by default', async () => {
        const routerMock = mockRouter.create();
        internalCoreSetup.http.createRouter.mockReturnValue(routerMock);

        const localCoreApp = new CoreAppsService(coreContext);
        await localCoreApp.setup(internalCoreSetup, emptyPlugins());

        expect(routerMock.versioned.put).not.toHaveBeenCalledWith(
          expect.objectContaining({
            path: '/internal/core/_settings',
          })
        );

        // But the Saved Object is still registered
        expect(internalCoreSetup.savedObjects.registerType).toHaveBeenCalledWith(
          expect.objectContaining({ name: 'dynamic-config-overrides' })
        );
      });

      it('is registered when enabled', async () => {
        const routerMock = mockRouter.create();
        internalCoreSetup.http.createRouter.mockReturnValue(routerMock);

        coreContext.configService.atPath.mockReturnValue(of({ allowDynamicConfigOverrides: true }));
        const localCoreApp = new CoreAppsService(coreContext);
        await localCoreApp.setup(internalCoreSetup, emptyPlugins());

        expect(routerMock.versioned.put).toHaveBeenCalledWith({
          path: '/internal/core/_settings',
          access: 'internal',
          security: {
            authz: {
              requiredPrivileges: ['updateDynamicConfig'],
            },
          },
        });
      });

      it('it fetches the persisted document when enabled', async () => {
        const routerMock = mockRouter.create();
        internalCoreSetup.http.createRouter.mockReturnValue(routerMock);

        coreContext.configService.atPath.mockReturnValue(of({ allowDynamicConfigOverrides: true }));
        const localCoreApp = new CoreAppsService(coreContext);
        await localCoreApp.setup(internalCoreSetup, emptyPlugins());

        const internalCoreStart = coreInternalLifecycleMock.createInternalStart();
        localCoreApp.start(internalCoreStart);

        expect(internalCoreStart.savedObjects.createInternalRepository).toHaveBeenCalledWith([
          'dynamic-config-overrides',
        ]);

        const repository =
          internalCoreStart.savedObjects.createInternalRepository.mock.results[0].value;
        await jest.advanceTimersByTimeAsync(0); // "Advancing" 0ms is enough, but necessary to trigger the `timer` observable
        expect(repository.get).toHaveBeenCalledWith(
          'dynamic-config-overrides',
          'dynamic-config-overrides'
        );
      });

      it('applies the persisted document when no local write raced the read', async () => {
        const { repository } = await startWithDynamicConfig();
        repository.get.mockResolvedValue({
          version: 'WzEsMV0=',
          attributes: persistedAttributes(true),
        });

        await jest.advanceTimersByTimeAsync(0);

        expect(coreContext.configService.setDynamicConfigOverrides).toHaveBeenCalledWith(
          persistedAttributes(true)
        );
      });

      it('discards a persisted document that a local `_settings` write raced', async () => {
        const { repository, settingsHandler } = await startWithDynamicConfig();
        let resolveRead: (doc: unknown) => void = () => {};
        repository.get.mockReturnValue(
          new Promise((resolve) => {
            resolveRead = resolve;
          })
        );

        // The poller's read is now in flight, holding the document the write below replaces.
        await jest.advanceTimersByTimeAsync(0);

        const newOverrides = persistedAttributes(false);
        await settingsHandler(
          {} as unknown as RequestHandlerContext,
          httpServerMock.createKibanaRequest({ body: newOverrides }),
          httpServerMock.createResponseFactory()
        );
        resolveRead({ version: 'WzEsMV0=', attributes: persistedAttributes(true) });
        await jest.advanceTimersByTimeAsync(0);

        expect(coreContext.configService.setDynamicConfigOverrides).toHaveBeenLastCalledWith(
          newOverrides
        );
      });
    });
  });

  describe('`/status` route', () => {
    it('is registered with security.authc disabled when the status page is anonymous', async () => {
      internalCoreSetup.status.isStatusPageAnonymous.mockReturnValue(true);
      await coreApp.setup(internalCoreSetup, emptyPlugins());

      expect(httpResourcesRegistrar.register).toHaveBeenCalledWith(
        {
          path: '/status',
          validate: false,
          security: {
            authz: {
              enabled: false,
              reason: expect.any(String),
            },
            authc: {
              enabled: false,
              reason: expect.any(String),
            },
          },
        },
        expect.any(Function)
      );
    });

    it('is registered with security.authc enabled when the status page is not anonymous', async () => {
      internalCoreSetup.status.isStatusPageAnonymous.mockReturnValue(false);
      await coreApp.setup(internalCoreSetup, emptyPlugins());

      expect(httpResourcesRegistrar.register).toHaveBeenCalledWith(
        {
          path: '/status',
          validate: false,
          security: {
            authz: {
              enabled: false,
              reason: expect.any(String),
            },
            authc: {
              enabled: true,
            },
          },
        },
        expect.any(Function)
      );
    });
  });

  describe('#preboot', () => {
    let prebootUIPlugins: UiPlugins;
    beforeEach(() => {
      prebootUIPlugins = emptyPlugins();
      prebootUIPlugins.public.set('some-plugin', {
        type: PluginType.preboot,
        configPath: 'some-plugin',
        id: 'some-plugin',
        optionalPlugins: [],
        requiredBundles: [],
        requiredPlugins: [],
        runtimePluginDependencies: [],
      });
    });
    it('calls `registerBundleRoutes` with the correct options', async () => {
      await coreApp.preboot(internalCorePreboot, prebootUIPlugins);

      expect(registerBundleRoutesMock).toHaveBeenCalledTimes(1);
      expect(registerBundleRoutesMock).toHaveBeenCalledWith({
        uiPlugins: prebootUIPlugins,
        router: expect.any(Object),
        packageInfo: coreContext.env.packageInfo,
        staticAssets: expect.any(Object),
      });
    });

    it('does not call `registerBundleRoutes` if there are no `preboot` UI plugins', async () => {
      await coreApp.preboot(internalCorePreboot, emptyPlugins());

      expect(registerBundleRoutesMock).not.toHaveBeenCalled();
    });

    it('calls `registerBundleRoutes` even if the CDN is in use', async () => {
      internalCorePreboot.http.staticAssets.isUsingCdn.mockReturnValue(true);
      await coreApp.preboot(internalCorePreboot, prebootUIPlugins);

      expect(registerBundleRoutesMock).toHaveBeenCalledTimes(1);
    });

    it('main route handles core app rendering', async () => {
      await coreApp.preboot(internalCorePreboot, prebootUIPlugins);

      expect(prebootHTTPResourcesRegistrar.register).toHaveBeenCalledWith(
        {
          path: '/{path*}',
          validate: expect.any(Object),
          security: {
            authz: {
              enabled: false,
              reason: expect.any(String),
            },
          },
        },
        expect.any(Function)
      );

      const [[, handler]] = prebootHTTPResourcesRegistrar.register.mock.calls;
      const mockResponseFactory = httpResourcesMock.createResponseFactory();
      handler(
        {} as unknown as RequestHandlerContext,
        httpServerMock.createKibanaRequest(),
        mockResponseFactory
      );

      expect(mockResponseFactory.renderCoreApp).toHaveBeenCalled();
    });

    it('main route handles unknown public API requests', async () => {
      await coreApp.preboot(internalCorePreboot, prebootUIPlugins);

      const [[, handler]] = prebootHTTPResourcesRegistrar.register.mock.calls;
      const mockResponseFactory = httpResourcesMock.createResponseFactory();
      handler(
        {} as unknown as RequestHandlerContext,
        httpServerMock.createKibanaRequest({ path: '/api/status' }),
        mockResponseFactory
      );

      expect(mockResponseFactory.renderCoreApp).not.toHaveBeenCalled();
      expect(mockResponseFactory.customError).toHaveBeenCalledWith({
        statusCode: 503,
        headers: { 'Retry-After': '30' },
        body: 'Kibana server is not ready yet',
        bypassErrorFormat: true,
      });
    });

    it('main route handles unknown internal API requests', async () => {
      await coreApp.preboot(internalCorePreboot, prebootUIPlugins);

      const [[, handler]] = prebootHTTPResourcesRegistrar.register.mock.calls;
      const mockResponseFactory = httpResourcesMock.createResponseFactory();
      handler(
        {} as unknown as RequestHandlerContext,
        httpServerMock.createKibanaRequest({ path: '/internal/security/me' }),
        mockResponseFactory
      );

      expect(mockResponseFactory.renderCoreApp).not.toHaveBeenCalled();
      expect(mockResponseFactory.customError).toHaveBeenCalledWith({
        statusCode: 503,
        headers: { 'Retry-After': '30' },
        body: 'Kibana server is not ready yet',
        bypassErrorFormat: true,
      });
    });

    it('registers expected static dirs if there are public plugins', async () => {
      prebootUIPlugins.internal.set('some-plugin', {
        publicAssetsDir: '/foo',
        publicTargetDir: '/bar',
        requiredPlugins: [],
        requiredBundles: [],
        version: '1.0.0',
      });
      prebootUIPlugins.public.set('some-plugin-2', {
        type: PluginType.preboot,
        configPath: 'some-plugin-2',
        id: 'some-plugin-2',
        optionalPlugins: [],
        requiredBundles: [],
        requiredPlugins: [],
        runtimePluginDependencies: [],
      });
      prebootUIPlugins.internal.set('some-plugin-2', {
        publicAssetsDir: '/foo',
        publicTargetDir: '/bar',
        requiredPlugins: [],
        requiredBundles: [],
        version: '1.0.0',
      });

      internalCorePreboot.http.staticAssets.prependServerPath.mockImplementation(
        (path: string) => `/static-assets-path${path}`
      );
      internalCorePreboot.http.staticAssets.getPluginServerPath.mockImplementation(
        (name: string, path: string) => `/static-assets-path/${name}/${path}`
      );
      await coreApp.preboot(internalCorePreboot, prebootUIPlugins);

      expect(internalCorePreboot.http.registerStaticDir).toHaveBeenCalledTimes(
        // Two shared plugin routes + core's UI asset routes + @elastic/charts assets + EUI's loading ring
        6
      );
      expect(internalCorePreboot.http.registerStaticDir).toHaveBeenCalledWith(
        '/static-assets-path/ui/{path*}',
        expect.any(String)
      );
      expect(internalCorePreboot.http.registerStaticDir).toHaveBeenCalledWith(
        '/ui/{path*}',
        expect.any(String)
      );
      expect(internalCorePreboot.http.registerStaticDir).toHaveBeenCalledWith(
        '/static-assets-path/ui/charts/{file}',
        expect.any(String)
      );
      expect(internalCorePreboot.http.registerStaticDir).toHaveBeenCalledWith(
        '/static-assets-path/ui/eui/{file}',
        expect.stringContaining('@elastic/eui/dist/loading_elastic_ring')
      );
      expect(internalCorePreboot.http.registerStaticDir).toHaveBeenCalledWith(
        '/static-assets-path/plugins/{pluginName}/assets/{path*}',
        expect.any(Function)
      );
      expect(internalCorePreboot.http.registerStaticDir).toHaveBeenCalledWith(
        '/plugins/{pluginName}/assets/{path*}', // legacy
        expect.any(Function)
      );
    });

    it('does not register any static dirs if there are no public plugins', async () => {
      prebootUIPlugins = emptyPlugins();
      await coreApp.preboot(internalCorePreboot, prebootUIPlugins);
      expect(internalCorePreboot.http.registerStaticDir).toHaveBeenCalledTimes(0);
    });
  });

  describe('`/app/{id}/{any*}` route', () => {
    it('is registered with the correct parameters', async () => {
      await coreApp.setup(internalCoreSetup, emptyPlugins());

      expect(httpResourcesRegistrar.register).toHaveBeenCalledWith(
        {
          path: '/app/{id}/{any*}',
          validate: false,
          options: {
            excludeFromRateLimiter: true,
          },
          security: {
            authz: {
              enabled: false,
              reason:
                'The route is opted out of the authorization since it is a wrapper around core app view',
            },
            authc: {
              enabled: true,
            },
          },
        },
        expect.any(Function)
      );
    });
  });

  it('`setup` calls `registerBundleRoutes` with the correct options', async () => {
    const uiPlugins = emptyPlugins();
    await coreApp.setup(internalCoreSetup, uiPlugins);

    expect(registerBundleRoutesMock).toHaveBeenCalledTimes(1);
    expect(registerBundleRoutesMock).toHaveBeenCalledWith({
      uiPlugins,
      router: expect.any(Object),
      packageInfo: coreContext.env.packageInfo,
      staticAssets: expect.any(Object),
    });
  });

  it('`setup` calls `registerBundleRoutes` even if the CDN is in use', async () => {
    internalCoreSetup.http.staticAssets.isUsingCdn.mockReturnValue(true);
    const uiPlugins = emptyPlugins();
    await coreApp.setup(internalCoreSetup, uiPlugins);

    expect(registerBundleRoutesMock).toHaveBeenCalledTimes(1);
    expect(registerBundleRoutesMock).toHaveBeenCalledWith({
      uiPlugins,
      router: expect.any(Object),
      packageInfo: coreContext.env.packageInfo,
      staticAssets: expect.any(Object),
    });
  });

  it('does not register the EUI loading ring route where EUI is not installed', async () => {
    // The distributable has no EUI. The build copies the files into the core assets instead.
    mockEuiLoadingRingDirExists.mockReturnValue(false);
    await coreApp.setup(internalCoreSetup, emptyPlugins());

    const paths = internalCoreSetup.http.registerStaticDir.mock.calls.map(([path]) => path);
    expect(paths.filter((path) => path.includes('/ui/eui/'))).toEqual([]);
    // The assets of core apps, which have the copied files in the distributable
    expect(paths).toContain('/ui/{path*}');
  });

  it('registers expected static dirs for all plugins with static dirs', async () => {
    const uiPlugins = emptyPlugins();
    uiPlugins.public.set('some-plugin', {
      type: PluginType.preboot,
      configPath: 'some-plugin',
      id: 'some-plugin',
      optionalPlugins: [],
      requiredBundles: [],
      requiredPlugins: [],
      runtimePluginDependencies: [],
    });
    uiPlugins.internal.set('some-plugin', {
      publicAssetsDir: '/foo',
      publicTargetDir: '/bar',
      requiredPlugins: [],
      requiredBundles: [],
      version: '1.0.0',
    });
    uiPlugins.public.set('some-plugin-2', {
      type: PluginType.preboot,
      configPath: 'some-plugin-2',
      id: 'some-plugin-2',
      optionalPlugins: [],
      requiredBundles: [],
      requiredPlugins: [],
      runtimePluginDependencies: [],
    });
    uiPlugins.internal.set('some-plugin-2', {
      publicAssetsDir: '/foo',
      publicTargetDir: '/bar',
      requiredPlugins: [],
      requiredBundles: [],
      version: '1.0.0',
    });
    uiPlugins.internal.set('some-plugin-3-internal', {
      publicAssetsDir: '/foo-internal',
      publicTargetDir: '/bar-internal',
      requiredPlugins: [],
      requiredBundles: [],
      version: '1.0.0',
    });

    internalCoreSetup.http.staticAssets.prependServerPath.mockImplementation(
      (path: string) => `/static-assets-path${path}`
    );
    internalCoreSetup.http.staticAssets.getPluginServerPath.mockImplementation(
      (name: string, path: string) => `/static-assets-path/${name}/${path}`
    );
    await coreApp.setup(internalCoreSetup, uiPlugins);

    expect(internalCoreSetup.http.registerStaticDir).toHaveBeenCalledTimes(
      // Two shared plugin routes + core's UI asset routes + @elastic/charts assets + EUI's loading ring
      6
    );
    expect(internalCoreSetup.http.registerStaticDir).toHaveBeenCalledWith(
      '/static-assets-path/ui/{path*}',
      expect.any(String)
    );
    expect(internalCoreSetup.http.registerStaticDir).toHaveBeenCalledWith(
      '/ui/{path*}',
      expect.any(String)
    );
    expect(internalCoreSetup.http.registerStaticDir).toHaveBeenCalledWith(
      '/static-assets-path/ui/charts/{file}',
      expect.any(String)
    );
    expect(internalCoreSetup.http.registerStaticDir).toHaveBeenCalledWith(
      '/static-assets-path/ui/eui/{file}',
      expect.stringContaining('@elastic/eui/dist/loading_elastic_ring')
    );
    expect(internalCoreSetup.http.registerStaticDir).toHaveBeenCalledWith(
      '/static-assets-path/plugins/{pluginName}/assets/{path*}',
      expect.any(Function)
    );
    expect(internalCoreSetup.http.registerStaticDir).toHaveBeenCalledWith(
      '/plugins/{pluginName}/assets/{path*}', // legacy
      expect.any(Function)
    );

    const pluginRoutes = internalCoreSetup.http.registerStaticDir.mock.calls.filter(([path]) =>
      path.includes('{pluginName}')
    );
    const requestFor = (pluginName: string) => ({ params: { pluginName } }) as unknown as Request;
    for (const [, resolveDir] of pluginRoutes) {
      if (typeof resolveDir !== 'function') {
        throw new Error('Plugin asset route must resolve its directory from the request');
      }
      expect(resolveDir(requestFor('some-plugin'))).toBe('/foo');
      expect(resolveDir(requestFor('some-plugin-3-internal'))).toBe('/foo-internal');
      expect(resolveDir(requestFor('unknown'))).toMatchObject({ output: { statusCode: 404 } });
    }
  });
});
