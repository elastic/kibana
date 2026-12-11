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

const currentAppId$ = new BehaviorSubject<string | undefined>(undefined);

const press = (key: string, init: KeyboardEventInit = {}, target: EventTarget = document) => {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init }));
  target.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true, ...init }));
};

describe('HotkeysService overrides', () => {
  let coreContext: ReturnType<typeof coreContextMock.create>;
  let service: HotkeysService;
  let hotkeys: HotkeysStart;
  let overrides$: BehaviorSubject<ReadonlyMap<string, HotkeyOverride>>;

  const override = (entries: Record<string, HotkeyOverride> = {}) =>
    overrides$.next(new Map(Object.entries(entries)));
  const warnings = () => loggerMock.collect(coreContext.logger).warn.map(([message]) => message);
  const latest = async (): Promise<ReadonlyArray<HotkeyRegistration>> =>
    firstValueFrom(hotkeys.getRegistrations$());

  beforeEach(() => {
    coreContext = coreContextMock.create();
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

  const register = (handler = jest.fn(), extra: object = {}) => {
    const handle = hotkeys.register({
      id: 'test:open',
      keys: 'Control+K',
      label: 'Open',
      handler,
      ...extra,
    });
    return { handle, handler };
  };

  it('uses the declared keys when there are no overrides', async () => {
    service.stop();
    HotkeyManager.resetInstance();
    service = new HotkeysService(coreContext);
    hotkeys = service.start({ currentAppId$ });
    const { handler } = register();

    press('k', { ctrlKey: true });

    expect(handler).toHaveBeenCalledTimes(1);
    expect(await latest()).toEqual([
      expect.objectContaining({ keys: 'Mod+K', defaultKeys: 'Mod+K', userDisabled: false }),
    ]);
  });

  describe('remapping', () => {
    it('binds the overridden keys', async () => {
      const { handler } = register();

      override({ 'test:open': { keys: 'Control+J' } });
      press('k', { ctrlKey: true });
      expect(handler).not.toHaveBeenCalled();
      press('j', { ctrlKey: true });

      expect(handler).toHaveBeenCalledTimes(1);
      expect(await latest()).toEqual([
        expect.objectContaining({ keys: 'Mod+J', defaultKeys: 'Mod+K', userDisabled: false }),
      ]);
    });

    it('goes back to the declared keys when the override is cleared', async () => {
      const { handler } = register();

      override({ 'test:open': { keys: 'Control+J' } });
      override();
      press('j', { ctrlKey: true });
      expect(handler).not.toHaveBeenCalled();
      press('k', { ctrlKey: true });

      expect(handler).toHaveBeenCalledTimes(1);
      expect(await latest()).toEqual([
        expect.objectContaining({ keys: 'Mod+K', defaultKeys: 'Mod+K' }),
      ]);
    });

    it('applies an override that arrived before the hotkey registered', async () => {
      override({ 'test:open': { keys: 'Control+J' } });
      const { handler } = register();

      press('k', { ctrlKey: true });
      expect(handler).not.toHaveBeenCalled();
      press('j', { ctrlKey: true });

      expect(handler).toHaveBeenCalledTimes(1);
      expect(await latest()).toEqual([
        expect.objectContaining({ keys: 'Mod+J', defaultKeys: 'Mod+K' }),
      ]);
    });

    it('keeps the override when the hotkey registers again', async () => {
      override({ 'test:open': { keys: 'Control+J' } });
      register();
      const { handler } = register();

      press('j', { ctrlKey: true });

      expect(handler).toHaveBeenCalledTimes(1);
      expect(await latest()).toEqual([expect.objectContaining({ keys: 'Mod+J' })]);
    });

    it('remaps a sequence', () => {
      const handler = jest.fn();
      hotkeys.register({ id: 'test:goto', keys: ['G', 'D'], label: 'Go to', handler });

      override({ 'test:goto': { keys: ['G', 'H'] } });
      press('g');
      press('d');
      expect(handler).not.toHaveBeenCalled();
      press('g');
      press('h');

      expect(handler).toHaveBeenCalledTimes(1);
    });

    it('ignores an override for a hotkey that is not registered', async () => {
      register();

      override({ 'test:other': { keys: 'Control+J' } });

      expect(await latest()).toEqual([expect.objectContaining({ keys: 'Mod+K' })]);
    });

    it('does not register again when an unrelated override changes', () => {
      register();
      const next = jest.fn();
      const subscription = hotkeys.getRegistrations$().subscribe(next);
      next.mockClear();

      override({ 'test:other': { keys: 'Control+J' } });
      override({ 'test:other': { disabled: true } });

      expect(next).not.toHaveBeenCalled();
      subscription.unsubscribe();
    });

    it('uses the declared keys when the override keys are invalid', async () => {
      jest.spyOn(console, 'warn').mockImplementation(() => {});
      override({ 'test:open': { keys: 'Ctl+J' as never } });
      const { handler } = register();

      press('k', { ctrlKey: true });

      expect(handler).toHaveBeenCalledTimes(1);
      expect(await latest()).toEqual([expect.objectContaining({ keys: 'Mod+K' })]);
      expect(warnings()).toEqual(expect.arrayContaining([expect.stringContaining('invalid keys')]));
    });

    it('keeps the current keys when new override keys are invalid', async () => {
      jest.spyOn(console, 'warn').mockImplementation(() => {});
      const { handler } = register();

      override({ 'test:open': { keys: 'Ctl+J' as never } });
      press('k', { ctrlKey: true });

      expect(handler).toHaveBeenCalledTimes(1);
      expect(await latest()).toEqual([expect.objectContaining({ keys: 'Mod+K' })]);
    });
  });

  describe('turning off', () => {
    it('stops the hotkey and reports it as turned off by the user', async () => {
      const { handler } = register();

      override({ 'test:open': { disabled: true } });
      press('k', { ctrlKey: true });

      expect(handler).not.toHaveBeenCalled();
      expect(await latest()).toEqual([
        expect.objectContaining({ enabled: false, userDisabled: true }),
      ]);
    });

    it('turns the hotkey back on when the override is cleared', async () => {
      const { handler } = register();

      override({ 'test:open': { disabled: true } });
      override();
      press('k', { ctrlKey: true });

      expect(handler).toHaveBeenCalledTimes(1);
      expect(await latest()).toEqual([
        expect.objectContaining({ enabled: true, userDisabled: false }),
      ]);
    });

    it('can remap and turn off at once', async () => {
      const { handler } = register();

      override({ 'test:open': { keys: 'Control+J', disabled: true } });
      press('j', { ctrlKey: true });

      expect(handler).not.toHaveBeenCalled();
      expect(await latest()).toEqual([
        expect.objectContaining({ keys: 'Mod+J', enabled: false, userDisabled: true }),
      ]);
    });

    it('applies an override that arrived before the hotkey registered', async () => {
      override({ 'test:open': { disabled: true } });
      const { handler } = register();

      press('k', { ctrlKey: true });

      expect(handler).not.toHaveBeenCalled();
      expect(await latest()).toEqual([expect.objectContaining({ userDisabled: true })]);
    });

    it('cannot turn on a hotkey that the code disabled', async () => {
      const { handler } = register(jest.fn(), { enabled: false });

      override({ 'test:open': { disabled: false } });
      press('k', { ctrlKey: true });

      expect(handler).not.toHaveBeenCalled();
      expect(await latest()).toEqual([
        expect.objectContaining({ enabled: false, userDisabled: false }),
      ]);
    });

    it('stays off when the code enables the hotkey', async () => {
      const { handle, handler } = register(jest.fn(), { enabled: false });

      override({ 'test:open': { disabled: true } });
      handle.update({ enabled: true });
      press('k', { ctrlKey: true });

      expect(handler).not.toHaveBeenCalled();
      expect(await latest()).toEqual([
        expect.objectContaining({ enabled: false, userDisabled: true }),
      ]);

      override();
      press('k', { ctrlKey: true });
      expect(handler).toHaveBeenCalledTimes(1);
    });

    it('reports a change even when the code had already disabled the hotkey', async () => {
      register(jest.fn(), { enabled: false });
      const seen: boolean[] = [];
      const subscription = hotkeys.getRegistrations$().subscribe(([registration]) => {
        if (registration.kind === 'native') seen.push(registration.userDisabled);
      });

      override({ 'test:open': { disabled: true } });
      override();

      expect(seen).toEqual([false, true, false]);
      subscription.unsubscribe();
    });
  });

  describe('when the code changes the hotkey', () => {
    it('lets the override win over new declared keys', async () => {
      const consoleWarn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      const { handle, handler } = register();
      override({ 'test:open': { keys: 'Control+J' } });

      handle.update({ keys: 'Control+L' });
      press('l', { ctrlKey: true });
      expect(handler).not.toHaveBeenCalled();
      press('j', { ctrlKey: true });

      expect(handler).toHaveBeenCalledTimes(1);
      expect(await latest()).toEqual([
        expect.objectContaining({ keys: 'Mod+J', defaultKeys: 'Mod+L' }),
      ]);

      override();
      press('l', { ctrlKey: true });
      expect(handler).toHaveBeenCalledTimes(2);
      // Re-declaring keys the hotkey is already bound to must not look like a conflict.
      expect(consoleWarn).not.toHaveBeenCalled();
    });

    it('uses new declared keys when there is no override for the keys', async () => {
      const { handle, handler } = register();
      override({ 'test:open': { disabled: false } });

      handle.update({ keys: 'Control+L' });
      press('l', { ctrlKey: true });

      expect(handler).toHaveBeenCalledTimes(1);
      expect(await latest()).toEqual([
        expect.objectContaining({ keys: 'Mod+L', defaultKeys: 'Mod+L' }),
      ]);
    });
  });

  describe('editable', () => {
    it('ignores overrides for a hotkey that is not editable and warns once', async () => {
      const { handler } = register(jest.fn(), { editable: false });

      override({ 'test:open': { keys: 'Control+J', disabled: true } });
      override({ 'test:open': { keys: 'Control+J' } });
      press('k', { ctrlKey: true });

      expect(handler).toHaveBeenCalledTimes(1);
      expect(await latest()).toEqual([
        expect.objectContaining({ keys: 'Mod+K', userDisabled: false, editable: false }),
      ]);
      expect(warnings().filter((message) => String(message).includes('not editable'))).toHaveLength(
        1
      );
    });

    it('applies overrides to a character-key shortcut that must stay editable', async () => {
      const handler = jest.fn();
      hotkeys.register({ id: 'test:next', keys: 'J', label: 'Next', handler, editable: false });

      override({ 'test:next': { disabled: true } });
      press('j');

      expect(handler).not.toHaveBeenCalled();
      expect(await latest()).toEqual([
        expect.objectContaining({ editable: true, userDisabled: true, characterKey: true }),
      ]);
    });
  });

  describe('stop', () => {
    it('stops listening to the source', async () => {
      register();
      service.stop();
      HotkeyManager.resetInstance();

      expect(overrides$.observed).toBe(false);
    });
  });
});
