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

describe('HotkeysService conflicts', () => {
  let coreContext: ReturnType<typeof coreContextMock.create>;
  let service: HotkeysService;
  let hotkeys: HotkeysStart;
  let overrides$: BehaviorSubject<ReadonlyMap<string, HotkeyOverride>>;
  let consoleWarn: jest.SpyInstance;

  const setUp = (options?: { production?: boolean }) => {
    coreContext = coreContextMock.create(options);
    overrides$ = new BehaviorSubject<ReadonlyMap<string, HotkeyOverride>>(new Map());
    service = new HotkeysService(coreContext);
    service.setup();
    hotkeys = service.start({
      currentAppId$: new BehaviorSubject<string | undefined>(undefined),
      overrides: { overrides$ },
    });
  };
  const warnings = () =>
    loggerMock.collect(coreContext.logger).warn.map(([message]) => String(message));
  const conflicts = () => warnings().filter((message) => message.includes('same keys'));
  const latest = async (): Promise<ReadonlyArray<HotkeyRegistration>> =>
    firstValueFrom(hotkeys.getRegistrations$());

  const native = (id: string, keys: any, extra: object = {}) =>
    hotkeys.register({ id, keys, label: id, handler: jest.fn(), ...extra });
  const thirdParty = (id: string, keys: any, extra: object = {}) =>
    hotkeys.register({ kind: '3p', id, keys, label: id, ...extra });

  beforeEach(() => {
    consoleWarn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    setUp();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    service.stop();
    HotkeyManager.resetInstance();
  });

  describe('between native hotkeys', () => {
    it('warns, naming both hotkeys, and keeps both', async () => {
      native('test:a', 'Control+K');
      native('test:b', 'Control+K');

      expect(conflicts()).toEqual([expect.stringContaining('"test:b"')]);
      expect(conflicts()[0]).toContain('"test:a"');
      expect((await latest()).map(({ id }) => id)).toEqual(['test:a', 'test:b']);
    });

    it('reports it through the logger instead of the hotkey manager', () => {
      native('test:a', 'Control+K');
      native('test:b', 'Control+K');

      expect(consoleWarn).not.toHaveBeenCalled();
    });

    it('does not warn for different keys', () => {
      native('test:a', 'Control+K');
      native('test:b', 'Control+J');

      expect(conflicts()).toEqual([]);
    });

    it('warns for equivalent spellings of the same keys', () => {
      native('test:a', 'Control+K');
      native('test:b', { key: 'K', ctrl: true });

      expect(conflicts()).toHaveLength(1);
    });

    it('warns when one hotkey starts a sequence', () => {
      native('test:a', 'G');
      native('test:b', ['G', 'D']);

      expect(conflicts()).toHaveLength(1);
    });

    it('does not warn for sequences that diverge', () => {
      native('test:a', ['G', 'D']);
      native('test:b', ['G', 'H']);

      expect(conflicts()).toEqual([]);
    });

    it('does not warn about a hotkey that is disabled', () => {
      native('test:a', 'Control+K', { enabled: false });
      native('test:b', 'Control+K');

      expect(conflicts()).toEqual([]);
    });

    it('does not warn when a hotkey registers again', () => {
      native('test:a', 'Control+K');
      native('test:a', 'Control+K');

      expect(conflicts()).toEqual([]);
    });

    it('does not warn for hotkeys bound to different elements', () => {
      native('test:a', 'Control+K', { target: document.createElement('div') });
      native('test:b', 'Control+K', { target: document.createElement('div') });
      native('test:c', 'Control+K');

      expect(conflicts()).toEqual([]);
    });

    it('warns for hotkeys bound to the same element', () => {
      const element = document.createElement('div');
      native('test:a', 'Control+K', { target: element });
      native('test:b', 'Control+K', { target: element });

      expect(conflicts()).toHaveLength(1);
    });

    it('ignores hotkeys that something else registered with the hotkey manager', () => {
      HotkeyManager.getInstance().register('Control+K', jest.fn());
      native('test:a', 'Control+K');

      expect(conflicts()).toEqual([]);
    });

    it('does not warn in production', () => {
      setUp({ production: true });
      native('test:a', 'Control+K');
      native('test:b', 'Control+K');

      expect(warnings()).toEqual([]);
    });
  });

  describe('areas', () => {
    it('warns when a global hotkey and an app hotkey use the same keys', () => {
      native('test:global', 'Control+K', { scope: 'global' });
      native('test:app', 'Control+K', { scope: 'app', appId: 'discover' });

      expect(conflicts()).toHaveLength(1);
    });

    it('warns for two hotkeys of the same app', () => {
      native('test:a', 'Control+K', { scope: 'app', appId: 'discover' });
      native('test:b', 'Control+K', { scope: 'app', appId: 'discover' });

      expect(conflicts()).toHaveLength(1);
    });

    it('does not warn for hotkeys of different apps', () => {
      native('test:a', 'Control+K', { scope: 'app', appId: 'discover' });
      native('test:b', 'Control+K', { scope: 'app', appId: 'lens' });

      expect(conflicts()).toEqual([]);
    });

    it('treats a context hotkey that is not for an app as able to meet any app', () => {
      native('test:a', 'Control+K', { scope: 'app', appId: 'discover' });
      native('test:b', 'Control+K', { scope: 'context' });

      expect(conflicts()).toHaveLength(1);
    });

    it('keeps a context hotkey for another app apart', () => {
      native('test:a', 'Control+K', { scope: 'app', appId: 'discover' });
      native('test:b', 'Control+K', { scope: 'context', appId: 'lens' });

      expect(conflicts()).toEqual([]);
    });
  });

  describe('third-party hotkeys', () => {
    it('warns when a third-party hotkey takes the keys of a native one', () => {
      native('test:a', 'Control+K');
      thirdParty('monaco:b', 'Control+K');

      expect(conflicts()).toEqual([expect.stringContaining('"test:a"')]);
      expect(conflicts()[0]).toContain('"monaco:b"');
    });

    it('warns when a native hotkey takes the keys of a third-party one', () => {
      thirdParty('monaco:b', 'Control+K');
      native('test:a', 'Control+K');

      expect(conflicts()).toEqual([expect.stringContaining('"monaco:b"')]);
    });

    it('warns between third-party hotkeys, and for a shared start of a sequence', () => {
      thirdParty('monaco:a', ['Control+K', 'Control+C']);
      thirdParty('monaco:b', 'Control+K');

      expect(conflicts()).toHaveLength(1);
    });

    it('does not warn for different keys', () => {
      native('test:a', 'Control+K');
      thirdParty('monaco:b', 'Control+J');

      expect(conflicts()).toEqual([]);
    });

    it('does not warn across apps', () => {
      native('test:a', 'Control+K', { scope: 'app', appId: 'discover' });
      thirdParty('monaco:b', 'Control+K', { scope: 'app', appId: 'lens' });

      expect(conflicts()).toEqual([]);
    });

    it('does not warn about a native hotkey bound to an element', () => {
      native('test:a', 'Control+K', { target: document.createElement('div') });
      thirdParty('monaco:b', 'Control+K');
      native('test:c', 'Control+J', { target: document.createElement('div') });
      thirdParty('monaco:d', 'Control+J');

      expect(conflicts()).toEqual([]);
    });

    it('does not warn when a third-party hotkey registers again', () => {
      thirdParty('monaco:b', 'Control+K');
      thirdParty('monaco:b', 'Control+K');

      expect(conflicts()).toEqual([]);
    });

    it('warns when updated keys conflict', () => {
      native('test:a', 'Control+J');
      const handle = thirdParty('monaco:b', 'Control+K');

      handle.update({ label: 'Renamed' });
      expect(conflicts()).toEqual([]);

      handle.update({ keys: 'Control+J' });
      expect(conflicts()).toEqual([expect.stringContaining('"test:a"')]);
    });
  });

  describe('changing the keys', () => {
    it('warns when updated keys conflict, and only then', () => {
      native('test:a', 'Control+J');
      const handle = native('test:b', 'Control+K');

      handle.update({ label: 'Renamed', enabled: false });
      handle.update({ enabled: true });
      expect(conflicts()).toEqual([]);

      handle.update({ keys: 'Control+J' });
      expect(conflicts()).toEqual([expect.stringContaining('"test:a"')]);
    });

    it('does not warn when a hotkey is updated to the keys it already has', () => {
      const handle = native('test:a', 'Control+K');

      handle.update({ keys: 'Control+K' });

      expect(conflicts()).toEqual([]);
    });

    it('warns when an override remaps a hotkey onto taken keys', () => {
      native('test:a', 'Control+J');
      native('test:b', 'Control+K');

      overrides$.next(new Map([['test:b', { keys: 'Control+J' }]]));

      expect(conflicts()).toEqual([expect.stringContaining('"test:a"')]);
    });

    it('does not warn when an override only turns a hotkey off', () => {
      native('test:a', 'Control+K');
      native('test:b', 'Control+J');

      overrides$.next(new Map([['test:b', { disabled: true }]]));

      expect(conflicts()).toEqual([]);
    });
  });
});
