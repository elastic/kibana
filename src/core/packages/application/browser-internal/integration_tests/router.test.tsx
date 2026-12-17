/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { BehaviorSubject } from 'rxjs';
import type { History } from 'history';
import { createMemoryHistory, createHashHistory } from 'history';

import { analyticsServiceMock } from '@kbn/core-analytics-browser-mocks';
import { themeServiceMock } from '@kbn/core-theme-browser-mocks';
import { AppStatus } from '@kbn/core-application-browser';

import { AppRouter } from '../src/ui';
import type { MockedMounterMap, MockedMounterTuple } from '../src/test_helpers/test_types';
import { createRenderer, createAppMounter, getUnmounter } from './utils';

describe('AppRouter', () => {
  let mounters: MockedMounterMap;
  let globalHistory: History;
  let update: ReturnType<typeof createRenderer>;
  let theme$: ReturnType<typeof themeServiceMock.createTheme$>;
  let scopedAppHistory: History;
  const setAppLeaveHandler = jest.fn();
  const setAppActionMenu = jest.fn();
  const setIsMounting = jest.fn();
  const onLateAppCall = jest.fn();

  const navigate = (path: string) => {
    globalHistory.push(path);
    return update();
  };
  const mockMountersToMounters = () =>
    new Map([...mounters].map(([appId, { mounter }]) => [appId, mounter]));
  const noop = () => undefined;

  const mountersToAppStatus$ = () => {
    return new BehaviorSubject(
      new Map(
        [...mounters.keys()].map((id) => [
          id,
          id.startsWith('disabled') ? AppStatus.inaccessible : AppStatus.accessible,
        ])
      )
    );
  };

  const mockAnalytics = analyticsServiceMock.createAnalyticsServiceStart();

  const createMountersRenderer = () =>
    createRenderer(
      <AppRouter
        analytics={mockAnalytics}
        history={globalHistory}
        mounters={mockMountersToMounters()}
        appStatuses$={mountersToAppStatus$()}
        setAppLeaveHandler={setAppLeaveHandler}
        setAppActionMenu={setAppActionMenu}
        setIsMounting={setIsMounting}
        setAppNotFoundState={noop}
        onLateAppCall={onLateAppCall}
        theme$={theme$}
      />
    );

  beforeEach(() => {
    setAppLeaveHandler.mockClear();
    setAppActionMenu.mockClear();
    setIsMounting.mockClear();
    onLateAppCall.mockClear();

    mounters = new Map([
      createAppMounter({ appId: 'app1', html: '<span>App 1</span>' }),
      createAppMounter({ appId: 'app2', html: '<div>App 2</div>' }),
      createAppMounter({
        appId: 'app3',
        html: '<div>Chromeless A</div>',
        appRoute: '/chromeless-a/path',
      }),
      createAppMounter({
        appId: 'app4',
        html: '<div>Chromeless B</div>',
        appRoute: '/chromeless-b/path',
      }),
      createAppMounter({ appId: 'disabledApp', html: '<div>Disabled app</div>' }),
      createAppMounter({
        appId: 'scopedApp',
        extraMountHook: ({ history }) => {
          scopedAppHistory = history;
          history.push('/subpath');
        },
      }),
      createAppMounter({
        appId: 'app5',
        html: '<div>App 5</div>',
        appRoute: '/app/my-app/app5',
      }),
      createAppMounter({
        appId: 'app6',
        html: '<div>App 6</div>',
        appRoute: '/app/my-app/app6',
      }),
    ] as MockedMounterTuple[]);
    theme$ = themeServiceMock.createTheme$();
    globalHistory = createMemoryHistory();
    update = createMountersRenderer();
  });

  it('calls mount handler with the correct parameters', async () => {
    const app1 = mounters.get('app1')!;

    await navigate('/app/app1');

    expect(app1.mounter.mount).toHaveBeenCalledTimes(1);
    expect(app1.mounter.mount).toHaveBeenCalledWith(
      expect.objectContaining({
        appBasePath: '/app/app1',
        theme$,
      })
    );
  });

  it('cleans up an app whose mount resolves after navigating away', async () => {
    const { mounter, unmount } = mounters.get('app1')!;
    let resolveMount = () => {};
    const mountPromise = new Promise<void>((resolve) => {
      resolveMount = resolve;
    });
    let listenerRegistered = false;

    mounter.mount.mockImplementation(async ({ history }) => {
      await mountPromise;
      history.listen(jest.fn());
      listenerRegistered = true;
      return unmount;
    });

    await navigate('/app/app1');
    await navigate('/app/app2');

    resolveMount();
    await update();

    expect(listenerRegistered).toBe(true);
    expect(unmount).toHaveBeenCalledTimes(1);
  });

  it('ignores app callbacks from a mount that resolves after navigating away', async () => {
    const { mounter } = mounters.get('app1')!;
    let resolveMount = () => {};
    const mountPromise = new Promise<void>((resolve) => {
      resolveMount = resolve;
    });

    mounter.mount.mockImplementation(async ({ onAppLeave, setHeaderActionMenu }) => {
      await mountPromise;
      onAppLeave(jest.fn());
      setHeaderActionMenu(undefined);
      return () => undefined;
    });

    await navigate('/app/app1');
    await navigate('/app/app2');

    resolveMount();
    await update();

    expect(setAppLeaveHandler).not.toHaveBeenCalled();
    expect(setAppActionMenu).not.toHaveBeenCalled();
  });

  it('lets a late mount use its history without navigating away from the next app', async () => {
    const { mounter, unmount } = mounters.get('app1')!;
    let resolveMount = () => {};
    const mountPromise = new Promise<void>((resolve) => {
      resolveMount = resolve;
    });
    let href: string | undefined;
    let pathname: string | undefined;

    mounter.mount.mockImplementation(async ({ history }) => {
      await mountPromise;
      history.listen(jest.fn());
      ({ pathname } = history.location);
      href = history.createHref({ pathname: '/page' });
      history.replace('/redirected');
      history.push('/pushed');
      return unmount;
    });

    await navigate('/app/app1/settings');
    await navigate('/app/app2');

    resolveMount();
    await update();

    expect(pathname).toEqual('/settings');
    expect(href).toEqual('/app/app1/page');
    expect(globalHistory.location.pathname).toEqual('/app/app2');
    expect(unmount).toHaveBeenCalledTimes(1);
  });

  it('reports each kind of late call once per mount', async () => {
    const { mounter } = mounters.get('app1')!;
    let resolveMount = () => {};
    const mountPromise = new Promise<void>((resolve) => {
      resolveMount = resolve;
    });

    mounter.mount.mockImplementation(async ({ history, onAppLeave, setHeaderActionMenu }) => {
      await mountPromise;
      history.createHref({ pathname: '/a' });
      history.createHref({ pathname: '/b' });
      history.replace('/c');
      onAppLeave(jest.fn());
      onAppLeave(jest.fn());
      setHeaderActionMenu(undefined);
      return () => undefined;
    });

    await navigate('/app/app1');
    await navigate('/app/app2');

    resolveMount();
    await update();

    expect(onLateAppCall.mock.calls).toEqual([
      ['app1', 'history.createHref'],
      ['app1', 'history.replace'],
      ['app1', 'onAppLeave'],
      ['app1', 'setHeaderActionMenu'],
    ]);
  });

  it('forwards the calls an app makes while unmounting', async () => {
    const { mounter } = mounters.get('app1')!;
    const leaveHandler = jest.fn();
    const resetLeaveHandler = jest.fn();

    mounter.mount.mockImplementation(async ({ onAppLeave, setHeaderActionMenu }) => {
      onAppLeave(leaveHandler);
      return () => {
        onAppLeave(resetLeaveHandler);
        setHeaderActionMenu(undefined);
      };
    });

    await navigate('/app/app1');
    await navigate('/app/unknown');

    expect(setAppLeaveHandler).toHaveBeenLastCalledWith('app1', resetLeaveHandler);
    expect(setAppActionMenu).toHaveBeenLastCalledWith('app1', undefined);
    expect(onLateAppCall).not.toHaveBeenCalled();
  });

  it('does not let a late mount clear the next app loading state', async () => {
    const app1 = mounters.get('app1')!;
    const app2 = mounters.get('app2')!;
    let resolveApp1Mount = () => {};
    let resolveApp2Mount = () => {};
    const app1MountPromise = new Promise<void>((resolve) => {
      resolveApp1Mount = resolve;
    });
    const app2MountPromise = new Promise<void>((resolve) => {
      resolveApp2Mount = resolve;
    });

    app1.mounter.mount.mockImplementation(async ({ history }) => {
      await app1MountPromise;
      history.listen(jest.fn());
      return app1.unmount;
    });
    app2.mounter.mount.mockImplementation(async ({ history }) => {
      await app2MountPromise;
      history.listen(jest.fn());
      return app2.unmount;
    });

    await navigate('/app/app1');
    await navigate('/app/app2');

    expect(setIsMounting.mock.calls).toEqual([[true], [false], [true]]);

    resolveApp1Mount();
    await update();

    expect(setIsMounting.mock.calls).toEqual([[true], [false], [true]]);
    expect(app1.unmount).toHaveBeenCalledTimes(1);

    resolveApp2Mount();
    await update();

    expect(setIsMounting.mock.calls).toEqual([[true], [false], [true], [false]]);
  });

  it('calls mount handler and returned unmount function when navigating between apps', async () => {
    const app1 = mounters.get('app1')!;
    const app2 = mounters.get('app2')!;
    let dom = await navigate('/app/app1');

    expect(app1.mounter.mount).toHaveBeenCalled();
    expect(dom?.queryByText('basename: /app/app1')).toBeDefined();
    expect(dom?.queryByText('App 1')).toBeDefined();

    const app1Unmount = await getUnmounter(app1);
    dom = await navigate('/app/app2');

    expect(app1Unmount).toHaveBeenCalled();
    expect(app2.mounter.mount).toHaveBeenCalled();
    expect(dom?.queryByText('basename: /app/app2')).toBeDefined();
    expect(dom?.queryByText('App 2')).toBeDefined();
  });

  it('can navigate between standard application and one with custom appRoute', async () => {
    const standardApp = mounters.get('app1')!;
    const chromelessApp = mounters.get('app3')!;
    let dom = await navigate('/app/app1');

    expect(standardApp.mounter.mount).toHaveBeenCalled();
    expect(dom?.queryByText('basename: /app/app1')).toBeDefined();
    expect(dom?.queryByText('App 1')).toBeDefined();

    const standardAppUnmount = await getUnmounter(standardApp);
    dom = await navigate('/chromeless-a/path');

    expect(standardAppUnmount).toHaveBeenCalled();
    expect(chromelessApp.mounter.mount).toHaveBeenCalled();
    expect(dom?.queryByText('basename: /chromeless-a/path')).toBeDefined();
    expect(dom?.queryByText('Chromeless A')).toBeDefined();

    const chromelessAppUnmount = await getUnmounter(standardApp);
    dom = await navigate('/app/app1');

    expect(chromelessAppUnmount).toHaveBeenCalled();
    expect(standardApp.mounter.mount).toHaveBeenCalledTimes(2);
    expect(dom?.queryByText('basename: /app/app1')).toBeDefined();
    expect(dom?.queryByText('App 1')).toBeDefined();
  });

  it('can navigate between two applications with custom appRoutes', async () => {
    const chromelessAppA = mounters.get('app3')!;
    const chromelessAppB = mounters.get('app4')!;
    let dom = await navigate('/chromeless-a/path');

    expect(chromelessAppA.mounter.mount).toHaveBeenCalled();
    expect(dom?.queryByText('basename: /chromeless-a/path')).toBeDefined();
    expect(dom?.queryByText('Chromeless A')).toBeDefined();

    const chromelessAppAUnmount = await getUnmounter(chromelessAppA);
    dom = await navigate('/chromeless-b/path');

    expect(chromelessAppAUnmount).toHaveBeenCalled();
    expect(chromelessAppB.mounter.mount).toHaveBeenCalled();
    expect(dom?.queryByText('basename: /chromeless-b/path')).toBeDefined();
    expect(dom?.queryByText('Chromeless B')).toBeDefined();

    const chromelessAppBUnmount = await getUnmounter(chromelessAppB);
    dom = await navigate('/chromeless-a/path');

    expect(chromelessAppBUnmount).toHaveBeenCalled();
    expect(chromelessAppA.mounter.mount).toHaveBeenCalledTimes(2);
    expect(dom?.queryByText('basename: /chromeless-a/path')).toBeDefined();
    expect(dom?.queryByText('Chromeless A')).toBeDefined();
  });

  it('should not mount when partial route path matches', async () => {
    mounters.set(
      ...createAppMounter({
        appId: 'spaces',
        html: '<div>Custom Space</div>',
        appRoute: '/spaces/fake-login',
      })
    );
    mounters.set(
      ...createAppMounter({
        appId: 'login',
        html: '<div>Login Page</div>',
        appRoute: '/fake-login',
      })
    );
    globalHistory = createMemoryHistory();
    update = createMountersRenderer();

    await navigate('/fake-login');

    expect(mounters.get('spaces')!.mounter.mount).not.toHaveBeenCalled();
    expect(mounters.get('login')!.mounter.mount).toHaveBeenCalled();
  });

  it('should not mount when partial route path has higher specificity', async () => {
    mounters.set(
      ...createAppMounter({
        appId: 'login',
        html: '<div>Login Page</div>',
        appRoute: '/fake-login',
      })
    );
    mounters.set(
      ...createAppMounter({
        appId: 'spaces',
        html: '<div>Custom Space</div>',
        appRoute: '/spaces/fake-login',
      })
    );
    globalHistory = createMemoryHistory();
    update = createMountersRenderer();

    await navigate('/spaces/fake-login');

    expect(mounters.get('spaces')!.mounter.mount).toHaveBeenCalled();
    expect(mounters.get('login')!.mounter.mount).not.toHaveBeenCalled();
  });

  it('should mount an exact route app only when the path is an exact match', async () => {
    mounters.set(
      ...createAppMounter({
        appId: 'exactApp',
        html: '<div>exact app</div>',
        exactRoute: true,
        appRoute: '/app/exact-app',
      })
    );

    globalHistory = createMemoryHistory();
    update = createMountersRenderer();

    await navigate('/app/exact-app/some-path');

    expect(mounters.get('exactApp')!.mounter.mount).not.toHaveBeenCalled();

    await navigate('/app/exact-app');

    expect(mounters.get('exactApp')!.mounter.mount).toHaveBeenCalledTimes(1);
  });

  it('should mount an an app with a route nested in an exact route app', async () => {
    mounters.set(
      ...createAppMounter({
        appId: 'exactApp',
        html: '<div>exact app</div>',
        exactRoute: true,
        appRoute: '/app/exact-app',
      })
    );
    mounters.set(
      ...createAppMounter({
        appId: 'nestedApp',
        html: '<div>nested app</div>',
        appRoute: '/app/exact-app/another-app',
      })
    );
    globalHistory = createMemoryHistory();
    update = createMountersRenderer();

    await navigate('/app/exact-app/another-app');

    expect(mounters.get('exactApp')!.mounter.mount).not.toHaveBeenCalled();
    expect(mounters.get('nestedApp')!.mounter.mount).toHaveBeenCalledTimes(1);
  });

  it('should not remount when changing pages within app', async () => {
    const { mounter, unmount } = mounters.get('app1')!;
    await navigate('/app/app1/page1');
    expect(mounter.mount).toHaveBeenCalledTimes(1);

    // Navigating to page within app does not trigger re-render
    await navigate('/app/app1/page2');
    expect(mounter.mount).toHaveBeenCalledTimes(1);
    expect(unmount).not.toHaveBeenCalled();
  });

  it('should not remount when going back within app', async () => {
    const { mounter, unmount } = mounters.get('app1')!;
    await navigate('/app/app1/page1');
    expect(mounter.mount).toHaveBeenCalledTimes(1);

    // Hitting back button within app does not trigger re-render
    await navigate('/app/app1/page2');
    globalHistory.goBack();
    await update();
    expect(mounter.mount).toHaveBeenCalledTimes(1);
    expect(unmount).not.toHaveBeenCalled();
  });

  it('allows multiple apps with the same `/app/appXXX` appRoute prefix', async () => {
    await navigate('/app/my-app/app5/path');
    expect(mounters.get('app5')!.mounter.mount).toHaveBeenCalledTimes(1);
    expect(mounters.get('app6')!.mounter.mount).toHaveBeenCalledTimes(0);

    await navigate('/app/my-app/app6/another-path');
    expect(mounters.get('app5')!.mounter.mount).toHaveBeenCalledTimes(1);
    expect(mounters.get('app6')!.mounter.mount).toHaveBeenCalledTimes(1);
  });

  it('should not remount when when changing pages within app using hash history', async () => {
    globalHistory = createHashHistory();
    update = createMountersRenderer();

    const { mounter, unmount } = mounters.get('app1')!;
    await navigate('/app/app1/page1');
    expect(mounter.mount).toHaveBeenCalledTimes(1);

    // Changing hash history does not trigger re-render
    await navigate('/app/app1/page2');
    expect(mounter.mount).toHaveBeenCalledTimes(1);
    expect(unmount).not.toHaveBeenCalled();
  });

  it('should unmount when changing between apps', async () => {
    const { mounter, unmount } = mounters.get('app1')!;
    await navigate('/app/app1/page1');
    expect(mounter.mount).toHaveBeenCalledTimes(1);

    // Navigating to other app triggers unmount
    await navigate('/app/app2/page1');
    expect(unmount).toHaveBeenCalledTimes(1);
  });

  it('pushes global history changes to inner scoped history', async () => {
    const scopedApp = mounters.get('scopedApp');
    await navigate('/app/scopedApp');

    // Verify that internal app's redirect propagated
    expect(scopedApp?.mounter.mount).toHaveBeenCalledTimes(1);
    expect(scopedAppHistory.location.pathname).toEqual('/subpath');
    expect(globalHistory.location.pathname).toEqual('/app/scopedApp/subpath');

    // Simulate user clicking on navlink again to return to app root
    globalHistory.push('/app/scopedApp');
    // Should not call mount again
    expect(scopedApp?.mounter.mount).toHaveBeenCalledTimes(1);
    expect(scopedApp?.unmount).not.toHaveBeenCalled();
    // Inner scoped history should be synced
    expect(scopedAppHistory.location.pathname).toEqual('');

    // Make sure going back to subpath works
    globalHistory.goBack();
    expect(scopedApp?.mounter.mount).toHaveBeenCalledTimes(1);
    expect(scopedApp?.unmount).not.toHaveBeenCalled();
    expect(scopedAppHistory.location.pathname).toEqual('/subpath');
    expect(globalHistory.location.pathname).toEqual('/app/scopedApp/subpath');
  });

  it('displays error page if no app is found', async () => {
    const dom = await navigate('/app/unknown');

    expect(dom?.queryByTestId('appNotFoundPageContent')).toBeDefined();
  });

  it('displays error page if app is inaccessible', async () => {
    const dom = await navigate('/app/disabledApp');

    expect(dom?.queryByTestId('appNotFoundPageContent')).toBeDefined();
  });
});
