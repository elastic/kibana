/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BehaviorSubject, firstValueFrom } from 'rxjs';
import { HotkeyManager } from '@tanstack/hotkeys';
import { loggerMock } from '@kbn/logging-mocks';
import { coreContextMock } from '@kbn/core-base-browser-mocks';
import type { HotkeyRegistration, HotkeysStart } from '@kbn/core-hotkeys-browser';
import { HotkeysService } from './hotkeys_service';
import type { HotkeyOverride } from './overrides';

const press = (key: string, init: KeyboardEventInit = {}, target: EventTarget = document) => {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init }));
  target.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true, ...init }));
};

describe('HotkeysService apps', () => {
  let coreContext: ReturnType<typeof coreContextMock.create>;
  let service: HotkeysService;
  let hotkeys: HotkeysStart;
  let currentAppId$: BehaviorSubject<string | undefined>;
  let overrides$: BehaviorSubject<ReadonlyMap<string, HotkeyOverride>>;

  const warnings = () => loggerMock.collect(coreContext.logger).warn.map(([message]) => message);
  const latest = async (): Promise<ReadonlyArray<HotkeyRegistration>> =>
    firstValueFrom(hotkeys.getRegistrations$());

  beforeEach(() => {
    coreContext = coreContextMock.create();
    currentAppId$ = new BehaviorSubject<string | undefined>('discover');
    overrides$ = new BehaviorSubject<ReadonlyMap<string, HotkeyOverride>>(new Map());
    service = new HotkeysService(coreContext);
    service.setup();
    hotkeys = service.start({ currentAppId$, overrides: { overrides$ } });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    service.stop();
    HotkeyManager.resetInstance();
  });

  const registerInApp = (appId: string, handler = jest.fn(), extra: object = {}) => {
    hotkeys.register({
      id: `${appId}:open`,
      keys: 'Control+K',
      label: 'Open',
      scope: 'app',
      appId,
      handler,
      ...extra,
    });
    return handler;
  };

  describe('scope activation', () => {
    it('fires an app hotkey only while the user is in its app', () => {
      const handler = registerInApp('discover');

      press('k', { ctrlKey: true });
      expect(handler).toHaveBeenCalledTimes(1);

      currentAppId$.next('dashboards');
      press('k', { ctrlKey: true });
      expect(handler).toHaveBeenCalledTimes(1);

      currentAppId$.next('discover');
      press('k', { ctrlKey: true });
      expect(handler).toHaveBeenCalledTimes(2);
    });

    it('does not fire while there is no current app', () => {
      const handler = registerInApp('discover');

      currentAppId$.next(undefined);
      press('k', { ctrlKey: true });

      expect(handler).not.toHaveBeenCalled();
    });

    it('lets two apps use the same keys', () => {
      const discover = registerInApp('discover');
      const dashboards = registerInApp('dashboards');

      press('k', { ctrlKey: true });
      currentAppId$.next('dashboards');
      press('k', { ctrlKey: true });

      expect(discover).toHaveBeenCalledTimes(1);
      expect(dashboards).toHaveBeenCalledTimes(1);
    });

    it('fires a hotkey that registers while its app is already current', () => {
      currentAppId$.next('dashboards');
      const handler = registerInApp('dashboards');

      press('k', { ctrlKey: true });

      expect(handler).toHaveBeenCalledTimes(1);
    });

    it('does not restrict global or context hotkeys', () => {
      const global = jest.fn();
      const context = jest.fn();
      hotkeys.register({
        id: 'test:global',
        keys: 'Control+G',
        label: 'Global',
        scope: 'global',
        handler: global,
      });
      hotkeys.register({
        id: 'test:context',
        keys: 'Control+J',
        label: 'Context',
        handler: context,
      });

      currentAppId$.next('dashboards');
      currentAppId$.next(undefined);
      press('g', { ctrlKey: true });
      press('j', { ctrlKey: true });

      expect(global).toHaveBeenCalledTimes(1);
      expect(context).toHaveBeenCalledTimes(1);
    });

    it('treats an app hotkey without an app id as global and warns in development', () => {
      const handler = registerInApp('discover', jest.fn(), { appId: undefined });

      currentAppId$.next('dashboards');
      press('k', { ctrlKey: true });

      expect(handler).toHaveBeenCalledTimes(1);
      expect(warnings()).toEqual([expect.stringContaining('no appId')]);
    });

    it('does not change what discovery reports when the app changes', () => {
      registerInApp('discover');
      const next = jest.fn();
      const subscription = hotkeys.getRegistrations$().subscribe(next);
      next.mockClear();

      currentAppId$.next('dashboards');
      currentAppId$.next('discover');

      expect(next).not.toHaveBeenCalled();
      subscription.unsubscribe();
    });

    it('prefers an app hotkey over a global one with the same keys while in the app', () => {
      const global = jest.fn();
      hotkeys.register({
        id: 'test:global',
        keys: 'Control+K',
        label: 'Global',
        scope: 'global',
        handler: global,
      });
      const app = registerInApp('discover');

      press('k', { ctrlKey: true });
      expect(app).toHaveBeenCalledTimes(1);
      expect(global).not.toHaveBeenCalled();

      currentAppId$.next('dashboards');
      press('k', { ctrlKey: true });
      expect(global).toHaveBeenCalledTimes(1);
    });

    it('stays in its app when it is rebound, updated or overridden', async () => {
      const handler = jest.fn();
      const handle = hotkeys.register({
        id: 'discover:open',
        keys: 'Control+K',
        label: 'Open',
        scope: 'app',
        appId: 'discover',
        handler,
      });

      handle.update({ keys: 'Control+L' });
      currentAppId$.next('dashboards');
      press('l', { ctrlKey: true });
      expect(handler).not.toHaveBeenCalled();

      overrides$.next(new Map([['discover:open', { keys: 'Control+J' }]]));
      press('j', { ctrlKey: true });
      expect(handler).not.toHaveBeenCalled();

      currentAppId$.next('discover');
      press('j', { ctrlKey: true });
      expect(handler).toHaveBeenCalledTimes(1);
      expect(await latest()).toEqual([
        expect.objectContaining({ keys: 'Mod+J', defaultKeys: 'Mod+L', scope: 'app' }),
      ]);
    });

    it('leaves no scope active once the service stops', () => {
      registerInApp('discover');
      // Lowest precedence first: global, then app, then context.
      expect(HotkeyManager.getInstance().scopes.state.active).toEqual([
        'kibana:hotkeyScope:global',
        'kibana:hotkeyScope:app:discover',
        'kibana:hotkeyScope:context',
      ]);

      service.stop();

      expect(HotkeyManager.getInstance().scopes.state.active).toEqual([]);
    });

    it('describes third-party hotkeys by app without listening for them', async () => {
      hotkeys.register({
        kind: '3p',
        id: 'discover:format',
        keys: 'Alt+Shift+F',
        label: 'Format',
        scope: 'app',
        appId: 'discover',
      });

      expect(await latest()).toEqual([
        expect.objectContaining({ kind: '3p', scope: 'app', appId: 'discover' }),
      ]);
      expect(HotkeyManager.getInstance().getRegistrationCount()).toBe(0);
    });
  });

  describe('forApp', () => {
    it('registers hotkeys with the app scope and id', async () => {
      const handler = jest.fn();
      hotkeys.forApp('discover').register({
        id: 'discover:open',
        keys: 'Control+K',
        label: 'Open',
        handler,
      });

      expect(await latest()).toEqual([
        expect.objectContaining({ kind: 'native', scope: 'app', appId: 'discover' }),
      ]);
      press('k', { ctrlKey: true });
      currentAppId$.next('dashboards');
      press('k', { ctrlKey: true });
      expect(handler).toHaveBeenCalledTimes(1);
    });

    it('does not let a definition choose another scope or app', async () => {
      hotkeys.forApp('discover').register({
        id: 'discover:open',
        keys: 'Control+K',
        label: 'Open',
        handler: jest.fn(),
        ...({ scope: 'global', appId: 'dashboards' } as object),
      });

      expect(await latest()).toEqual([
        expect.objectContaining({ scope: 'app', appId: 'discover' }),
      ]);
    });

    it('registers third-party hotkeys too', async () => {
      hotkeys
        .forApp('discover')
        .register({ kind: '3p', id: 'discover:format', keys: 'Alt+Shift+F', label: 'Format' });

      expect(await latest()).toEqual([
        expect.objectContaining({ kind: '3p', scope: 'app', appId: 'discover' }),
      ]);
    });

    it('updates and unregisters through the handle', async () => {
      const handle = hotkeys.forApp('discover').register({
        id: 'discover:open',
        keys: 'Control+K',
        label: 'Open',
        handler: jest.fn(),
      });

      handle.update({ label: 'Open it' });
      expect(await latest()).toEqual([expect.objectContaining({ label: 'Open it' })]);

      handle.unregister();
      expect(await latest()).toEqual([]);
    });

    it('registers several hotkeys and unregisters them together', async () => {
      const unregister = hotkeys.forApp('discover').registerMany([
        { id: 'discover:a', keys: 'Control+A', label: 'A', handler: jest.fn() },
        { kind: '3p', id: 'discover:b', keys: 'Control+B', label: 'B' },
      ]);

      expect((await latest()).map(({ id }) => id)).toEqual(['discover:a', 'discover:b']);

      unregister();
      expect(await latest()).toEqual([]);
    });

    it('registers nothing when one definition in registerMany is invalid', async () => {
      expect(() =>
        hotkeys.forApp('discover').registerMany([
          { id: 'discover:a', keys: 'Control+A', label: 'A', handler: jest.fn() },
          { id: '', keys: 'Control+B', label: 'B', handler: jest.fn() },
        ])
      ).toThrow(/non-empty id/);

      expect(await latest()).toEqual([]);
    });

    it('unregisters everything on dispose, and can be disposed more than once', async () => {
      const scope = hotkeys.forApp('discover');
      scope.register({ id: 'discover:a', keys: 'Control+A', label: 'A', handler: jest.fn() });
      scope.register({ kind: '3p', id: 'discover:b', keys: 'Control+B', label: 'B' });
      hotkeys.register({ id: 'test:other', keys: 'Control+O', label: 'Other', handler: jest.fn() });

      scope.dispose();
      scope.dispose();

      expect((await latest()).map(({ id }) => id)).toEqual(['test:other']);
    });

    it('does not remove a hotkey that another registration replaced', async () => {
      const scope = hotkeys.forApp('discover');
      scope.register({ id: 'discover:open', keys: 'Control+K', label: 'Old', handler: jest.fn() });
      hotkeys.register({
        id: 'discover:open',
        keys: 'Control+K',
        label: 'New',
        handler: jest.fn(),
      });

      scope.dispose();

      expect(await latest()).toEqual([expect.objectContaining({ label: 'New' })]);
    });

    it('registers nothing after it was disposed, and warns in development', async () => {
      const scope = hotkeys.forApp('discover');
      scope.dispose();

      const handle = scope.register({
        id: 'discover:open',
        keys: 'Control+K',
        label: 'Open',
        handler: jest.fn(),
      });

      expect(await latest()).toEqual([]);
      expect(warnings()).toEqual([expect.stringContaining('disposed')]);
      expect(() => handle.unregister()).not.toThrow();
    });

    it('can be used again for the same app after a dispose', async () => {
      hotkeys.forApp('discover').dispose();
      const handler = jest.fn();
      hotkeys
        .forApp('discover')
        .register({ id: 'discover:open', keys: 'Control+K', label: 'Open', handler });

      press('k', { ctrlKey: true });

      expect(handler).toHaveBeenCalledTimes(1);
    });
  });
});
