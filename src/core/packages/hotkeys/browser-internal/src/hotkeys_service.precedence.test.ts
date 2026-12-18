/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BehaviorSubject } from 'rxjs';
import { HotkeyManager } from '@tanstack/hotkeys';
import { coreContextMock } from '@kbn/core-base-browser-mocks';
import type { HotkeyScope, HotkeysStart } from '@kbn/core-hotkeys-browser';
import { HotkeysService } from './hotkeys_service';

const press = (key: string, init: KeyboardEventInit = {}) => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init }));
  document.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true, ...init }));
};

/**
 * When the same keys are registered in more than one scope, the narrowest scope handles the key
 * press: `context` over `app` over `global`.
 */
describe('HotkeysService scope precedence', () => {
  let service: HotkeysService;
  let hotkeys: HotkeysStart;
  let currentAppId$: BehaviorSubject<string | undefined>;

  beforeEach(() => {
    currentAppId$ = new BehaviorSubject<string | undefined>('discover');
    service = new HotkeysService(coreContextMock.create());
    service.setup();
    hotkeys = service.start({ currentAppId$ });
  });

  afterEach(() => {
    service.stop();
    HotkeyManager.resetInstance();
  });

  /** Registers `Control+K` in a scope and returns its handler. */
  const registerIn = (scope: HotkeyScope, extra: object = {}) => {
    const handler = jest.fn();
    const handle = hotkeys.register({
      id: `test:${scope}`,
      keys: 'Control+K',
      label: scope,
      scope,
      appId: scope === 'app' ? 'discover' : undefined,
      handler,
      ...extra,
    });
    return { handler, handle };
  };

  const pressKeys = () => press('k', { ctrlKey: true });

  it('keeps global hotkeys active in every app, and while there is no app', () => {
    const global = registerIn('global');

    pressKeys();
    currentAppId$.next('dashboards');
    pressKeys();
    currentAppId$.next(undefined);
    pressKeys();

    expect(global.handler).toHaveBeenCalledTimes(3);
  });

  it('treats an app hotkey without an app as a global one', () => {
    const handler = jest.fn();
    hotkeys.register({
      id: 'test:everywhere',
      keys: 'Control+K',
      label: 'Everywhere',
      scope: 'app',
      handler,
    });
    const context = registerIn('context');

    currentAppId$.next('dashboards');
    pressKeys();
    expect(context.handler).toHaveBeenCalledTimes(1);
    expect(handler).not.toHaveBeenCalled();

    context.handle.unregister();
    pressKeys();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('runs the app hotkey over the global one', () => {
    const global = registerIn('global');
    const app = registerIn('app');

    pressKeys();

    expect(app.handler).toHaveBeenCalledTimes(1);
    expect(global.handler).not.toHaveBeenCalled();
  });

  it('runs the context hotkey over the global one', () => {
    const global = registerIn('global');
    const context = registerIn('context');

    pressKeys();

    expect(context.handler).toHaveBeenCalledTimes(1);
    expect(global.handler).not.toHaveBeenCalled();
  });

  it('runs the context hotkey over the app one', () => {
    const app = registerIn('app');
    const context = registerIn('context');

    pressKeys();

    expect(context.handler).toHaveBeenCalledTimes(1);
    expect(app.handler).not.toHaveBeenCalled();
  });

  it('runs the narrowest of all three, whatever the order of registration', () => {
    const context = registerIn('context');
    const app = registerIn('app');
    const global = registerIn('global');

    pressKeys();

    expect(context.handler).toHaveBeenCalledTimes(1);
    expect(app.handler).not.toHaveBeenCalled();
    expect(global.handler).not.toHaveBeenCalled();
  });

  it('hands the keys back to the next scope when the narrower hotkey goes away', () => {
    const global = registerIn('global');
    const app = registerIn('app');
    const context = registerIn('context');

    context.handle.unregister();
    pressKeys();
    expect(app.handler).toHaveBeenCalledTimes(1);

    app.handle.unregister();
    pressKeys();
    expect(global.handler).toHaveBeenCalledTimes(1);
  });

  it('does not let a disabled hotkey shadow a broader one', () => {
    const app = registerIn('app');
    const context = registerIn('context', { enabled: false });

    pressKeys();

    expect(context.handler).not.toHaveBeenCalled();
    expect(app.handler).toHaveBeenCalledTimes(1);
  });

  it('keeps the order when the user moves to another app', () => {
    const app = registerIn('app');
    const context = registerIn('context');

    currentAppId$.next('dashboards');
    pressKeys();
    expect(app.handler).not.toHaveBeenCalled();
    expect(context.handler).toHaveBeenCalledTimes(1);

    currentAppId$.next('discover');
    pressKeys();
    expect(app.handler).not.toHaveBeenCalled();
    expect(context.handler).toHaveBeenCalledTimes(2);
  });

  it('runs the context hotkey over the global one while there is no current app', () => {
    const global = registerIn('global');
    const context = registerIn('context');

    currentAppId$.next(undefined);
    pressKeys();

    expect(context.handler).toHaveBeenCalledTimes(1);
    expect(global.handler).not.toHaveBeenCalled();
  });

  it('runs a hotkey bound to the focused element over page-wide ones, whatever the scopes', () => {
    const element = document.createElement('div');
    document.body.appendChild(element);
    const app = registerIn('app');
    const onElement = jest.fn();
    hotkeys.register({
      id: 'test:element',
      keys: 'Control+K',
      label: 'On an element',
      scope: 'global',
      target: element,
      handler: onElement,
    });

    press('k', { ctrlKey: true });
    expect(app.handler).toHaveBeenCalledTimes(1);
    expect(onElement).not.toHaveBeenCalled();

    // Inside the element, its own hotkey runs and the page-wide one, in a narrower scope, does not.
    const event = { key: 'k', ctrlKey: true, bubbles: true };
    element.dispatchEvent(new KeyboardEvent('keydown', event));
    element.dispatchEvent(new KeyboardEvent('keyup', event));
    expect(onElement).toHaveBeenCalledTimes(1);
    expect(app.handler).toHaveBeenCalledTimes(1);

    element.remove();
  });

  it('runs both hotkeys when they are in the same scope', () => {
    const first = jest.fn();
    const second = jest.fn();
    hotkeys.register({ id: 'test:first', keys: 'Control+K', label: 'First', handler: first });
    hotkeys.register({ id: 'test:second', keys: 'Control+K', label: 'Second', handler: second });

    pressKeys();

    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });
});
