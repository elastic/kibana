/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import './graph/__fixtures__/react_flow_test_setup';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { coreMock } from '@kbn/core/public/mocks';
import { forkedTrail } from './graph/__fixtures__/trail_fixtures';
import { loggerMock } from '@kbn/logging-mocks';
import { createTrailFlyoutOpener } from '../../trail_flyout_opener';
import { mountTrailFlyout } from './open_trail_flyout';

jest.mock('react-dom/client', () => {
  const actual = jest.requireActual('react-dom/client');
  return { ...actual, createRoot: jest.fn(actual.createRoot) };
});

const mockCreateRoot = jest.mocked(createRoot);

/** The flyout outside AlertZero's app: no router, no query client and no Kibana context around it. */
const createServices = () => {
  const core = coreMock.createStart();
  core.http.get.mockResolvedValue({ kind: 'trail', trail: forkedTrail('a1') });
  core.application.getUrlForApp.mockReturnValue('/app/somewhere');
  core.rendering.addContext.mockImplementation((element: React.ReactNode) => (
    <I18nProvider>
      <EuiProvider>{element}</EuiProvider>
    </I18nProvider>
  ));
  return core;
};

/** Unmounts what a test mounted: the Escape listener lives on the page, so a leftover one would leak into the next test. */
let mounted: Array<() => void> = [];

interface KeydownRegistration {
  target: EventTarget;
  listener: unknown;
  capture: boolean;
}

const mountFlyout = (core = createServices(), onClose = jest.fn()) => {
  let unmountFlyout: () => void = () => {};
  // The root renders asynchronously; act flushes its first render like a mounted app would be.
  act(() => {
    ({ unmount: unmountFlyout } = mountTrailFlyout({
      core,
      startDeps: {} as never,
      alertId: 'a1',
      onClose,
    }));
  });
  let isUnmounted = false;
  const unmount = () => {
    if (isUnmounted) return;
    isUnmounted = true;
    unmountFlyout();
  };
  mounted.push(unmount);
  return { unmount, core, onClose };
};

describe('mountTrailFlyout', () => {
  afterEach(() => {
    act(() => mounted.forEach((unmount) => unmount()));
    mounted = [];
    document.body.innerHTML = '';
  });

  it('renders the trail flyout of the alert with the services of the start contract', async () => {
    const { core } = mountFlyout();

    expect(await screen.findByTestId('trailFlyout')).toBeInTheDocument();
    expect(core.rendering.addContext).toHaveBeenCalled();
    await waitFor(() => expect(screen.getByTestId('trailSummary')).toBeInTheDocument());
    expect(core.http.get).toHaveBeenCalledWith(
      expect.stringContaining('a1'),
      expect.objectContaining({ version: expect.any(String) })
    );
    expect(screen.getByTestId('trailFlyoutTab-summary')).toHaveAttribute('aria-selected', 'true');
  });

  it('reports the flyout close button to its owner', async () => {
    const { onClose } = mountFlyout();

    fireEvent.click(await screen.findByTestId('euiFlyoutCloseButton'));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('can be unmounted from its own close button', async () => {
    const consoleError = jest.spyOn(console, 'error');
    let unmount: () => void = () => {};
    const onClose = jest.fn(() => unmount());
    ({ unmount } = mountFlyout(createServices(), onClose));

    fireEvent.click(await screen.findByTestId('euiFlyoutCloseButton'));

    await waitFor(() => expect(screen.queryByTestId('trailFlyout')).not.toBeInTheDocument());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it('removes the flyout and its container from the page on unmount', async () => {
    const { unmount } = mountFlyout();
    await screen.findByTestId('trailFlyout');

    act(() => unmount());

    expect(screen.queryByTestId('trailFlyout')).not.toBeInTheDocument();
    expect(
      document.body.querySelectorAll('[data-test-subj="alertzeroTrailFlyoutRoot"]')
    ).toHaveLength(0);
  });

  describe('when mounting throws', () => {
    const rootFlyouts = () =>
      document.body.querySelectorAll('[data-test-subj="alertzeroTrailFlyoutRoot"]');

    /** The keydown listeners that are live on the body: a leftover one would close a later flyout. */
    const spyOnBodyKeydown = () => {
      const added = jest.spyOn(document.body, 'addEventListener');
      const removed = jest.spyOn(document.body, 'removeEventListener');
      const keydowns = (spy: jest.SpyInstance) =>
        spy.mock.calls.filter(([type]) => type === 'keydown');
      return {
        liveListeners: () => keydowns(added).length - keydowns(removed).length,
        restore: () => {
          added.mockRestore();
          removed.mockRestore();
        },
      };
    };

    /** Mounts like a caller would, inside `act` as the root is unmounted again on a failure. */
    const mountInAct = (core: ReturnType<typeof createServices>) =>
      act(() => {
        mountTrailFlyout({ core, startDeps: {} as never, alertId: 'a1', onClose: jest.fn() });
      });

    const throwOnRender = (error: Error) => {
      mockCreateRoot.mockImplementationOnce((container, options) => {
        const root = jest.requireActual('react-dom/client').createRoot(container, options);
        return Object.assign(root, {
          render: () => {
            throw error;
          },
        });
      });
    };

    it('removes the container and the Escape listener, and rethrows the error', () => {
      const keydown = spyOnBodyKeydown();
      const error = new Error('render failed');
      throwOnRender(error);

      expect(() => mountInAct(createServices())).toThrow(error);

      expect(rootFlyouts()).toHaveLength(0);
      expect(keydown.liveListeners()).toBe(0);
      keydown.restore();
    });

    it('cleans up when the root cannot be created either', () => {
      const keydown = spyOnBodyKeydown();
      const error = new Error('createRoot failed');
      mockCreateRoot.mockImplementationOnce(() => {
        throw error;
      });

      expect(() => mountInAct(createServices())).toThrow(error);

      expect(rootFlyouts()).toHaveLength(0);
      expect(keydown.liveListeners()).toBe(0);
      keydown.restore();
    });

    it('cleans up when the context around the flyout cannot be built', () => {
      const keydown = spyOnBodyKeydown();
      const core = createServices();
      const error = new Error('addContext failed');
      core.rendering.addContext.mockImplementationOnce(() => {
        throw error;
      });

      expect(() => mountInAct(core)).toThrow(error);

      expect(rootFlyouts()).toHaveLength(0);
      expect(keydown.liveListeners()).toBe(0);
      keydown.restore();
    });

    it('lets the opener show its toast and open nothing, leaving no container behind', async () => {
      const core = createServices();
      throwOnRender(new Error('render failed'));
      const openTrailFlyout = createTrailFlyoutOpener({
        getServices: () => ({ core, startDeps: {} as never }),
        loadHost: () => Promise.resolve({ mountTrailFlyout }),
        logger: loggerMock.create(),
      });

      openTrailFlyout({ alertId: 'a1' });

      await waitFor(() => expect(core.notifications.toasts.addDanger).toHaveBeenCalledTimes(1));
      expect(rootFlyouts()).toHaveLength(0);
      expect(screen.queryByTestId('trailFlyout')).not.toBeInTheDocument();
    });
  });

  describe('Escape', () => {
    /**
     * Stand-ins for the handler of the flyout underneath: `EuiFlyout` listens to `keydown` on the
     * window, in the bubble phase, for any Escape, wherever the focus is. They are registered
     * before the trail opens, like the alert flyout's is.
     */
    let phases: number[] = [];
    const registerStandIns = () => {
      phases = [];
      const standIn = jest.fn((event: Event) => {
        phases.push(event.eventPhase);
      });
      const targets = [window, document, document.documentElement];
      for (const target of targets) {
        target.addEventListener('keydown', standIn);
        target.addEventListener('keydown', standIn, true);
      }
      return {
        standIn,
        remove: () =>
          targets.forEach((target) => {
            target.removeEventListener('keydown', standIn);
            target.removeEventListener('keydown', standIn, true);
          }),
      };
    };

    const pressEscape = (target: Element) => {
      const event = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        target.dispatchEvent(event);
      });
      return event;
    };

    /** How many times the stand-ins saw the Escape in the bubble phase (3 when nothing stopped it). */
    const bubbleStandInCalls = (_standIn: jest.Mock) =>
      phases.filter((phase) => phase !== Event.CAPTURING_PHASE);

    let standIns: ReturnType<typeof registerStandIns>;

    beforeEach(() => {
      standIns = registerStandIns();
    });

    afterEach(() => {
      standIns.remove();
    });

    it('closes only the trail flyout, once, when Escape is pressed inside it', async () => {
      const { onClose } = mountFlyout();
      const flyout = await screen.findByTestId('trailFlyout');
      standIns.standIn.mockClear();
      phases = [];

      const event = pressEscape(screen.getByTestId('trailFlyoutTab-summary'));

      expect(onClose).toHaveBeenCalledTimes(1);
      expect(bubbleStandInCalls(standIns.standIn)).toHaveLength(0);
      expect(event.defaultPrevented).toBe(true);
      expect(flyout).toBeInTheDocument();
    });

    it('closes the flyout once even when the owner unmounts it from onClose', async () => {
      let unmount: () => void = () => {};
      const onClose = jest.fn(() => unmount());
      ({ unmount } = mountFlyout(createServices(), onClose));
      const tab = await screen.findByTestId('trailFlyoutTab-summary');

      pressEscape(tab);

      expect(onClose).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(screen.queryByTestId('trailFlyout')).not.toBeInTheDocument());
    });

    it('leaves Escape pressed outside the flyout to the others and keeps the flyout open', async () => {
      const { onClose } = mountFlyout();
      await screen.findByTestId('trailFlyout');
      const page = document.createElement('button');
      document.body.appendChild(page);
      standIns.standIn.mockClear();
      phases = [];

      pressEscape(page);

      expect(bubbleStandInCalls(standIns.standIn)).toHaveLength(3);
      expect(onClose).not.toHaveBeenCalled();
    });

    it('leaves an Escape that something inside the flyout already handled alone', async () => {
      const { onClose } = mountFlyout();
      const tab = await screen.findByTestId('trailFlyoutTab-summary');
      const consume = (event: Event) => event.preventDefault();
      tab.addEventListener('keydown', consume);
      standIns.standIn.mockClear();
      phases = [];

      pressEscape(tab);

      expect(onClose).not.toHaveBeenCalled();
      expect(bubbleStandInCalls(standIns.standIn)).toHaveLength(3);
    });

    it('ignores other keys pressed inside the flyout', async () => {
      const { onClose } = mountFlyout();
      const tab = await screen.findByTestId('trailFlyoutTab-summary');
      standIns.standIn.mockClear();
      phases = [];

      tab.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

      expect(onClose).not.toHaveBeenCalled();
      expect(bubbleStandInCalls(standIns.standIn)).toHaveLength(3);
    });

    it('stops listening when it unmounts', async () => {
      const toCapture = (options?: boolean | AddEventListenerOptions) =>
        typeof options === 'boolean' ? options : Boolean(options?.capture);
      const isPageTarget = (target: EventTarget) =>
        target === window ||
        target === document ||
        target === document.documentElement ||
        target === document.body;
      const added: KeydownRegistration[] = [];
      const removed: KeydownRegistration[] = [];
      const { addEventListener, removeEventListener } = EventTarget.prototype;
      const addSpy = jest
        .spyOn(EventTarget.prototype, 'addEventListener')
        .mockImplementation(function (this: EventTarget, type, listener, options) {
          if (type === 'keydown' && isPageTarget(this)) {
            added.push({ target: this, listener, capture: toCapture(options) });
          }
          return addEventListener.call(this, type, listener, options);
        });
      const removeSpy = jest
        .spyOn(EventTarget.prototype, 'removeEventListener')
        .mockImplementation(function (this: EventTarget, type, listener, options) {
          if (type === 'keydown' && isPageTarget(this)) {
            removed.push({ target: this, listener, capture: toCapture(options) });
          }
          return removeEventListener.call(this, type, listener, options);
        });
      const { unmount, onClose } = mountFlyout();
      await screen.findByTestId('trailFlyoutTab-summary');
      expect(added.length).toBeGreaterThan(0);

      act(() => unmount());

      added.forEach((registration) => expect(removed).toContainEqual(registration));
      addSpy.mockRestore();
      removeSpy.mockRestore();
      standIns.standIn.mockClear();
      phases = [];
      const page = document.createElement('button');
      document.body.appendChild(page);
      pressEscape(page);
      expect(bubbleStandInCalls(standIns.standIn)).toHaveLength(3);
      expect(onClose).not.toHaveBeenCalled();
    });

    it('does not stack listeners when a second flyout mounts after the first unmounted', async () => {
      const first = mountFlyout();
      await screen.findByTestId('trailFlyout');
      act(() => first.unmount());
      const second = mountFlyout();
      const tab = await screen.findByTestId('trailFlyoutTab-summary');

      pressEscape(tab);

      expect(second.onClose).toHaveBeenCalledTimes(1);
      expect(first.onClose).not.toHaveBeenCalled();
    });

    it('keeps a single listener when openTrailFlyout is called again while a flyout is open', async () => {
      const core = createServices();
      const addSpy = jest.spyOn(document.body, 'addEventListener');
      const openTrailFlyout = createTrailFlyoutOpener({
        getServices: () => ({ core, startDeps: {} as never }),
        loadHost: () => Promise.resolve({ mountTrailFlyout }),
        logger: loggerMock.create(),
      });
      const closeAll = () => act(() => handles.forEach((handle) => handle.close()));
      const handles: Array<{ close: () => void }> = [];

      const keydownCalls = (spy: jest.SpyInstance) =>
        spy.mock.calls.filter(([type]) => type === 'keydown').length;
      const removeSpy = jest.spyOn(document.body, 'removeEventListener');

      handles.push(openTrailFlyout({ alertId: 'a1' }));
      await screen.findByTestId('trailFlyout');
      expect(keydownCalls(addSpy)).toBe(1);
      // Opening a second flyout unmounts the first one, which React wants inside `act`.
      act(() => {
        handles.push(openTrailFlyout({ alertId: 'a2' }));
      });
      await waitFor(() => expect(keydownCalls(addSpy)).toBe(2));

      // The first flyout's listener went with it, so one is live.
      expect(keydownCalls(removeSpy)).toBe(1);
      await waitFor(() => expect(screen.getAllByTestId('trailFlyout')).toHaveLength(1));

      closeAll();

      expect(keydownCalls(removeSpy)).toBe(2);
      expect(screen.queryByTestId('trailFlyout')).not.toBeInTheDocument();
      addSpy.mockRestore();
      removeSpy.mockRestore();
    });
  });
});
