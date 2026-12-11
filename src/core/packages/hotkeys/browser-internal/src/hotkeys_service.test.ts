/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { HotkeyManager } from '@tanstack/hotkeys';
import { BehaviorSubject, firstValueFrom } from 'rxjs';
import { loggerMock } from '@kbn/logging-mocks';
import { coreContextMock } from '@kbn/core-base-browser-mocks';
import type { HotkeyRegistration, HotkeysStart } from '@kbn/core-hotkeys-browser';
import { HotkeysService } from './hotkeys_service';

const currentAppId$ = new BehaviorSubject<string | undefined>(undefined);

const press = (key: string, init: KeyboardEventInit = {}, target: EventTarget = document) => {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init }));
  target.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true, ...init }));
};

describe('HotkeysService', () => {
  let coreContext: ReturnType<typeof coreContextMock.create>;
  let service: HotkeysService;
  let hotkeys: HotkeysStart;

  const warnings = () => loggerMock.collect(coreContext.logger).warn.map(([message]) => message);
  const latest = async (): Promise<ReadonlyArray<HotkeyRegistration>> =>
    firstValueFrom(hotkeys.getRegistrations$());

  const setUp = (options?: { production?: boolean }) => {
    coreContext = coreContextMock.create(options);
    service = new HotkeysService(coreContext);
    service.setup();
    hotkeys = service.start({ currentAppId$ });
  };

  beforeEach(() => setUp());

  afterEach(() => {
    jest.restoreAllMocks();
    service.stop();
    HotkeyManager.resetInstance();
  });

  describe('register', () => {
    it('runs the handler when the keys are pressed', () => {
      const handler = jest.fn();
      hotkeys.register({ id: 'test:open', keys: 'Control+K', label: 'Open', handler });

      press('k', { ctrlKey: true });

      expect(handler).toHaveBeenCalledTimes(1);
      expect(handler).toHaveBeenCalledWith(expect.any(KeyboardEvent));
    });

    it('supports sequences', () => {
      const handler = jest.fn();
      hotkeys.register({ id: 'test:goto', keys: ['G', 'D'], label: 'Go to', handler });

      press('g');
      press('d');

      expect(handler).toHaveBeenCalledTimes(1);
    });

    it('does not run the handler while disabled', () => {
      const handler = jest.fn();
      hotkeys.register({
        id: 'test:open',
        keys: 'Control+K',
        label: 'Open',
        handler,
        enabled: false,
      });

      press('k', { ctrlKey: true });

      expect(handler).not.toHaveBeenCalled();
    });

    it('listens on the given target only', () => {
      const element = document.createElement('div');
      document.body.appendChild(element);
      const handler = jest.fn();
      hotkeys.register({
        id: 'test:local',
        keys: 'Control+K',
        label: 'Local',
        handler,
        target: element,
      });

      press('k', { ctrlKey: true });
      expect(handler).not.toHaveBeenCalled();

      press('k', { ctrlKey: true }, element);
      expect(handler).toHaveBeenCalledTimes(1);
      element.remove();
    });

    it('registers nothing for a `null` target', async () => {
      const handler = jest.fn();
      const handle = hotkeys.register({
        id: 'test:missing',
        keys: 'Control+K',
        label: 'Missing',
        handler,
        target: null,
      });

      press('k', { ctrlKey: true });

      expect(handler).not.toHaveBeenCalled();
      expect(await latest()).toEqual([]);
      expect(() => {
        handle.update({ enabled: false });
        handle.unregister();
      }).not.toThrow();
    });

    it('registers nothing and warns in development for invalid keys', async () => {
      jest.spyOn(console, 'warn').mockImplementation(() => {});
      const handle = hotkeys.register({
        id: 'test:invalid',
        keys: 'Ctl+K' as never,
        label: 'Invalid',
        handler: jest.fn(),
      });

      expect(await latest()).toEqual([]);
      expect(warnings()).toEqual(expect.arrayContaining([expect.stringContaining('test:invalid')]));
      expect(() => handle.unregister()).not.toThrow();
    });

    it('throws for an empty id', () => {
      expect(() =>
        hotkeys.register({ id: ' ', keys: 'Control+K', label: 'Nope', handler: jest.fn() })
      ).toThrow(/non-empty id/);
    });
  });

  describe('duplicate ids', () => {
    it('lets the last registration win and warns in development', async () => {
      const first = jest.fn();
      const second = jest.fn();
      hotkeys.register({ id: 'test:open', keys: 'Control+K', label: 'First', handler: first });
      hotkeys.register({ id: 'test:open', keys: 'Control+J', label: 'Second', handler: second });

      press('k', { ctrlKey: true });
      press('j', { ctrlKey: true });

      expect(first).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledTimes(1);
      expect(await latest()).toEqual([
        expect.objectContaining({ id: 'test:open', label: 'Second' }),
      ]);
      expect(warnings()).toEqual([expect.stringContaining('test:open')]);
    });

    it('does not warn in production', () => {
      setUp({ production: true });
      hotkeys.register({ id: 'test:open', keys: 'Control+K', label: 'First', handler: jest.fn() });
      hotkeys.register({ id: 'test:open', keys: 'Control+K', label: 'Second', handler: jest.fn() });

      expect(warnings()).toEqual([]);
    });

    it('ignores a stale handle', async () => {
      const stale = hotkeys.register({
        id: 'test:open',
        keys: 'Control+K',
        label: 'First',
        handler: jest.fn(),
      });
      const handler = jest.fn();
      hotkeys.register({ id: 'test:open', keys: 'Control+K', label: 'Second', handler });

      stale.update({ label: 'Stale' });
      stale.unregister();

      press('k', { ctrlKey: true });
      expect(handler).toHaveBeenCalledTimes(1);
      expect(await latest()).toEqual([expect.objectContaining({ label: 'Second' })]);
    });
  });

  describe('handle', () => {
    it('unregisters, and can do so more than once', async () => {
      const handler = jest.fn();
      const handle = hotkeys.register({
        id: 'test:open',
        keys: 'Control+K',
        label: 'Open',
        handler,
      });

      handle.unregister();
      handle.unregister();
      press('k', { ctrlKey: true });

      expect(handler).not.toHaveBeenCalled();
      expect(await latest()).toEqual([]);
    });

    it('swaps the handler without re-registering', () => {
      const first = jest.fn();
      const second = jest.fn();
      const handle = hotkeys.register({
        id: 'test:open',
        keys: 'Control+K',
        label: 'Open',
        handler: first,
      });

      handle.update({ handler: second });
      press('k', { ctrlKey: true });

      expect(first).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledTimes(1);
    });

    it('toggles enabled', async () => {
      const handler = jest.fn();
      const handle = hotkeys.register({
        id: 'test:open',
        keys: 'Control+K',
        label: 'Open',
        handler,
      });

      handle.update({ enabled: false });
      press('k', { ctrlKey: true });
      expect(handler).not.toHaveBeenCalled();
      expect(await latest()).toEqual([expect.objectContaining({ enabled: false })]);

      handle.update({ enabled: true });
      press('k', { ctrlKey: true });
      expect(handler).toHaveBeenCalledTimes(1);
    });

    it('updates the label and description and leaves the rest alone', async () => {
      const handle = hotkeys.register({
        id: 'test:open',
        keys: 'Control+K',
        label: 'Open',
        description: 'Opens it',
        group: 'Test',
        handler: jest.fn(),
      });

      handle.update({ label: 'Open it' });

      expect(await latest()).toEqual([
        expect.objectContaining({
          label: 'Open it',
          description: 'Opens it',
          group: 'Test',
          enabled: true,
        }),
      ]);
    });

    it('rebinds to new keys', async () => {
      const handler = jest.fn();
      const handle = hotkeys.register({
        id: 'test:open',
        keys: 'Control+K',
        label: 'Open',
        handler,
      });

      handle.update({ keys: 'Control+J' });
      press('k', { ctrlKey: true });
      expect(handler).not.toHaveBeenCalled();
      press('j', { ctrlKey: true });
      expect(handler).toHaveBeenCalledTimes(1);

      expect(await latest()).toEqual([
        expect.objectContaining({ id: 'test:open', keys: 'Mod+J', defaultKeys: 'Mod+J' }),
      ]);

      handle.unregister();
      expect(await latest()).toEqual([]);
    });

    it('keeps the current keys when the new ones are invalid', async () => {
      jest.spyOn(console, 'warn').mockImplementation(() => {});
      const handler = jest.fn();
      const handle = hotkeys.register({
        id: 'test:open',
        keys: 'Control+K',
        label: 'Open',
        handler,
      });

      handle.update({ keys: 'Ctl+J' as never });
      press('k', { ctrlKey: true });

      expect(handler).toHaveBeenCalledTimes(1);
      expect(await latest()).toEqual([expect.objectContaining({ keys: 'Mod+K' })]);
    });
  });

  describe('registerMany', () => {
    it('registers every definition and unregisters them together', async () => {
      const unregister = hotkeys.registerMany([
        { id: 'test:a', keys: 'Control+A', label: 'A', handler: jest.fn() },
        { id: 'test:b', keys: 'Control+B', label: 'B', handler: jest.fn() },
      ]);

      expect((await latest()).map(({ id }) => id)).toEqual(['test:a', 'test:b']);

      unregister();
      expect(await latest()).toEqual([]);
    });

    it('registers nothing when one definition is invalid', async () => {
      expect(() =>
        hotkeys.registerMany([
          { id: 'test:a', keys: 'Control+A', label: 'A', handler: jest.fn() },
          { id: '', keys: 'Control+B', label: 'B', handler: jest.fn() },
        ])
      ).toThrow(/non-empty id/);

      expect(await latest()).toEqual([]);
    });
  });

  describe('getRegistrations$', () => {
    it('projects what is registered', async () => {
      hotkeys.register({
        id: 'discover:toggleSidebar',
        keys: 'Control+B',
        label: 'Toggle sidebar',
        description: 'Shows or hides the sidebar',
        scope: 'app',
        appId: 'discover',
        featureId: 'discover:sidebar',
        group: 'Layout',
        handler: jest.fn(),
      });

      expect(await latest()).toEqual([
        {
          kind: 'native',
          id: 'discover:toggleSidebar',
          keys: 'Mod+B',
          defaultKeys: 'Mod+B',
          label: 'Toggle sidebar',
          description: 'Shows or hides the sidebar',
          scope: 'app',
          appId: 'discover',
          featureId: 'discover:sidebar',
          group: 'Layout',
          enabled: true,
          userDisabled: false,
          editable: true,
          characterKey: false,
        },
      ]);
    });

    it('normalizes the declared keys and defaults the scope to `context`', async () => {
      hotkeys.register({
        id: 'test:help',
        keys: { key: '/', shift: true },
        label: 'Help',
        handler: jest.fn(),
      });

      expect(await latest()).toEqual([
        expect.objectContaining({ keys: 'Shift+/', defaultKeys: 'Shift+/', scope: 'context' }),
      ]);
    });

    it('emits when something is registered or unregistered', () => {
      const emissions: number[] = [];
      const subscription = hotkeys
        .getRegistrations$()
        .subscribe((registrations) => emissions.push(registrations.length));

      const handle = hotkeys.register({
        id: 'test:open',
        keys: 'Control+K',
        label: 'Open',
        handler: jest.fn(),
      });
      handle.unregister();

      expect(emissions).toEqual([0, 1, 0]);
      subscription.unsubscribe();
    });

    it('does not emit when a hotkey fires', () => {
      hotkeys.register({ id: 'test:open', keys: 'Control+K', label: 'Open', handler: jest.fn() });
      const next = jest.fn();
      const subscription = hotkeys.getRegistrations$().subscribe(next);
      next.mockClear();

      press('k', { ctrlKey: true });
      press('k', { ctrlKey: true });

      expect(next).not.toHaveBeenCalled();
      subscription.unsubscribe();
    });

    it('ignores registrations that were not made through the service', async () => {
      const outside = HotkeyManager.getInstance().register('Control+Q', jest.fn());
      hotkeys.register({ id: 'test:open', keys: 'Control+K', label: 'Open', handler: jest.fn() });

      expect((await latest()).map(({ id }) => id)).toEqual(['test:open']);
      outside.unregister();
    });
  });

  describe('accessibility (WCAG 2.1.4)', () => {
    it('keeps a page-wide character-key shortcut editable and warns', async () => {
      hotkeys.register({
        id: 'test:next',
        keys: 'J',
        label: 'Next',
        handler: jest.fn(),
        editable: false,
      });

      expect(await latest()).toEqual([
        expect.objectContaining({ editable: true, characterKey: true }),
      ]);
      expect(warnings()).toEqual([expect.stringContaining('WCAG 2.1.4')]);
    });

    it('honors `editable: false` for a shortcut that is active only while its element has focus', async () => {
      const element = document.createElement('div');
      hotkeys.register({
        id: 'test:next',
        keys: 'J',
        label: 'Next',
        handler: jest.fn(),
        editable: false,
        target: element,
      });

      expect(await latest()).toEqual([
        expect.objectContaining({ editable: false, characterKey: false }),
      ]);
      expect(warnings()).toEqual([]);
    });

    it('honors `editable: false` for shortcuts that are not character keys', async () => {
      hotkeys.register({
        id: 'test:save',
        keys: 'Control+S',
        label: 'Save',
        handler: jest.fn(),
        editable: false,
      });

      expect(await latest()).toEqual([
        expect.objectContaining({ editable: false, characterKey: false }),
      ]);
    });

    it('re-applies the rule when a hotkey is rebound to a character key', async () => {
      const handle = hotkeys.register({
        id: 'test:save',
        keys: 'Control+S',
        label: 'Save',
        handler: jest.fn(),
        editable: false,
      });

      handle.update({ keys: 'S' });

      expect(await latest()).toEqual([
        expect.objectContaining({ keys: 'S', editable: true, characterKey: true }),
      ]);
    });
  });

  describe('stop', () => {
    it('unregisters what the service registered and leaves the manager alone', () => {
      const handler = jest.fn();
      const outside = jest.fn();
      hotkeys.register({ id: 'test:open', keys: 'Control+K', label: 'Open', handler });
      HotkeyManager.getInstance().register('Control+Q', outside);

      service.stop();
      press('k', { ctrlKey: true });
      press('q', { ctrlKey: true });

      expect(handler).not.toHaveBeenCalled();
      expect(outside).toHaveBeenCalledTimes(1);
    });
  });
});
