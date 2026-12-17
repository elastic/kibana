/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject, Observable } from 'rxjs';
import { coreMock } from '@kbn/core/public/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { createTrailFlyoutOpener } from './trail_flyout_opener';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: Error) => void;
}

const defer = <T>(): Deferred<T> => {
  let resolve: Deferred<T>['resolve'] = () => {};
  let reject: Deferred<T>['reject'] = () => {};
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0));

const setup = ({ started = true }: { started?: boolean } = {}) => {
  const core = coreMock.createStart();
  // As the application service's: it replays the current location to every new subscriber.
  const location$ = new BehaviorSubject('/app/security/alerts');
  core.application.currentLocation$ = location$;
  const startDeps = {} as never;
  const logger = loggerMock.create();
  const unmounts: jest.Mock[] = [];
  const mountTrailFlyout = jest.fn(() => {
    const unmount = jest.fn();
    unmounts.push(unmount);
    return { unmount };
  });
  const host = defer<{ mountTrailFlyout: typeof mountTrailFlyout }>();
  const loadHost = jest.fn(() => host.promise);
  const openTrailFlyout = createTrailFlyoutOpener({
    getServices: () => (started ? { core, startDeps } : undefined),
    loadHost,
    logger,
  });
  const loadOk = async () => {
    host.resolve({ mountTrailFlyout });
    await flushPromises();
  };
  return {
    core,
    startDeps,
    logger,
    mountTrailFlyout,
    unmounts,
    loadHost,
    host,
    loadOk,
    openTrailFlyout,
    location$,
  };
};

describe('createTrailFlyoutOpener', () => {
  it('returns a handle at once and mounts the flyout for the alert once the host has loaded', async () => {
    const { openTrailFlyout, mountTrailFlyout, loadHost, loadOk, core, startDeps } = setup();

    const handle = openTrailFlyout({ alertId: 'alert-1' });

    expect(typeof handle.close).toBe('function');
    expect(loadHost).toHaveBeenCalledTimes(1);
    expect(mountTrailFlyout).not.toHaveBeenCalled();

    await loadOk();

    expect(mountTrailFlyout).toHaveBeenCalledTimes(1);
    expect(mountTrailFlyout).toHaveBeenCalledWith({
      core,
      startDeps,
      alertId: 'alert-1',
      onClose: expect.any(Function),
    });
  });

  it('close() removes the open flyout, and closing again does nothing', async () => {
    const { openTrailFlyout, unmounts, loadOk } = setup();
    const handle = openTrailFlyout({ alertId: 'alert-1' });
    await loadOk();

    handle.close();
    handle.close();

    expect(unmounts).toHaveLength(1);
    expect(unmounts[0]).toHaveBeenCalledTimes(1);
  });

  it('the flyout asking to close (its close button) removes it', async () => {
    const { openTrailFlyout, mountTrailFlyout, unmounts, loadOk } = setup();
    openTrailFlyout({ alertId: 'alert-1' });
    await loadOk();

    const [[{ onClose }]] = mountTrailFlyout.mock.calls as unknown as [[{ onClose: () => void }]];
    onClose();

    expect(unmounts[0]).toHaveBeenCalledTimes(1);
  });

  it('close() before the host has loaded cancels the open: nothing is ever mounted', async () => {
    const { openTrailFlyout, mountTrailFlyout, loadOk, core } = setup();
    const handle = openTrailFlyout({ alertId: 'alert-1' });

    handle.close();
    await loadOk();

    expect(mountTrailFlyout).not.toHaveBeenCalled();
    expect(core.notifications.toasts.addDanger).not.toHaveBeenCalled();
  });

  it('a second call closes the first flyout and opens the new one', async () => {
    const { openTrailFlyout, mountTrailFlyout, unmounts, loadOk } = setup();
    openTrailFlyout({ alertId: 'alert-1' });
    await loadOk();

    openTrailFlyout({ alertId: 'alert-2' });
    await flushPromises();

    expect(unmounts[0]).toHaveBeenCalledTimes(1);
    expect(mountTrailFlyout).toHaveBeenCalledTimes(2);
    expect(mountTrailFlyout).toHaveBeenLastCalledWith(
      expect.objectContaining({ alertId: 'alert-2' })
    );
    expect(unmounts[1]).not.toHaveBeenCalled();
  });

  it('a second call made while the first is still loading cancels the first', async () => {
    const { openTrailFlyout, mountTrailFlyout, loadOk } = setup();
    openTrailFlyout({ alertId: 'alert-1' });
    openTrailFlyout({ alertId: 'alert-2' });

    await loadOk();

    expect(mountTrailFlyout).toHaveBeenCalledTimes(1);
    expect(mountTrailFlyout).toHaveBeenCalledWith(expect.objectContaining({ alertId: 'alert-2' }));
  });

  it('closing a replaced handle does not close the flyout that replaced it', async () => {
    const { openTrailFlyout, unmounts, loadOk } = setup();
    const first = openTrailFlyout({ alertId: 'alert-1' });
    await loadOk();
    openTrailFlyout({ alertId: 'alert-2' });
    await flushPromises();

    first.close();

    expect(unmounts[1]).not.toHaveBeenCalled();
  });

  it('shows a danger toast and leaves nothing open when the host fails to load', async () => {
    const { openTrailFlyout, mountTrailFlyout, host, core, logger } = setup();
    const handle = openTrailFlyout({ alertId: 'alert-1' });

    host.reject(new Error('chunk failed'));
    await flushPromises();

    expect(core.notifications.toasts.addDanger).toHaveBeenCalledTimes(1);
    expect(core.notifications.toasts.addDanger).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringMatching(/trail/i) })
    );
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(mountTrailFlyout).not.toHaveBeenCalled();
    expect(() => handle.close()).not.toThrow();
  });

  it('shows no toast when the host fails to load after the open was cancelled', async () => {
    const { openTrailFlyout, host, core } = setup();
    openTrailFlyout({ alertId: 'alert-1' }).close();

    host.reject(new Error('chunk failed'));
    await flushPromises();

    expect(core.notifications.toasts.addDanger).not.toHaveBeenCalled();
  });

  it('opens nothing and loads nothing before the plugin has started', () => {
    const { openTrailFlyout, loadHost, core } = setup({ started: false });

    const handle = openTrailFlyout({ alertId: 'alert-1' });

    expect(() => handle.close()).not.toThrow();
    expect(loadHost).not.toHaveBeenCalled();
    expect(core.notifications.toasts.addDanger).not.toHaveBeenCalled();
  });

  describe('when the app location changes', () => {
    it('closes the open flyout once, however many locations follow', async () => {
      const { openTrailFlyout, unmounts, loadOk, location$ } = setup();
      openTrailFlyout({ alertId: 'alert-1' });
      await loadOk();

      location$.next('/app/security/rules');
      location$.next('/app/security/cases');

      expect(unmounts).toHaveLength(1);
      expect(unmounts[0]).toHaveBeenCalledTimes(1);
    });

    it('does not close it for the location it was opened on', async () => {
      const { openTrailFlyout, unmounts, loadOk } = setup();
      openTrailFlyout({ alertId: 'alert-1' });
      await loadOk();

      expect(unmounts[0]).not.toHaveBeenCalled();
    });

    it('cancels an open whose host is still loading', async () => {
      const { openTrailFlyout, mountTrailFlyout, loadOk, location$ } = setup();
      openTrailFlyout({ alertId: 'alert-1' });

      location$.next('/app/security/rules');
      await loadOk();

      expect(mountTrailFlyout).not.toHaveBeenCalled();
    });

    it('leaves no subscription behind after any way to close', async () => {
      const { openTrailFlyout, mountTrailFlyout, loadOk, location$ } = setup();
      expect(location$.observed).toBe(false);

      const handle = openTrailFlyout({ alertId: 'alert-1' });
      await loadOk();
      expect(location$.observed).toBe(true);
      handle.close();
      expect(location$.observed).toBe(false);

      openTrailFlyout({ alertId: 'alert-2' });
      await flushPromises();
      const [, [{ onClose }]] = mountTrailFlyout.mock.calls as unknown as Array<
        [{ onClose: () => void }]
      >;
      expect(location$.observed).toBe(true);
      onClose();
      expect(location$.observed).toBe(false);

      openTrailFlyout({ alertId: 'alert-3' });
      location$.next('/app/security/rules');
      expect(location$.observed).toBe(false);
    });

    it('leaves no subscription behind when the location changes while it is being subscribed to', async () => {
      const { openTrailFlyout, mountTrailFlyout, core, loadOk } = setup();
      const teardown = jest.fn();
      core.application.currentLocation$ = new Observable<string>((subscriber) => {
        subscriber.next('/app/security/alerts');
        subscriber.next('/app/security/rules');
        return teardown;
      });

      openTrailFlyout({ alertId: 'alert-1' });
      await loadOk();

      expect(teardown).toHaveBeenCalledTimes(1);
      expect(mountTrailFlyout).not.toHaveBeenCalled();
    });

    it('leaves no subscription behind when the host fails to load', async () => {
      const { openTrailFlyout, host, location$ } = setup();
      openTrailFlyout({ alertId: 'alert-1' });

      host.reject(new Error('chunk failed'));
      await flushPromises();

      expect(location$.observed).toBe(false);
    });

    it('a second open replaces the first: one subscription, and a later navigation closes only the new flyout once', async () => {
      const { openTrailFlyout, unmounts, loadOk, location$ } = setup();
      openTrailFlyout({ alertId: 'alert-1' });
      await loadOk();

      openTrailFlyout({ alertId: 'alert-2' });
      await flushPromises();
      expect(unmounts[0]).toHaveBeenCalledTimes(1);
      expect(location$.observers).toHaveLength(1);

      location$.next('/app/security/rules');

      expect(unmounts[0]).toHaveBeenCalledTimes(1);
      expect(unmounts[1]).toHaveBeenCalledTimes(1);
      expect(location$.observers).toHaveLength(0);
    });
  });

  describe('when the browser history moves (Back, Forward)', () => {
    // The application's `currentLocation$` reports the path and the hash only: a Back that changes just
    // the query string (the Alerts page keeps its table and flyout state there) is only seen as `popstate`.
    const goBack = () => window.dispatchEvent(new PopStateEvent('popstate'));

    it('closes the open flyout once', async () => {
      const { openTrailFlyout, unmounts, loadOk } = setup();
      openTrailFlyout({ alertId: 'alert-1' });
      await loadOk();

      goBack();
      goBack();

      expect(unmounts).toHaveLength(1);
      expect(unmounts[0]).toHaveBeenCalledTimes(1);
    });

    it('cancels an open whose host is still loading', async () => {
      const { openTrailFlyout, mountTrailFlyout, loadOk } = setup();
      openTrailFlyout({ alertId: 'alert-1' });

      goBack();
      await loadOk();

      expect(mountTrailFlyout).not.toHaveBeenCalled();
    });

    it('does not close a flyout that was already closed', async () => {
      const { openTrailFlyout, unmounts, loadOk } = setup();
      const handle = openTrailFlyout({ alertId: 'alert-1' });
      await loadOk();
      handle.close();

      goBack();

      expect(unmounts[0]).toHaveBeenCalledTimes(1);
    });

    it('leaves no listener behind after any way to close, and none stacked by a second open', async () => {
      const added = jest.spyOn(window, 'addEventListener');
      const removed = jest.spyOn(window, 'removeEventListener');
      const popstates = (spy: jest.SpyInstance) =>
        spy.mock.calls.filter(([type]) => type === 'popstate').length;
      const { openTrailFlyout, mountTrailFlyout, loadOk, location$ } = setup();

      const first = openTrailFlyout({ alertId: 'alert-1' });
      await loadOk();
      openTrailFlyout({ alertId: 'alert-2' });
      await flushPromises();
      expect(popstates(added) - popstates(removed)).toBe(1);

      const [, [{ onClose }]] = mountTrailFlyout.mock.calls as unknown as Array<
        [{ onClose: () => void }]
      >;
      onClose();
      expect(popstates(added) - popstates(removed)).toBe(0);

      openTrailFlyout({ alertId: 'alert-3' });
      location$.next('/app/security/rules');
      expect(popstates(added) - popstates(removed)).toBe(0);

      first.close();
      added.mockRestore();
      removed.mockRestore();
    });
  });

  it('shows a danger toast and leaves nothing open when mounting the flyout throws', async () => {
    const { openTrailFlyout, mountTrailFlyout, loadOk, core, logger, location$ } = setup();
    mountTrailFlyout.mockImplementationOnce(() => {
      throw new Error('render failed');
    });

    const handle = openTrailFlyout({ alertId: 'alert-1' });
    await loadOk();

    expect(core.notifications.toasts.addDanger).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(location$.observed).toBe(false);
    expect(() => handle.close()).not.toThrow();
  });
});
