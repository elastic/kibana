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

describe('HotkeysService third-party hotkeys', () => {
  let coreContext: ReturnType<typeof coreContextMock.create>;
  let service: HotkeysService;
  let hotkeys: HotkeysStart;
  let overrides$: BehaviorSubject<ReadonlyMap<string, HotkeyOverride>>;

  const warnings = () => loggerMock.collect(coreContext.logger).warn.map(([message]) => message);
  const latest = async (): Promise<ReadonlyArray<HotkeyRegistration>> =>
    firstValueFrom(hotkeys.getRegistrations$());

  const registerEditor = (extra: object = {}) =>
    hotkeys.register({
      kind: '3p',
      id: 'monaco:format',
      keys: 'Alt+Shift+F',
      label: 'Format document',
      ...extra,
    });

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

  it('only needs a description of the shortcut', () => {
    // These are checked by the compiler.
    hotkeys.register({ kind: '3p', id: 'monaco:format', keys: 'Alt+Shift+F', label: 'Format' });
    hotkeys.register({
      // @ts-expect-error a `3p` hotkey has no handler: Kibana does not listen for it
      handler: jest.fn(),
      kind: '3p',
      id: 'monaco:format',
      keys: 'Alt+Shift+F',
      label: 'Format',
    });
    // @ts-expect-error a native hotkey needs a handler
    hotkeys.register({ id: 'test:open', keys: 'Mod+K', label: 'Open' });
  });

  it('projects the description', async () => {
    registerEditor({
      description: 'Formats the whole document',
      scope: 'app',
      appId: 'discover',
      featureId: 'discover:editor',
      group: 'Editor',
    });

    expect(await latest()).toEqual([
      {
        kind: '3p',
        id: 'monaco:format',
        keys: 'Alt+Shift+F',
        label: 'Format document',
        description: 'Formats the whole document',
        scope: 'app',
        appId: 'discover',
        featureId: 'discover:editor',
        group: 'Editor',
        enabled: true,
      },
    ]);
  });

  it('defaults the scope to `context` and normalizes the keys', async () => {
    registerEditor({ keys: { key: '/', shift: true } });

    expect(await latest()).toEqual([
      expect.objectContaining({ keys: 'Shift+/', scope: 'context' }),
    ]);
  });

  it('supports sequences', async () => {
    registerEditor({ keys: ['Control+K', 'Control+C'] });

    expect(await latest()).toEqual([expect.objectContaining({ keys: ['Mod+K', 'Mod+C'] })]);
  });

  it('is not listened for by the hotkey manager', () => {
    registerEditor({ keys: 'Control+K' });

    expect(HotkeyManager.getInstance().getRegistrationCount()).toBe(0);
  });

  it('does not report the native-only fields', async () => {
    registerEditor();

    const [registration] = await latest();

    expect(Object.keys(registration)).not.toEqual(
      expect.arrayContaining(['defaultKeys', 'editable', 'userDisabled', 'characterKey'])
    );
  });

  it('rejects keys that are not valid', async () => {
    const handle = registerEditor({ keys: 'Ctl+F' });

    expect(await latest()).toEqual([]);
    expect(warnings()).toEqual([expect.stringContaining('monaco:format')]);
    expect(() => {
      handle.update({ label: 'Nope' });
      handle.unregister();
    }).not.toThrow();
  });

  it('throws for an empty id', () => {
    expect(() => registerEditor({ id: '' })).toThrow(/non-empty id/);
  });

  describe('handle', () => {
    it('unregisters, and can do so more than once', async () => {
      const handle = registerEditor();

      handle.unregister();
      handle.unregister();

      expect(await latest()).toEqual([]);
    });

    it('updates what changed and keeps the rest', async () => {
      const handle = registerEditor({ description: 'Formats it', group: 'Editor' });

      handle.update({ label: 'Format', enabled: false, keys: 'Alt+Shift+G' });

      expect(await latest()).toEqual([
        expect.objectContaining({
          keys: 'Alt+Shift+G',
          label: 'Format',
          description: 'Formats it',
          group: 'Editor',
          enabled: false,
        }),
      ]);
    });

    it('keeps the keys when the new ones are not valid', async () => {
      const handle = registerEditor();

      handle.update({ keys: 'Ctl+G' as never });

      expect(await latest()).toEqual([expect.objectContaining({ keys: 'Alt+Shift+F' })]);
      expect(warnings()).toEqual([expect.stringContaining('kept its keys')]);
    });

    it('warns in development about a handler, and ignores it', async () => {
      const handle = registerEditor();

      handle.update({ handler: jest.fn() });

      expect(await latest()).toEqual([expect.objectContaining({ keys: 'Alt+Shift+F' })]);
      expect(warnings()).toEqual([expect.stringContaining('no handler')]);
    });

    it('keeps its position when updated', async () => {
      const first = registerEditor();
      registerEditor({ id: 'monaco:other', keys: 'Alt+Shift+O', label: 'Other' });

      first.update({ label: 'Renamed' });

      expect((await latest()).map(({ id }) => id)).toEqual(['monaco:format', 'monaco:other']);
    });
  });

  describe('duplicate ids', () => {
    it('lets the last registration win and warns in development', async () => {
      registerEditor({ label: 'First' });
      registerEditor({ label: 'Second' });

      expect(await latest()).toEqual([expect.objectContaining({ label: 'Second' })]);
      expect(warnings()).toEqual([expect.stringContaining('monaco:format')]);
    });

    it('ignores a stale handle', async () => {
      const stale = registerEditor({ label: 'First' });
      registerEditor({ label: 'Second' });

      stale.update({ label: 'Stale' });
      stale.unregister();

      expect(await latest()).toEqual([expect.objectContaining({ label: 'Second' })]);
    });

    it('replaces a native hotkey, which stops listening', async () => {
      const handler = jest.fn();
      hotkeys.register({ id: 'monaco:format', keys: 'Control+K', label: 'Native', handler });

      registerEditor({ keys: 'Control+K', label: 'Third party' });
      press('k', { ctrlKey: true });

      expect(handler).not.toHaveBeenCalled();
      expect(await latest()).toEqual([expect.objectContaining({ kind: '3p' })]);
      expect(warnings()).toEqual([expect.stringContaining('monaco:format')]);
    });

    it('is replaced by a native hotkey', async () => {
      registerEditor({ keys: 'Control+K' });
      const handler = jest.fn();

      hotkeys.register({ id: 'monaco:format', keys: 'Control+K', label: 'Native', handler });
      press('k', { ctrlKey: true });

      expect(handler).toHaveBeenCalledTimes(1);
      expect(await latest()).toEqual([expect.objectContaining({ kind: 'native' })]);
    });
  });

  describe('alongside native hotkeys', () => {
    it('lists native hotkeys first, then third-party ones', async () => {
      registerEditor();
      hotkeys.register({ id: 'test:open', keys: 'Control+K', label: 'Open', handler: jest.fn() });

      expect((await latest()).map(({ id, kind }) => [id, kind])).toEqual([
        ['test:open', 'native'],
        ['monaco:format', '3p'],
      ]);
    });

    it('registers a mix with registerMany', async () => {
      const unregister = hotkeys.registerMany([
        { kind: '3p', id: 'monaco:format', keys: 'Alt+Shift+F', label: 'Format' },
        { id: 'test:open', keys: 'Control+K', label: 'Open', handler: jest.fn() },
      ]);

      expect((await latest()).map(({ id }) => id)).toEqual(['test:open', 'monaco:format']);

      unregister();
      expect(await latest()).toEqual([]);
    });

    it('does not emit when a native hotkey fires', () => {
      registerEditor();
      hotkeys.register({ id: 'test:open', keys: 'Control+K', label: 'Open', handler: jest.fn() });
      const next = jest.fn();
      const subscription = hotkeys.getRegistrations$().subscribe(next);
      next.mockClear();

      press('k', { ctrlKey: true });

      expect(next).not.toHaveBeenCalled();
      subscription.unsubscribe();
    });

    it('emits when a third-party hotkey changes', () => {
      const handle = registerEditor();
      const labels: string[] = [];
      const subscription = hotkeys
        .getRegistrations$()
        .subscribe(([registration]) => labels.push(registration?.label));

      handle.update({ label: 'Format' });
      handle.update({ label: 'Format' });
      handle.unregister();

      expect(labels).toEqual(['Format document', 'Format', undefined]);
      subscription.unsubscribe();
    });
  });

  it('cannot be remapped or turned off by an override', async () => {
    registerEditor();

    overrides$.next(new Map([['monaco:format', { keys: 'Control+J', disabled: true }]]));

    expect(await latest()).toEqual([
      expect.objectContaining({ kind: '3p', keys: 'Alt+Shift+F', enabled: true }),
    ]);
  });

  it('is removed when the service stops', async () => {
    registerEditor();

    service.stop();

    expect(await latest()).toEqual([]);
  });
});
