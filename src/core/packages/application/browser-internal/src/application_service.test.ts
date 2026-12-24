/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  MockCapabilitiesService,
  MockHistory,
  parseAppUrlMock,
  getLocationObservableMock,
  registerAnalyticsContextProviderMock,
} from './application_service.test.mocks';

import { createElement } from 'react';
import { BehaviorSubject, firstValueFrom, Subject } from 'rxjs';
import { bufferCount, takeUntil } from 'rxjs';
import { mount, shallow } from 'enzyme';
import { createBrowserHistory, createMemoryHistory as createHistoryMemory } from 'history';

import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { themeServiceMock } from '@kbn/core-theme-browser-mocks';
import { overlayServiceMock } from '@kbn/core-overlays-browser-mocks';
import { customBrandingServiceMock } from '@kbn/core-custom-branding-browser-mocks';
import { analyticsServiceMock } from '@kbn/core-analytics-browser-mocks';
import type { MockLifecycle } from './test_helpers/test_types';
import { ApplicationService } from './application_service';
import {
  type App,
  type AppDeepLink,
  type AppSecondaryMountParameters,
  AppStatus,
  type AppUpdater,
  type PublicAppInfo,
} from '@kbn/core-application-browser';
import { act } from 'react-dom/test-utils';
import { DEFAULT_APP_VISIBILITY } from './utils';

const createApp = (props: Partial<App>): App => {
  return {
    id: 'some-id',
    title: 'some-title',
    mount: () => () => undefined,
    ...props,
  };
};

let setupDeps: MockLifecycle<'setup'>;
let startDeps: MockLifecycle<'start'>;
let service: ApplicationService;

describe('#setup()', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    const http = httpServiceMock.createSetupContract({ basePath: '/base-path' });
    const analytics = analyticsServiceMock.createAnalyticsServiceSetup();
    setupDeps = {
      http,
      analytics,
      redirectTo: jest.fn(),
    };
    startDeps = {
      http,
      overlays: overlayServiceMock.createStartContract(),
      theme: themeServiceMock.createStartContract(),
      customBranding: customBrandingServiceMock.createStartContract(),
      analytics: analyticsServiceMock.createAnalyticsServiceStart(),
    };
    service = new ApplicationService();
  });

  describe('register', () => {
    it('throws an error if two apps with the same id are registered', () => {
      const { register } = service.setup(setupDeps);

      register(Symbol(), createApp({ id: 'app1' }));
      expect(() =>
        register(Symbol(), createApp({ id: 'app1' }))
      ).toThrowErrorMatchingInlineSnapshot(
        `"An application is already registered with the id \\"app1\\""`
      );
    });

    it('throws an error if app is registered with an invalid id', () => {
      const { register } = service.setup(setupDeps);

      expect(() =>
        register(Symbol(), createApp({ id: 'invalid&app' }))
      ).toThrowErrorMatchingInlineSnapshot(
        `"Invalid application id: it can only be composed of alphanum chars, '-' and '_'"`
      );
    });

    it('throws error if additional apps are registered after setup', async () => {
      const { register } = service.setup(setupDeps);

      await service.start(startDeps);
      expect(() =>
        register(Symbol(), createApp({ id: 'app1' }))
      ).toThrowErrorMatchingInlineSnapshot(
        `"Applications cannot be registered after \\"setup\\" (attempted to register \\"app1\\")"`
      );
    });

    it('applies hideChrome from an AppUpdater before start resolves', async () => {
      const setup = service.setup(setupDeps);
      const updater$ = new BehaviorSubject<AppUpdater>(() => ({ hideChrome: true }));
      setup.register(Symbol('plugin'), createApp({ id: 'app1', updater$ }));

      const { applications$ } = await service.start(startDeps);

      let applications = await firstValueFrom(applications$);
      expect(applications.get('app1')).toEqual(expect.objectContaining({ hideChrome: true }));

      updater$.next(() => ({ hideChrome: false }));

      applications = await firstValueFrom(applications$);
      expect(applications.get('app1')).toEqual(expect.objectContaining({ hideChrome: false }));
    });

    it('allows to register an AppUpdater for the application', async () => {
      const setup = service.setup(setupDeps);

      const pluginId = Symbol('plugin');
      const updater$ = new BehaviorSubject<AppUpdater>((app) => ({}));
      setup.register(pluginId, createApp({ id: 'app1', updater$ }));
      setup.register(
        pluginId,
        createApp({
          id: 'app2',
          deepLinks: [
            {
              id: 'subapp1',
              title: 'Subapp',
              path: '/subapp',
              visibleIn: undefined, // not specified
            },
          ],
        })
      );
      const { applications$ } = await service.start(startDeps);

      let applications = await firstValueFrom(applications$);
      expect(applications.size).toEqual(2);
      expect(applications.get('app1')).toEqual(
        expect.objectContaining({
          id: 'app1',
          visibleIn: DEFAULT_APP_VISIBILITY,
          status: AppStatus.accessible,
        })
      );
      expect(applications.get('app2')).toEqual(
        expect.objectContaining({
          id: 'app2',
          visibleIn: DEFAULT_APP_VISIBILITY,
          status: AppStatus.accessible,
          deepLinks: [
            expect.objectContaining({
              visibleIn: ['globalSearch'], // if not specified, deep links are visible in globalSearch
            }),
          ],
        })
      );

      updater$.next((app) => ({
        status: AppStatus.inaccessible,
        tooltip: 'App inaccessible due to reason',
        defaultPath: 'foo/bar',
        deepLinks: [{ id: 'subapp2', title: 'Subapp 2', path: '/subapp2' }],
      }));

      applications = await firstValueFrom(applications$);
      expect(applications.size).toEqual(2);
      expect(applications.get('app1')).toEqual(
        expect.objectContaining({
          id: 'app1',
          visibleIn: [],
          status: AppStatus.inaccessible,
          defaultPath: 'foo/bar',
          tooltip: 'App inaccessible due to reason',
          deepLinks: [], // deep links are removed when the app is inaccessible
        })
      );
      expect(applications.get('app2')).toEqual(
        expect.objectContaining({
          id: 'app2',
          visibleIn: DEFAULT_APP_VISIBILITY,
          status: AppStatus.accessible,
          deepLinks: [
            expect.objectContaining({
              visibleIn: ['globalSearch'],
            }),
          ],
        })
      );
    });

    it('throws an error if an App with the same appRoute is registered', () => {
      const { register } = service.setup(setupDeps);

      register(Symbol(), createApp({ id: 'app1' }));

      expect(() =>
        register(Symbol(), createApp({ id: 'app2', appRoute: '/app/app1' }))
      ).toThrowErrorMatchingInlineSnapshot(
        `"An application is already registered with the appRoute \\"/app/app1\\""`
      );

      register(Symbol(), createApp({ id: 'app-next', appRoute: '/app/app3' }));

      expect(() =>
        register(Symbol(), createApp({ id: 'app2', appRoute: '/app/app3' }))
      ).toThrowErrorMatchingInlineSnapshot(
        `"An application is already registered with the appRoute \\"/app/app3\\""`
      );
    });

    it('throws an error if an App starts with the HTTP base path', () => {
      const { register } = service.setup(setupDeps);

      expect(() =>
        register(Symbol(), createApp({ id: 'app2', appRoute: '/base-path/app2' }))
      ).toThrowErrorMatchingInlineSnapshot(
        `"Cannot register an application route that includes HTTP base path"`
      );

      expect(() =>
        register(Symbol(), createApp({ id: 'app3', appRoute: '/base-path-i-am-not' }))
      ).not.toThrow();
    });
  });

  describe('registerAppUpdater', () => {
    it('updates status fields', async () => {
      const setup = service.setup(setupDeps);

      const pluginId = Symbol('plugin');
      setup.register(pluginId, createApp({ id: 'app1' }));
      setup.register(pluginId, createApp({ id: 'app2' }));
      setup.registerAppUpdater(
        new BehaviorSubject<AppUpdater>((app) => {
          if (app.id === 'app1') {
            return {
              status: AppStatus.inaccessible,
              visibleIn: [],
              tooltip: 'App inaccessible due to reason',
            };
          }
          return {
            tooltip: 'App accessible',
          };
        })
      );
      const start = await service.start(startDeps);
      const applications = await firstValueFrom(start.applications$);

      expect(applications.size).toEqual(2);
      expect(applications.get('app1')).toEqual(
        expect.objectContaining({
          id: 'app1',
          visibleIn: [],
          status: AppStatus.inaccessible,
          tooltip: 'App inaccessible due to reason',
        })
      );
      expect(applications.get('app2')).toEqual(
        expect.objectContaining({
          id: 'app2',
          visibleIn: DEFAULT_APP_VISIBILITY,
          status: AppStatus.accessible,
          tooltip: 'App accessible',
        })
      );
    });

    it(`properly combine with application's updater$`, async () => {
      const setup = service.setup(setupDeps);
      const pluginId = Symbol('plugin');
      const appStatusUpdater$ = new BehaviorSubject<AppUpdater>((app) => ({
        status: AppStatus.inaccessible,
        visibleIn: [],
      }));
      setup.register(pluginId, createApp({ id: 'app1', updater$: appStatusUpdater$ }));
      setup.register(pluginId, createApp({ id: 'app2' }));

      setup.registerAppUpdater(
        new BehaviorSubject<AppUpdater>((app) => {
          if (app.id === 'app1') {
            return {
              status: AppStatus.accessible,
              tooltip: 'App inaccessible due to reason',
            };
          }
          return {
            status: AppStatus.inaccessible,
            visibleIn: [],
          };
        })
      );

      const { applications$ } = await service.start(startDeps);
      const applications = await firstValueFrom(applications$);

      expect(applications.size).toEqual(2);
      expect(applications.get('app1')).toEqual(
        expect.objectContaining({
          id: 'app1',
          visibleIn: [],
          status: AppStatus.inaccessible,
          tooltip: 'App inaccessible due to reason',
        })
      );
      expect(applications.get('app2')).toEqual(
        expect.objectContaining({
          id: 'app2',
          status: AppStatus.inaccessible,
          visibleIn: [],
        })
      );
    });

    it('applies the most restrictive status in case of multiple updaters', async () => {
      const setup = service.setup(setupDeps);

      const pluginId = Symbol('plugin');
      setup.register(pluginId, createApp({ id: 'app1' }));
      setup.registerAppUpdater(
        new BehaviorSubject<AppUpdater>((app) => {
          return {
            status: AppStatus.inaccessible,
            visibleIn: ['globalSearch'], // passing "globalSearch" but as the app is inaccessible it will be removed
          };
        })
      );
      setup.registerAppUpdater(
        new BehaviorSubject<AppUpdater>((app) => {
          return {
            status: AppStatus.accessible,
            visibleIn: DEFAULT_APP_VISIBILITY,
          };
        })
      );

      const start = await service.start(startDeps);
      const applications = await firstValueFrom(start.applications$);

      expect(applications.size).toEqual(1);
      expect(applications.get('app1')).toEqual(
        expect.objectContaining({
          id: 'app1',
          visibleIn: [],
          status: AppStatus.inaccessible,
        })
      );
    });

    it('emits on applications$ when a status updater changes', async () => {
      const setup = service.setup(setupDeps);

      const pluginId = Symbol('plugin');
      setup.register(pluginId, createApp({ id: 'app1' }));

      const statusUpdater = new BehaviorSubject<AppUpdater>((app) => {
        return {
          status: AppStatus.inaccessible,
          visibleIn: [],
        };
      });
      setup.registerAppUpdater(statusUpdater);

      const start = await service.start(startDeps);
      let latestValue: ReadonlyMap<string, PublicAppInfo> = new Map<string, PublicAppInfo>();
      start.applications$.subscribe((apps) => {
        latestValue = apps;
      });

      expect(latestValue.get('app1')).toEqual(
        expect.objectContaining({
          id: 'app1',
          status: AppStatus.inaccessible,
          visibleIn: [],
        })
      );

      statusUpdater.next((app) => {
        return {
          status: AppStatus.accessible,
          visibleIn: [],
        };
      });

      expect(latestValue.get('app1')).toEqual(
        expect.objectContaining({
          id: 'app1',
          status: AppStatus.accessible,
          visibleIn: [],
        })
      );
    });

    it('allows to update the basePath', async () => {
      const setup = service.setup(setupDeps);

      const pluginId = Symbol('plugin');
      setup.register(pluginId, createApp({ id: 'app1' }));

      const updater = new BehaviorSubject<AppUpdater>((app) => ({}));
      setup.registerAppUpdater(updater);

      const start = await service.start(startDeps);
      await start.navigateToApp('app1');
      expect(MockHistory.push).toHaveBeenCalledWith('/app/app1', undefined);
      MockHistory.push.mockClear();

      updater.next((app) => ({ defaultPath: 'default-path' }));
      await start.navigateToApp('app1');
      expect(MockHistory.push).toHaveBeenCalledWith('/app/app1/default-path', undefined);
      MockHistory.push.mockClear();

      updater.next((app) => ({ defaultPath: 'another-path' }));
      await start.navigateToApp('app1');
      expect(MockHistory.push).toHaveBeenCalledWith('/app/app1/another-path', undefined);
      MockHistory.push.mockClear();

      updater.next((app) => ({}));
      await start.navigateToApp('app1');
      expect(MockHistory.push).toHaveBeenCalledWith('/app/app1', undefined);
      MockHistory.push.mockClear();
    });

    it('preserves the deep links if the update does not modify them', async () => {
      const setup = service.setup(setupDeps);

      const pluginId = Symbol('plugin');
      const updater$ = new BehaviorSubject<AppUpdater>((app) => ({}));

      const deepLinks: AppDeepLink[] = [
        {
          id: 'foo',
          title: 'Foo',
          visibleIn: ['globalSearch'],
          path: '/foo',
        },
        {
          id: 'bar',
          title: 'Bar',
          visibleIn: [],
          path: '/bar',
        },
      ];

      setup.register(pluginId, createApp({ id: 'app1', deepLinks, updater$ }));

      const { applications$ } = await service.start(startDeps);

      updater$.next((app) => ({ defaultPath: '/foo' }));

      let appInfos = await firstValueFrom(applications$);

      expect(appInfos.get('app1')!.deepLinks).toEqual([
        {
          deepLinks: [],
          id: 'foo',
          keywords: [],
          visibleIn: ['globalSearch'],
          path: '/foo',
          title: 'Foo',
        },
        {
          deepLinks: [],
          id: 'bar',
          keywords: [],
          visibleIn: [],
          path: '/bar',
          title: 'Bar',
        },
      ]);

      updater$.next((app) => ({
        deepLinks: [
          {
            id: 'bar',
            title: 'Bar',
            visibleIn: [],
            path: '/bar',
          },
        ],
      }));

      appInfos = await firstValueFrom(applications$);

      expect(appInfos.get('app1')!.deepLinks).toEqual([
        {
          deepLinks: [],
          id: 'bar',
          keywords: [],
          visibleIn: [],
          path: '/bar',
          title: 'Bar',
        },
      ]);
    });
  });

  describe('analytics context provider', () => {
    it('calls getLocationObservable with the correct parameters', () => {
      const history = createBrowserHistory();
      service.setup({ ...setupDeps, history });

      expect(getLocationObservableMock).toHaveBeenCalledTimes(1);
      expect(getLocationObservableMock).toHaveBeenCalledWith(window.location, history);
    });

    it('calls registerAnalyticsContextProvider with the correct parameters', () => {
      const location$ = new Subject<string>();
      getLocationObservableMock.mockReturnValue(location$);

      service.setup(setupDeps);

      expect(registerAnalyticsContextProviderMock).toHaveBeenCalledTimes(1);
      expect(registerAnalyticsContextProviderMock).toHaveBeenCalledWith({
        analytics: setupDeps.analytics,
        location$,
      });
    });
  });
});

describe('#start()', () => {
  beforeEach(() => {
    const http = httpServiceMock.createSetupContract({ basePath: '/base-path' });
    const analytics = analyticsServiceMock.createAnalyticsServiceSetup();
    setupDeps = {
      http,
      analytics,
      redirectTo: jest.fn(),
    };
    startDeps = {
      http,
      overlays: overlayServiceMock.createStartContract(),
      theme: themeServiceMock.createStartContract(),
      customBranding: customBrandingServiceMock.createStartContract(),
      analytics: analyticsServiceMock.createAnalyticsServiceStart(),
    };
    service = new ApplicationService();
  });

  afterEach(() => {
    MockHistory.push.mockReset();
    MockHistory.replace.mockReset();
    parseAppUrlMock.mockReset();
  });

  it('rejects if called prior to #setup()', async () => {
    await expect(service.start(startDeps)).rejects.toThrowErrorMatchingInlineSnapshot(
      `"ApplicationService#setup() must be invoked before start."`
    );
  });

  it('exposes available apps', async () => {
    const { register } = service.setup(setupDeps);

    register(Symbol(), createApp({ id: 'app1' }));
    register(Symbol(), createApp({ id: 'app2' }));

    const { applications$ } = await service.start(startDeps);
    const availableApps = await firstValueFrom(applications$);

    expect(availableApps.size).toEqual(2);
    expect([...availableApps.keys()]).toEqual(['app1', 'app2']);
    expect(availableApps.get('app1')).toEqual(
      expect.objectContaining({
        appRoute: '/app/app1',
        id: 'app1',
        visibleIn: DEFAULT_APP_VISIBILITY,
        status: AppStatus.accessible,
      })
    );
    expect(availableApps.get('app2')).toEqual(
      expect.objectContaining({
        appRoute: '/app/app2',
        id: 'app2',
        visibleIn: DEFAULT_APP_VISIBILITY,
        status: AppStatus.accessible,
      })
    );
  });

  it('reports secondary app changes even when the panel stays open', async () => {
    const { register } = service.setup(setupDeps);
    for (const id of ['app1', 'app2']) {
      register(Symbol(id), createApp({ id, secondary: { mount: jest.fn() } }));
    }
    const { secondary } = await service.start(startDeps);
    if (!secondary) {
      throw new Error('Expected a secondary panel controller');
    }

    const appIds: Array<string | null> = [];
    const subscription = secondary.currentAppId$.subscribe((id) => appIds.push(id));
    expect(secondary.getCurrentAppId()).toBeNull();

    secondary.open('app1');
    expect(secondary.getCurrentAppId()).toBe('app1');
    secondary.open('app1', { path: '/another-route' });
    secondary.open('app2');
    expect(secondary.getCurrentAppId()).toBe('app2');
    secondary.close();
    expect(secondary.getCurrentAppId()).toBeNull();
    expect(appIds).toEqual([null, 'app1', 'app2', null]);

    service.stop();
    expect(subscription.closed).toBe(true);
  });

  it('passes appIds to capabilities', async () => {
    const { register } = service.setup(setupDeps);

    register(Symbol(), createApp({ id: 'app1' }));
    register(Symbol(), createApp({ id: 'app2' }));
    register(Symbol(), createApp({ id: 'app3' }));
    await service.start(startDeps);

    expect(MockCapabilitiesService.start).toHaveBeenCalledWith({
      appIds: ['app1', 'app2', 'app3'],
      http: setupDeps.http,
    });
  });

  it('filters available applications based on capabilities', async () => {
    MockCapabilitiesService.start.mockResolvedValueOnce({
      capabilities: {
        navLinks: {
          app1: true,
          app2: false,
        },
      },
    } as any);

    const { register } = service.setup(setupDeps);

    register(Symbol(), createApp({ id: 'app1' }));
    register(Symbol(), createApp({ id: 'app2' }));

    const { applications$ } = await service.start(startDeps);
    const availableApps = await firstValueFrom(applications$);

    expect([...availableApps.keys()]).toEqual(['app1']);
  });

  describe('getComponent', () => {
    it('returns renderable JSX tree', async () => {
      service.setup(setupDeps);

      const { getComponent } = await service.start(startDeps);

      expect(() => shallow(createElement(getComponent))).not.toThrow();
      expect(getComponent()).toMatchSnapshot();
    });
  });

  describe('isAppRegistered', () => {
    let isAppRegistered: any;
    beforeEach(async () => {
      const { register } = service.setup(setupDeps);
      register(Symbol(), createApp({ id: 'one_app' }));
      register(Symbol(), createApp({ id: 'another_app', appRoute: '/custom/path' }));

      const start = await service.start(startDeps);
      isAppRegistered = start.isAppRegistered;
    });

    it('returns false for unregistered apps', () => {
      expect(isAppRegistered('oneApp')).toEqual(false);
    });

    it('returns true for registered apps', () => {
      expect(isAppRegistered('another_app')).toEqual(true);
    });
  });

  describe('getUrlForApp', () => {
    it('creates URL for unregistered appId', async () => {
      service.setup(setupDeps);

      const { getUrlForApp } = await service.start(startDeps);

      expect(getUrlForApp('app1')).toBe('/base-path/app/app1');
    });

    it('creates URL for registered appId', async () => {
      const { register } = service.setup(setupDeps);

      register(Symbol(), createApp({ id: 'app1' }));
      register(Symbol(), createApp({ id: 'app2', appRoute: '/custom/path' }));

      const { getUrlForApp } = await service.start(startDeps);

      expect(getUrlForApp('app1')).toBe('/base-path/app/app1');
      expect(getUrlForApp('app2')).toBe('/base-path/custom/path');
    });

    it('creates URLs with path parameter', async () => {
      service.setup(setupDeps);
      const { getUrlForApp } = await service.start(startDeps);

      expect(getUrlForApp('app1', { path: 'deep/link' })).toBe('/base-path/app/app1/deep/link');
      expect(getUrlForApp('app1', { path: '/deep//link/' })).toBe('/base-path/app/app1/deep/link');
      expect(getUrlForApp('app1', { path: '//deep/link//' })).toBe('/base-path/app/app1/deep/link');
      expect(getUrlForApp('app1', { path: 'deep/link///' })).toBe('/base-path/app/app1/deep/link');
    });

    describe('deepLinkId option', () => {
      it('ignores the deepLinkId parameter if it is unknown', async () => {
        service.setup(setupDeps);

        service.setup(setupDeps);
        const { getUrlForApp } = await service.start(startDeps);

        expect(getUrlForApp('app1', { deepLinkId: 'unkown-deep-link' })).toBe(
          '/base-path/app/app1'
        );
      });

      it('creates URLs with deepLinkId parameter', async () => {
        const { register } = service.setup(setupDeps);

        register(
          Symbol(),
          createApp({
            id: 'app1',
            appRoute: '/custom/app-path',
            deepLinks: [{ id: 'dl1', title: 'deep link 1', path: '/deep-link' }],
          })
        );

        const { getUrlForApp } = await service.start(startDeps);

        expect(getUrlForApp('app1', { deepLinkId: 'dl1' })).toBe(
          '/base-path/custom/app-path/deep-link'
        );
      });

      it('creates URLs with deepLinkId and path parameters', async () => {
        const { register } = service.setup(setupDeps);

        register(
          Symbol(),
          createApp({
            id: 'app1',
            appRoute: '/custom/app-path',
            deepLinks: [{ id: 'dl1', title: 'deep link 1', path: '/deep-link' }],
          })
        );

        const { getUrlForApp } = await service.start(startDeps);
        expect(getUrlForApp('app1', { deepLinkId: 'dl1', path: 'foo/bar' })).toBe(
          '/base-path/custom/app-path/deep-link/foo/bar'
        );
      });
    });

    it('does not append trailing slash if hash is provided in path parameter', async () => {
      service.setup(setupDeps);
      const { getUrlForApp } = await service.start(startDeps);

      expect(getUrlForApp('app1', { path: '#basic-hash' })).toBe('/base-path/app/app1#basic-hash');
      expect(getUrlForApp('app1', { path: '#/hash/router/path' })).toBe(
        '/base-path/app/app1#/hash/router/path'
      );
    });

    it('creates absolute URLs when `absolute` parameter is true', async () => {
      service.setup(setupDeps);
      const { getUrlForApp } = await service.start(startDeps);

      expect(getUrlForApp('app1', { absolute: true })).toBe('http://localhost/base-path/app/app1');
      expect(getUrlForApp('app2', { path: 'deep/link', absolute: true })).toBe(
        'http://localhost/base-path/app/app2/deep/link'
      );
    });
  });

  describe('navigateToApp', () => {
    it('changes the browser history to /app/:appId', async () => {
      service.setup(setupDeps);

      const { navigateToApp } = await service.start(startDeps);

      await navigateToApp('myTestApp');
      expect(MockHistory.push).toHaveBeenCalledWith('/app/myTestApp', undefined);

      await navigateToApp('myOtherApp');
      expect(MockHistory.push).toHaveBeenCalledWith('/app/myOtherApp', undefined);
    });

    it('changes the browser history for custom appRoutes', async () => {
      const { register } = service.setup(setupDeps);

      register(Symbol(), createApp({ id: 'app2', appRoute: '/custom/path' }));

      const { navigateToApp } = await service.start(startDeps);

      await navigateToApp('myTestApp');
      expect(MockHistory.push).toHaveBeenCalledWith('/app/myTestApp', undefined);

      await navigateToApp('app2');
      expect(MockHistory.push).toHaveBeenCalledWith('/custom/path', undefined);
    });

    it('appends a path if specified', async () => {
      const { register } = service.setup(setupDeps);

      register(Symbol(), createApp({ id: 'app2', appRoute: '/custom/path' }));

      const { navigateToApp } = await service.start(startDeps);

      await navigateToApp('myTestApp', { path: 'deep/link/to/location/2' });
      expect(MockHistory.push).toHaveBeenCalledWith(
        '/app/myTestApp/deep/link/to/location/2',
        undefined
      );

      await navigateToApp('app2', { path: 'deep/link/to/location/2' });
      expect(MockHistory.push).toHaveBeenCalledWith(
        '/custom/path/deep/link/to/location/2',
        undefined
      );
    });

    it('appends a path if specified with hash', async () => {
      const { register } = service.setup(setupDeps);

      register(Symbol(), createApp({ id: 'app2', appRoute: '/custom/path' }));

      const { navigateToApp } = await service.start(startDeps);

      await navigateToApp('myTestApp', { path: '#basic-hash' });
      expect(MockHistory.push).toHaveBeenCalledWith('/app/myTestApp#basic-hash', undefined);

      await navigateToApp('myTestApp', { path: '#/hash/router/path' });
      expect(MockHistory.push).toHaveBeenCalledWith('/app/myTestApp#/hash/router/path', undefined);

      await navigateToApp('app2', { path: '#basic-hash' });
      expect(MockHistory.push).toHaveBeenCalledWith('/custom/path#basic-hash', undefined);

      await navigateToApp('app2', { path: '#/hash/router/path' });
      expect(MockHistory.push).toHaveBeenCalledWith('/custom/path#/hash/router/path', undefined);
    });

    it('preserves trailing slash when path contains a hash', async () => {
      const { register } = service.setup(setupDeps);

      register(Symbol(), createApp({ id: 'app2', appRoute: '/custom/app-path' }));

      const { navigateToApp } = await service.start(startDeps);
      await navigateToApp('app2', { path: '#/' });
      expect(MockHistory.push).toHaveBeenCalledWith('/custom/app-path#/', undefined);
      MockHistory.push.mockClear();

      await navigateToApp('app2', { path: '#/foo/bar/' });
      expect(MockHistory.push).toHaveBeenCalledWith('/custom/app-path#/foo/bar/', undefined);
      MockHistory.push.mockClear();

      await navigateToApp('app2', { path: '/path#/' });
      expect(MockHistory.push).toHaveBeenCalledWith('/custom/app-path/path#/', undefined);
      MockHistory.push.mockClear();

      await navigateToApp('app2', { path: '/path#/hash/' });
      expect(MockHistory.push).toHaveBeenCalledWith('/custom/app-path/path#/hash/', undefined);
      MockHistory.push.mockClear();

      await navigateToApp('app2', { path: '/path/' });
      expect(MockHistory.push).toHaveBeenCalledWith('/custom/app-path/path', undefined);
      MockHistory.push.mockClear();
    });

    it('appends the defaultPath when the path parameter is not specified', async () => {
      const { register } = service.setup(setupDeps);

      register(Symbol(), createApp({ id: 'app1', defaultPath: 'default/path' }));
      register(
        Symbol(),
        createApp({ id: 'app2', appRoute: '/custom-app-path', defaultPath: '/my-base' })
      );

      const { navigateToApp } = await service.start(startDeps);

      await navigateToApp('app1', { path: 'defined-path' });
      expect(MockHistory.push).toHaveBeenCalledWith('/app/app1/defined-path', undefined);

      await navigateToApp('app1', {});
      expect(MockHistory.push).toHaveBeenCalledWith('/app/app1/default/path', undefined);

      await navigateToApp('app2', { path: 'defined-path' });
      expect(MockHistory.push).toHaveBeenCalledWith('/custom-app-path/defined-path', undefined);

      await navigateToApp('app2', {});
      expect(MockHistory.push).toHaveBeenCalledWith('/custom-app-path/my-base', undefined);
    });

    it('includes state if specified', async () => {
      const { register } = service.setup(setupDeps);

      register(Symbol(), createApp({ id: 'app2', appRoute: '/custom/path' }));

      const { navigateToApp } = await service.start(startDeps);

      await navigateToApp('myTestApp', { state: 'my-state' });
      expect(MockHistory.push).toHaveBeenCalledWith('/app/myTestApp', 'my-state');

      await navigateToApp('app2', { state: 'my-state' });
      expect(MockHistory.push).toHaveBeenCalledWith('/custom/path', 'my-state');
    });

    it('updates httpLoadingCount$ while mounting', async () => {
      // Use a memory history so that mounting the component will work
      const { createMemoryHistory } = jest.requireActual('history');
      const history = createMemoryHistory();
      setupDeps.history = history;

      const flushPromises = () => new Promise((resolve) => setImmediate(resolve));
      // Create an app and a promise that allows us to control when the app completes mounting
      const createWaitingApp = (props: Partial<App>): [App, () => void] => {
        let finishMount: () => void;
        const mountPromise = new Promise<void>((resolve) => (finishMount = resolve));
        const app = {
          id: 'some-id',
          title: 'some-title',
          mount: async () => {
            await mountPromise;
            return () => undefined;
          },
          ...props,
        };

        return [app, finishMount!];
      };

      // Create some dummy applications
      const { register } = service.setup(setupDeps);
      const [alphaApp, finishAlphaMount] = createWaitingApp({ id: 'alpha' });
      const [betaApp, finishBetaMount] = createWaitingApp({ id: 'beta' });
      register(Symbol(), alphaApp);
      register(Symbol(), betaApp);

      const { navigateToApp, getComponent } = await service.start(startDeps);
      const httpLoadingCount$ = startDeps.http.addLoadingCountSource.mock.calls[0][0];
      const stop$ = new Subject<void>();
      const currentLoadingCount$ = new BehaviorSubject(0);
      httpLoadingCount$.pipe(takeUntil(stop$)).subscribe(currentLoadingCount$);
      const loadingPromise = httpLoadingCount$.pipe(bufferCount(5), takeUntil(stop$)).toPromise();
      mount(getComponent()!);

      await act(() => navigateToApp('alpha'));
      expect(currentLoadingCount$.value).toEqual(1);
      await act(async () => {
        finishAlphaMount();
        await flushPromises();
      });
      expect(currentLoadingCount$.value).toEqual(0);

      await act(() => navigateToApp('beta'));
      expect(currentLoadingCount$.value).toEqual(1);
      await act(async () => {
        finishBetaMount();
        await flushPromises();
      });
      expect(currentLoadingCount$.value).toEqual(0);

      stop$.next();
      const loadingCounts = await loadingPromise;
      expect(loadingCounts).toMatchInlineSnapshot(`
        Array [
          0,
          1,
          0,
          1,
          0,
        ]
      `);
    });

    it('should call private function shouldNavigate with overlays and the nextAppId', async () => {
      service.setup(setupDeps);

      const shouldNavigateSpy = jest.spyOn(service as any, 'shouldNavigate');
      const { navigateToApp } = await service.start(startDeps);
      await navigateToApp('myTestApp');
      expect(shouldNavigateSpy).toHaveBeenCalledWith(startDeps.overlays, 'myTestApp');

      await navigateToApp('myOtherApp');
      expect(shouldNavigateSpy).toHaveBeenCalledWith(startDeps.overlays, 'myOtherApp');
    });

    it('should call private function shouldNavigate with overlays, nextAppId and skipAppLeave', async () => {
      service.setup(setupDeps);
      const shouldNavigateSpy = jest.spyOn(service as any, 'shouldNavigate');
      const { navigateToApp } = await service.start(startDeps);
      await navigateToApp('myTestApp', { skipAppLeave: true });
      expect(shouldNavigateSpy).not.toHaveBeenCalledWith(startDeps.overlays, 'myTestApp');
    });

    describe('when `replace` option is true', () => {
      it('use `history.replace` instead of `history.push`', async () => {
        service.setup(setupDeps);

        const { navigateToApp } = await service.start(startDeps);

        await navigateToApp('myTestApp', { replace: true });
        expect(MockHistory.replace).toHaveBeenCalledWith('/app/myTestApp', undefined);

        await navigateToApp('myOtherApp', { replace: true });
        expect(MockHistory.replace).toHaveBeenCalledWith('/app/myOtherApp', undefined);
      });

      it('includes state if specified', async () => {
        const { register } = service.setup(setupDeps);

        register(Symbol(), createApp({ id: 'app2', appRoute: '/custom/path' }));

        const { navigateToApp } = await service.start(startDeps);

        await navigateToApp('myTestApp', { state: 'my-state', replace: true });
        expect(MockHistory.replace).toHaveBeenCalledWith('/app/myTestApp', 'my-state');

        await navigateToApp('app2', { state: 'my-state', replace: true });
        expect(MockHistory.replace).toHaveBeenCalledWith('/custom/path', 'my-state');
      });
      it('appends a path if specified', async () => {
        const { register } = service.setup(setupDeps);

        register(Symbol(), createApp({ id: 'app2', appRoute: '/custom/path' }));

        const { navigateToApp } = await service.start(startDeps);

        await navigateToApp('myTestApp', { path: 'deep/link/to/location/2', replace: true });
        expect(MockHistory.replace).toHaveBeenCalledWith(
          '/app/myTestApp/deep/link/to/location/2',
          undefined
        );

        await navigateToApp('app2', { path: 'deep/link/to/location/2', replace: true });
        expect(MockHistory.replace).toHaveBeenCalledWith(
          '/custom/path/deep/link/to/location/2',
          undefined
        );
      });
    });

    describe('when `replace` option is false', () => {
      it('behave as when the option is unspecified', async () => {
        service.setup(setupDeps);

        const { navigateToApp } = await service.start(startDeps);

        await navigateToApp('myTestApp', { replace: false });
        expect(MockHistory.push).toHaveBeenCalledWith('/app/myTestApp', undefined);

        await navigateToApp('myOtherApp', { replace: false });
        expect(MockHistory.push).toHaveBeenCalledWith('/app/myOtherApp', undefined);

        expect(MockHistory.replace).not.toHaveBeenCalled();
      });
    });

    describe('deepLinkId option', () => {
      beforeEach(() => {
        MockHistory.push.mockClear();
      });

      it('preserves trailing slash when path contains a hash', async () => {
        const { register } = service.setup(setupDeps);

        register(
          Symbol(),
          createApp({
            id: 'app1',
            appRoute: '/custom/app-path',
            deepLinks: [{ id: 'dl1', title: 'deep link 1', path: '/deep-link' }],
          })
        );

        const { navigateToApp } = await service.start(startDeps);
        await navigateToApp('app1', { deepLinkId: 'dl1', path: '#/' });
        expect(MockHistory.push).toHaveBeenLastCalledWith(
          '/custom/app-path/deep-link#/',
          undefined
        );

        await navigateToApp('app1', { deepLinkId: 'dl1', path: '#/foo/bar/' });
        expect(MockHistory.push).toHaveBeenLastCalledWith(
          '/custom/app-path/deep-link#/foo/bar/',
          undefined
        );

        await navigateToApp('app1', { deepLinkId: 'dl1', path: '/path#/' });
        expect(MockHistory.push).toHaveBeenLastCalledWith(
          '/custom/app-path/deep-link/path#/',
          undefined
        );

        await navigateToApp('app1', { deepLinkId: 'dl1', path: '/path#/hash/' });
        expect(MockHistory.push).toHaveBeenLastCalledWith(
          '/custom/app-path/deep-link/path#/hash/',
          undefined
        );

        await navigateToApp('app1', { deepLinkId: 'dl1', path: '/path/' });
        expect(MockHistory.push).toHaveBeenLastCalledWith(
          '/custom/app-path/deep-link/path',
          undefined
        );
      });

      it('omits the defaultPath when the deepLinkId parameter is specified', async () => {
        const { register } = service.setup(setupDeps);

        register(
          Symbol(),
          createApp({
            id: 'app1',
            defaultPath: 'default/path',
            deepLinks: [{ id: 'dl1', title: 'deep link 1', path: '/deep-link' }],
          })
        );
        register(
          Symbol(),
          createApp({
            id: 'app2',
            appRoute: '/custom-app-path',
            defaultPath: '/my-default',
            deepLinks: [{ id: 'dl2', title: 'deep link 2', path: '/deep-link-2' }],
          })
        );

        const { navigateToApp } = await service.start(startDeps);

        await navigateToApp('app1', {});
        expect(MockHistory.push).toHaveBeenLastCalledWith('/app/app1/default/path', undefined);

        await navigateToApp('app1', { deepLinkId: 'dl1' });
        expect(MockHistory.push).toHaveBeenLastCalledWith('/app/app1/deep-link', undefined);

        await navigateToApp('app1', { deepLinkId: 'dl1', path: 'some-other-path' });
        expect(MockHistory.push).toHaveBeenLastCalledWith(
          '/app/app1/deep-link/some-other-path',
          undefined
        );

        await navigateToApp('app2', {});
        expect(MockHistory.push).toHaveBeenLastCalledWith('/custom-app-path/my-default', undefined);

        await navigateToApp('app2', { deepLinkId: 'dl2' });
        expect(MockHistory.push).toHaveBeenLastCalledWith(
          '/custom-app-path/deep-link-2',
          undefined
        );

        await navigateToApp('app2', { deepLinkId: 'dl2', path: 'some-other-path' });
        expect(MockHistory.push).toHaveBeenLastCalledWith(
          '/custom-app-path/deep-link-2/some-other-path',
          undefined
        );
      });

      it('ignores the deepLinkId parameter if it is unknown', async () => {
        const { register } = service.setup(setupDeps);

        register(
          Symbol(),
          createApp({
            id: 'app1',
            defaultPath: 'default/path',
            deepLinks: [{ id: 'dl1', title: 'deep link 1', path: '/deep-link' }],
          })
        );

        const { navigateToApp } = await service.start(startDeps);

        await navigateToApp('app1', { deepLinkId: 'dl-unknown' });
        expect(MockHistory.push).toHaveBeenLastCalledWith('/app/app1/default/path', undefined);

        await navigateToApp('app1', { deepLinkId: 'dl-unknown', path: 'some-other-path' });
        expect(MockHistory.push).toHaveBeenLastCalledWith('/app/app1/some-other-path', undefined);
      });
    });
  });

  describe('navigateToUrl', () => {
    it('calls `redirectTo` when the url is not parseable', async () => {
      parseAppUrlMock.mockReturnValue(undefined);
      service.setup(setupDeps);
      const { navigateToUrl } = await service.start(startDeps);

      await navigateToUrl('/not-an-app-path');

      expect(MockHistory.push).not.toHaveBeenCalled();
      expect(setupDeps.redirectTo).toHaveBeenCalledWith('/not-an-app-path');
    });

    it('calls `navigateToApp` when the url is an internal app link', async () => {
      parseAppUrlMock.mockReturnValue({ app: 'foo', path: '/some-path' });
      service.setup(setupDeps);
      const { navigateToUrl } = await service.start(startDeps);

      await navigateToUrl('/an-app-path');

      expect(MockHistory.push).toHaveBeenCalledWith('/app/foo/some-path', undefined);
      expect(setupDeps.redirectTo).not.toHaveBeenCalled();
    });

    describe('navigateToUrl with options', () => {
      let addListenerSpy: jest.SpyInstance;
      let removeListenerSpy: jest.SpyInstance;
      beforeEach(() => {
        addListenerSpy = jest.spyOn(window, 'addEventListener');
        removeListenerSpy = jest.spyOn(window, 'removeEventListener');
      });
      afterEach(() => {
        jest.clearAllMocks();
      });

      it('calls `navigateToApp` with `skipAppLeave` option', async () => {
        parseAppUrlMock.mockReturnValue({ app: 'foo', path: '/some-path' });
        service.setup(setupDeps);
        const { navigateToUrl } = await service.start(startDeps);

        await navigateToUrl('/an-app-path', { skipAppLeave: true });

        expect(MockHistory.push).toHaveBeenCalledWith('/app/foo/some-path', undefined);
        expect(setupDeps.redirectTo).not.toHaveBeenCalled();
      });

      it('calls `redirectTo` when `forceRedirect` option is true', async () => {
        parseAppUrlMock.mockReturnValue({ app: 'foo', path: '/some-path' });
        service.setup(setupDeps);

        const { navigateToUrl } = await service.start(startDeps);

        await navigateToUrl('/an-app-path', { forceRedirect: true });

        expect(addListenerSpy).toHaveBeenCalledTimes(1);
        expect(addListenerSpy).toHaveBeenCalledWith('beforeunload', expect.any(Function));

        expect(setupDeps.redirectTo).toHaveBeenCalledWith('/an-app-path');
        expect(MockHistory.push).not.toHaveBeenCalled();
      });

      it('calls `navigateToApp` with `state` option', async () => {
        parseAppUrlMock.mockReturnValue({ app: 'foo', path: '/some-path' });
        service.setup(setupDeps);
        const { navigateToUrl } = await service.start(startDeps);

        await navigateToUrl('/an-app-path', { state: { toto: 123 } });

        expect(MockHistory.push).toHaveBeenCalledWith('/app/foo/some-path', { toto: 123 });
        expect(setupDeps.redirectTo).not.toHaveBeenCalled();
      });

      it('removes the beforeunload listener and calls `redirectTo` when `forceRedirect` and `skipAppLeave` option are both true', async () => {
        parseAppUrlMock.mockReturnValue({ app: 'foo', path: '/some-path' });
        service.setup(setupDeps);

        const { navigateToUrl } = await service.start(startDeps);

        await navigateToUrl('/an-app-path', { skipAppLeave: true, forceRedirect: true });

        expect(addListenerSpy).toHaveBeenCalledTimes(1);
        expect(addListenerSpy).toHaveBeenCalledWith('beforeunload', expect.any(Function));
        const handler = addListenerSpy.mock.calls[0][1];

        expect(MockHistory.push).toHaveBeenCalledTimes(0);
        expect(setupDeps.redirectTo).toHaveBeenCalledWith('/an-app-path');

        expect(removeListenerSpy).toHaveBeenCalledTimes(1);
        expect(removeListenerSpy).toHaveBeenCalledWith('beforeunload', handler);
      });
    });
  });
});

describe('#stop()', () => {
  let addListenerSpy: jest.SpyInstance;
  let removeListenerSpy: jest.SpyInstance;

  beforeEach(() => {
    addListenerSpy = jest.spyOn(window, 'addEventListener');
    removeListenerSpy = jest.spyOn(window, 'removeEventListener');

    MockHistory.push.mockReset();
    const http = httpServiceMock.createSetupContract({ basePath: '/test' });
    const analytics = analyticsServiceMock.createAnalyticsServiceSetup();
    setupDeps = {
      http,
      analytics,
    };
    startDeps = {
      http,
      overlays: overlayServiceMock.createStartContract(),
      theme: themeServiceMock.createStartContract(),
      customBranding: customBrandingServiceMock.createStartContract(),
      analytics: analyticsServiceMock.createAnalyticsServiceStart(),
    };
    service = new ApplicationService();
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('removes the beforeunload listener', async () => {
    service.setup(setupDeps);
    await service.start(startDeps);
    expect(addListenerSpy).toHaveBeenCalledTimes(1);
    expect(addListenerSpy).toHaveBeenCalledWith('beforeunload', expect.any(Function));
    const handler = addListenerSpy.mock.calls[0][1];
    service.stop();
    expect(removeListenerSpy).toHaveBeenCalledTimes(1);
    expect(removeListenerSpy).toHaveBeenCalledWith('beforeunload', handler);
  });
});

describe('#start() getRegisteredAppsInfo()', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    const http = httpServiceMock.createSetupContract({ basePath: '/base-path' });
    const analytics = analyticsServiceMock.createAnalyticsServiceSetup();
    setupDeps = { http, analytics, redirectTo: jest.fn() };
    startDeps = {
      http,
      overlays: overlayServiceMock.createStartContract(),
      theme: themeServiceMock.createStartContract(),
      customBranding: customBrandingServiceMock.createStartContract(),
      analytics: analyticsServiceMock.createAnalyticsServiceStart(),
    };
    service = new ApplicationService();
  });

  it('attributes each registered app to the plugin that registered it', async () => {
    const discoverPlugin = Symbol('discover');
    const dashboardPlugin = Symbol('dashboard');
    const { register } = service.setup(setupDeps);
    register(discoverPlugin, createApp({ id: 'discover' }));
    register(dashboardPlugin, createApp({ id: 'dashboards' }));

    const { getRegisteredAppsInfo } = await service.start(startDeps);

    expect(getRegisteredAppsInfo()).toEqual([
      { appId: 'discover', owner: discoverPlugin, deepLinkIds: [] },
      { appId: 'dashboards', owner: dashboardPlugin, deepLinkIds: [] },
    ]);
  });

  it('flattens nested deep-link ids that resolve to a path', async () => {
    const owner = Symbol('management');
    const deepLinks: AppDeepLink[] = [
      {
        id: 'transform',
        title: 'Transform',
        path: '/transform',
        deepLinks: [{ id: 'transform_create', title: 'Create', path: '/transform/create' }],
      },
      { id: 'no_path_group', title: 'Group', deepLinks: [] },
    ];
    const { register } = service.setup(setupDeps);
    register(owner, createApp({ id: 'management', deepLinks }));

    const { getRegisteredAppsInfo } = await service.start(startDeps);

    const info = getRegisteredAppsInfo().find(({ appId }) => appId === 'management');
    expect(info?.deepLinkIds).toEqual(['transform', 'transform_create']);
  });
});

describe('two-panel secondary app (POC)', () => {
  const realParseAppUrl = jest.requireActual('./utils').parseAppUrl;

  beforeEach(() => {
    jest.clearAllMocks();
    window.sessionStorage.clear();
    parseAppUrlMock.mockImplementation(realParseAppUrl);
  });

  afterEach(() => {
    window.sessionStorage.clear();
    service?.stop();
  });

  it('mounts ARC over memory history with basePath createHref, routes agent_builder nav, promotes, opens beside, and restores from sessionStorage', async () => {
    const http = httpServiceMock.createSetupContract({ basePath: '/abc/s/myspace' });
    const rootHistory = createHistoryMemory({ initialEntries: ['/app/discover'] });
    const secondaryMount = jest.fn<() => void, [AppSecondaryMountParameters]>(() => () => {});
    const chrome = { fake: 'panel-chrome' };
    const rendering = { fake: 'panel-rendering' };

    const startAppService = async (history = rootHistory) => {
      const appService = new ApplicationService();
      const setup = appService.setup({
        http,
        analytics: analyticsServiceMock.createAnalyticsServiceSetup(),
        history,
        redirectTo: jest.fn(),
      });
      setup.register(Symbol('discover'), createApp({ id: 'discover' }));
      setup.register(Symbol('dashboards'), createApp({ id: 'dashboards' }));
      setup.register(
        Symbol('agent_builder'),
        createApp({
          id: 'agent_builder',
          defaultPath: '/agents',
          secondary: { mount: secondaryMount },
        })
      );
      appService.setSecondaryHostServices({ chrome, rendering });
      const started = await appService.start({
        http,
        overlays: overlayServiceMock.createStartContract(),
        theme: themeServiceMock.createStartContract(),
        customBranding: customBrandingServiceMock.createStartContract(),
        analytics: analyticsServiceMock.createAnalyticsServiceStart(),
      });
      return { appService, started };
    };

    const { appService, started } = await startAppService();
    service = appService;

    // 1. Open secondary ARC next to Discover and verify ScopedHistory + createHref with basePath & space
    started.secondary!.open('agent_builder', { path: '/agents?sidebarCollapsed=true' });
    expect(started.secondary!.isOpen()).toBe(true);

    const wrapper = mount(started.getSecondaryComponent!()!);
    await Promise.resolve();
    expect(secondaryMount).toHaveBeenCalledTimes(1);
    const mountParams = secondaryMount.mock.calls[0][0];
    expect(mountParams.chrome).toBe(chrome);
    expect(mountParams.rendering).toBe(rendering);
    expect(mountParams.history.location.pathname).toBe('/agents');
    expect(mountParams.history.location.search).toBe('?sidebarCollapsed=true');
    expect(mountParams.history.createHref({ pathname: '/manage/agents', search: '?a=1' })).toBe(
      '/abc/s/myspace/app/agent_builder/manage/agents?a=1'
    );

    // 2. navigateToApp('agent_builder', { path }) routes into the secondary panel, leaving primary URL untouched
    await started.navigateToApp('agent_builder', {
      path: '/agents/a1/conversations/c1',
    });
    expect(rootHistory.location.pathname).toBe('/app/discover');
    expect(mountParams.history.location.pathname).toBe('/agents/a1/conversations/c1');

    // 3. Closing and reopening resumes the last secondary conversation in this tab
    started.secondary!.close();
    expect(started.secondary!.isOpen()).toBe(false);
    secondaryMount.mockClear();
    started.secondary!.open('agent_builder');
    await Promise.resolve();
    expect(started.secondary!.isOpen()).toBe(true);
    expect(secondaryMount.mock.calls[0][0].history.location.pathname).toBe(
      '/agents/a1/conversations/c1'
    );

    // 4. Refresh restores the secondary route from sessionStorage
    wrapper.unmount();
    appService.stop();
    secondaryMount.mockClear();

    const restored = await startAppService(
      createHistoryMemory({ initialEntries: ['/app/discover'] })
    );
    service = restored.appService;
    expect(restored.started.secondary!.isOpen()).toBe(true);
    expect(restored.started.secondary?.getCurrentAppId()).toBe('agent_builder');
    const restoredWrapper = mount(restored.started.getSecondaryComponent!()!);
    await Promise.resolve();
    expect(secondaryMount.mock.calls[0][0].history.location.pathname).toBe(
      '/agents/a1/conversations/c1'
    );

    // 5. Left nav Agents link (/app/agent_builder<defaultPath>) promotes ARC to full width
    await restored.started.navigateToApp('agent_builder', { path: '/agents' });
    expect(restored.started.secondary!.isOpen()).toBe(false);
    expect(restored.started.secondary?.getCurrentAppId()).toBeNull();
    expect(restored.started.secondary!.canDock()).toBe(true);
    expect(restored.started.history.location.pathname).toBe(
      '/app/agent_builder/agents/a1/conversations/c1'
    );

    // 5b. dock() returns primary to the last non-secondary app and re-opens ARC at the same route
    secondaryMount.mockClear();
    await restored.started.secondary!.dock();
    expect(restored.started.secondary?.getCurrentAppId()).toBe('agent_builder');
    expect(restored.started.history.location.pathname).toBe('/app/discover');
    expect(restored.started.secondary!.canDock()).toBe(false);
    expect(restored.started.secondary!.isOpen()).toBe(true);
    await Promise.resolve();
    expect(secondaryMount.mock.calls[0][0].history.location.pathname).toBe(
      '/agents/a1/conversations/c1'
    );

    // 5c. Leaving Full view to another app and reopening remembers Full view mode
    await restored.started.secondary!.promote();
    expect(restored.started.secondary!.canDock()).toBe(true);
    await restored.started.navigateToApp('discover');
    expect(restored.started.history.location.pathname).toBe('/app/discover');
    expect(restored.started.secondary!.isOpen()).toBe(false);
    expect(restored.started.secondary!.canDock()).toBe(false);
    restored.started.secondary!.open('agent_builder');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(restored.started.history.location.pathname).toBe(
      '/app/agent_builder/agents/a1/conversations/c1'
    );
    expect(restored.started.secondary!.canDock()).toBe(true);

    // 6. Navigating primary away from ARC and docking ARC in secondary works via navigateToUrl + open
    secondaryMount.mockClear();
    await restored.started.navigateToUrl('/abc/s/myspace/app/discover/saved');
    restored.started.secondary!.open('agent_builder', {
      path: '/agents/a1/conversations/c1',
      mode: 'sideBySide',
    });
    expect(restored.started.history.location.pathname).toBe('/app/discover/saved');
    expect(restored.started.secondary!.isOpen()).toBe(true);
    await Promise.resolve();
    expect(secondaryMount.mock.calls[0][0].history.location.pathname).toBe(
      '/agents/a1/conversations/c1'
    );

    // 7. Navigating to another app keeps the secondary panel open; landing primary on ARC closes it
    await restored.started.navigateToApp('dashboards');
    expect(restored.started.secondary!.isOpen()).toBe(true);
    restored.started.history.push('/app/agent_builder');
    expect(restored.started.secondary!.isOpen()).toBe(false);

    restoredWrapper.unmount();
  });
});
