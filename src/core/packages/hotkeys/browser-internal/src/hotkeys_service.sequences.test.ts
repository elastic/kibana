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

describe('HotkeysService sequences', () => {
  let coreContext: ReturnType<typeof coreContextMock.create>;
  let service: HotkeysService;
  let hotkeys: HotkeysStart;

  const warnings = () => loggerMock.collect(coreContext.logger).warn.map(([message]) => message);
  const latest = async (): Promise<ReadonlyArray<HotkeyRegistration>> =>
    firstValueFrom(hotkeys.getRegistrations$());

  beforeEach(() => {
    jest.useFakeTimers();
    coreContext = coreContextMock.create();
    service = new HotkeysService(coreContext);
    service.setup();
    hotkeys = service.start({ currentAppId$ });
  });

  afterEach(() => {
    service.stop();
    HotkeyManager.resetInstance();
    jest.useRealTimers();
  });

  describe('firing', () => {
    it('runs the handler once the whole sequence is pressed', () => {
      const handler = jest.fn();
      hotkeys.register({ id: 'test:goto', keys: ['G', 'D'], label: 'Go to', handler });

      press('g');
      expect(handler).not.toHaveBeenCalled();
      press('d');

      expect(handler).toHaveBeenCalledTimes(1);
    });

    it('does not run the handler for the wrong second key', () => {
      const handler = jest.fn();
      hotkeys.register({ id: 'test:goto', keys: ['G', 'D'], label: 'Go to', handler });

      press('g');
      press('x');
      press('d');

      expect(handler).not.toHaveBeenCalled();
    });

    it('starts over once the timeout passes between steps', () => {
      const handler = jest.fn();
      hotkeys.register({ id: 'test:goto', keys: ['G', 'D'], label: 'Go to', handler });

      press('g');
      jest.advanceTimersByTime(1500);
      press('d');
      expect(handler).not.toHaveBeenCalled();

      press('g');
      jest.advanceTimersByTime(500);
      press('d');
      expect(handler).toHaveBeenCalledTimes(1);
    });

    it('supports modifiers on a step', () => {
      const handler = jest.fn();
      hotkeys.register({
        id: 'test:comment',
        keys: ['Control+K', 'Control+C'],
        label: 'Comment',
        handler,
      });

      press('k', { ctrlKey: true });
      press('c', { ctrlKey: true });

      expect(handler).toHaveBeenCalledTimes(1);
    });

    it('runs a one-step sequence like its chord', async () => {
      const handler = jest.fn();
      hotkeys.register({ id: 'test:goto', keys: ['G'], label: 'Go to', handler });

      press('g');

      expect(handler).toHaveBeenCalledTimes(1);
      expect(await latest()).toEqual([expect.objectContaining({ keys: 'G' })]);
    });

    it('does not run while disabled, and runs again once enabled', () => {
      const handler = jest.fn();
      const handle = hotkeys.register({
        id: 'test:goto',
        keys: ['G', 'D'],
        label: 'Go to',
        handler,
        enabled: false,
      });

      press('g');
      press('d');
      expect(handler).not.toHaveBeenCalled();

      handle.update({ enabled: true });
      press('g');
      press('d');
      expect(handler).toHaveBeenCalledTimes(1);
    });

    it('is ignored while typing in a text field by default', () => {
      const input = document.createElement('input');
      document.body.appendChild(input);
      const handler = jest.fn();
      hotkeys.register({ id: 'test:goto', keys: ['G', 'D'], label: 'Go to', handler });

      press('g', {}, input);
      press('d', {}, input);
      expect(handler).not.toHaveBeenCalled();

      press('g');
      press('d');
      expect(handler).toHaveBeenCalledTimes(1);
      input.remove();
    });

    it('can be allowed while typing with `ignoreInputs: false`', () => {
      const input = document.createElement('input');
      document.body.appendChild(input);
      const handler = jest.fn();
      hotkeys.register({
        id: 'test:goto',
        keys: ['Control+K', 'Control+C'],
        label: 'Go to',
        handler,
        ignoreInputs: false,
      });

      press('k', { ctrlKey: true }, input);
      press('c', { ctrlKey: true }, input);

      expect(handler).toHaveBeenCalledTimes(1);
      input.remove();
    });

    it('only listens on its target', () => {
      const element = document.createElement('div');
      document.body.appendChild(element);
      const handler = jest.fn();
      hotkeys.register({
        id: 'test:goto',
        keys: ['G', 'D'],
        label: 'Go to',
        handler,
        target: element,
      });

      press('g');
      press('d');
      expect(handler).not.toHaveBeenCalled();

      press('g', {}, element);
      press('d', {}, element);
      expect(handler).toHaveBeenCalledTimes(1);
      element.remove();
    });
  });

  describe('updating', () => {
    it('swaps the handler', () => {
      const first = jest.fn();
      const second = jest.fn();
      const handle = hotkeys.register({
        id: 'test:goto',
        keys: ['G', 'D'],
        label: 'Go to',
        handler: first,
      });

      handle.update({ handler: second });
      press('g');
      press('d');

      expect(first).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledTimes(1);
    });

    it('rebinds a chord to a sequence', async () => {
      const handler = jest.fn();
      const handle = hotkeys.register({
        id: 'test:goto',
        keys: 'Control+G',
        label: 'Go to',
        handler,
      });

      handle.update({ keys: ['G', 'D'] });
      press('g', { ctrlKey: true });
      expect(handler).not.toHaveBeenCalled();
      press('g');
      press('d');

      expect(handler).toHaveBeenCalledTimes(1);
      expect(await latest()).toEqual([expect.objectContaining({ keys: ['G', 'D'] })]);
    });

    it('rebinds a sequence to a chord', async () => {
      const handler = jest.fn();
      const handle = hotkeys.register({
        id: 'test:goto',
        keys: ['G', 'D'],
        label: 'Go to',
        handler,
      });

      handle.update({ keys: 'Control+G' });
      press('g');
      press('d');
      expect(handler).not.toHaveBeenCalled();
      press('g', { ctrlKey: true });

      expect(handler).toHaveBeenCalledTimes(1);
      expect(await latest()).toEqual([expect.objectContaining({ keys: 'Mod+G' })]);
    });

    it('rebinds to another sequence and drops progress on the old one', () => {
      const handler = jest.fn();
      const handle = hotkeys.register({
        id: 'test:goto',
        keys: ['G', 'D'],
        label: 'Go to',
        handler,
      });

      press('g');
      handle.update({ keys: ['G', 'H'] });
      press('d');
      expect(handler).not.toHaveBeenCalled();

      press('g');
      press('h');
      expect(handler).toHaveBeenCalledTimes(1);
    });

    it('lets the last registration win', async () => {
      const first = jest.fn();
      const second = jest.fn();
      hotkeys.register({ id: 'test:goto', keys: ['G', 'D'], label: 'First', handler: first });
      hotkeys.register({ id: 'test:goto', keys: ['G', 'D'], label: 'Second', handler: second });

      press('g');
      press('d');

      expect(first).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledTimes(1);
      expect(await latest()).toEqual([expect.objectContaining({ label: 'Second' })]);
    });
  });

  describe('getRegistrations$', () => {
    it('projects the sequence as the keys and the defaults', async () => {
      hotkeys.register({
        id: 'test:goto',
        keys: ['G', { key: 'D', shift: true }],
        label: 'Go to',
        handler: jest.fn(),
      });

      expect(await latest()).toEqual([
        expect.objectContaining({
          kind: 'native',
          keys: ['G', 'Shift+D'],
          defaultKeys: ['G', 'Shift+D'],
        }),
      ]);
    });

    it('does not emit as a sequence progresses, completes or times out', () => {
      hotkeys.register({ id: 'test:goto', keys: ['G', 'D'], label: 'Go to', handler: jest.fn() });
      const next = jest.fn();
      const subscription = hotkeys.getRegistrations$().subscribe(next);
      next.mockClear();

      press('g');
      press('d');
      press('g');
      jest.advanceTimersByTime(2000);

      expect(next).not.toHaveBeenCalled();
      subscription.unsubscribe();
    });
  });

  describe('accessibility (WCAG 2.1.4)', () => {
    it('treats a sequence of character keys as a character-key shortcut', async () => {
      hotkeys.register({
        id: 'test:goto',
        keys: ['G', 'D'],
        label: 'Go to',
        handler: jest.fn(),
        editable: false,
      });

      expect(await latest()).toEqual([
        expect.objectContaining({ editable: true, characterKey: true }),
      ]);
      expect(warnings()).toEqual([expect.stringContaining('WCAG 2.1.4')]);
    });

    it('does not treat a sequence with a modified step as one', async () => {
      hotkeys.register({
        id: 'test:comment',
        keys: ['Control+K', 'C'],
        label: 'Comment',
        handler: jest.fn(),
        editable: false,
      });

      expect(await latest()).toEqual([
        expect.objectContaining({ editable: false, characterKey: false }),
      ]);
      expect(warnings()).toEqual([]);
    });

    it('honors `editable: false` for a sequence that is active only while its element has focus', async () => {
      hotkeys.register({
        id: 'test:goto',
        keys: ['G', 'D'],
        label: 'Go to',
        handler: jest.fn(),
        editable: false,
        target: document.createElement('div'),
      });

      expect(await latest()).toEqual([
        expect.objectContaining({ editable: false, characterKey: false }),
      ]);
    });
  });
});
