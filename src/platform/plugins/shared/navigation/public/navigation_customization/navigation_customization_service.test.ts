/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Subject, of } from 'rxjs';
import { coreMock } from '@kbn/core/public/mocks';
import type { NavigationCustomization } from '@kbn/core-chrome-browser';
import { openCustomizeNavigationModal } from '@kbn/navigation-customization-components';
import { NavigationCustomizationService } from './navigation_customization_service';
import { NAV_AUTO_HIDDEN_STORAGE_KEY, NAV_CUSTOMIZATION_STORAGE_KEY } from '../../common/constants';
import { NAV_CUSTOMIZATION_EVENT_TYPE, NAV_LOADED_EVENT_TYPE } from './telemetry';

jest.mock('@kbn/navigation-customization-components', () => ({
  createCustomizeNavMenuLink: jest.fn((_openModal: () => void) => ({
    iconType: 'controls',
    label: 'Customize navigation',
    href: '',
    order: 500,
    content: jest.fn(),
  })),
  openCustomizeNavigationModal: jest.fn(),
}));

// The modal opener dynamically imports computeMoves; stub it so the import resolves.
jest.mock('@kbn/core-chrome-navigation-customization', () => ({
  ...jest.requireActual('@kbn/core-chrome-navigation-customization'),
  computeMoves: jest.fn().mockReturnValue([]),
}));

jest.mock('@kbn/core-chrome-browser-navigation-utils', () => ({
  getNavigationNodeIcon: jest.fn().mockReturnValue(undefined),
}));

const openModalMock = openCustomizeNavigationModal as jest.Mock;

/** Drain the microtask queue (dynamic import()s, resolved promise .then()s) before asserting. */
const flushAsync = () => new Promise((resolve) => setImmediate(resolve));

const makeDeps = (overrides?: {
  isUnauthenticated?: boolean;
  userStorageValue?: NavigationCustomization | undefined;
}) => {
  const userStorage$ = new Subject<NavigationCustomization | undefined>();

  const core = coreMock.createStart();
  core.userStorage.peek.mockReturnValue(overrides?.userStorageValue);
  core.userStorage.get$.mockReturnValue(userStorage$);
  // The per-load event is gated on this resolving (so EBT stamps context.userId).
  (core.security.authc.getCurrentUser as jest.Mock).mockResolvedValue({ username: 'test-user' });

  const fakeNav = {
    renderableNodes: [
      { id: 'a', title: 'App A' },
      { id: 'b', title: 'App B' },
    ],
    overflowItemIds: [],
    defaultItemIds: ['a', 'b'],
  };

  const chrome = {
    project: {
      registerCustomizeNavigationHandler: jest.fn(),
      setNavigationCustomization: jest.fn(),
      getNavigation$: jest.fn().mockReturnValue(of(fakeNav)),
    },
  } as unknown as Parameters<NavigationCustomizationService['start']>[0]['chrome'];

  const security = {
    navControlService: {
      addUserMenuLinks: jest.fn(),
    },
  } as unknown as NonNullable<
    Parameters<NavigationCustomizationService['enableUi']>[0]['security']
  >;

  return {
    core,
    chrome,
    security,
    userStorage$,
    isUnauthenticated: overrides?.isUnauthenticated ?? false,
  };
};

describe('NavigationCustomizationService', () => {
  describe('start()', () => {
    it('seeds setNavigationCustomization synchronously from the cache via peek, before any get$ emission', () => {
      const seeded: NavigationCustomization = { moves: [{ id: 'b', afterId: 'a' }], hidden: [] };
      const { core, chrome, isUnauthenticated } = makeDeps({ userStorageValue: seeded });
      const service = new NavigationCustomizationService();

      service.start({ core, chrome, isUnauthenticated });

      // Seed happened synchronously inside start(), without waiting on get$.
      expect(core.userStorage.peek).toHaveBeenCalledWith(NAV_CUSTOMIZATION_STORAGE_KEY);
      expect(chrome.project.setNavigationCustomization).toHaveBeenCalledWith(seeded);
    });

    it('subscribes to stored customization and calls setNavigationCustomization', () => {
      const { core, chrome, userStorage$, isUnauthenticated } = makeDeps();
      const service = new NavigationCustomizationService();

      service.start({ core, chrome, isUnauthenticated });

      const customization: NavigationCustomization = {
        moves: [{ id: 'a', afterId: null }],
        hidden: [],
      };
      userStorage$.next(customization);

      expect(chrome.project.setNavigationCustomization).toHaveBeenCalledWith(customization);
    });

    it('calls setNavigationCustomization with undefined when storage has no value', () => {
      const { core, chrome, userStorage$, isUnauthenticated } = makeDeps();
      const service = new NavigationCustomizationService();

      service.start({ core, chrome, isUnauthenticated });
      userStorage$.next(undefined);

      expect(chrome.project.setNavigationCustomization).toHaveBeenCalledWith(undefined);
    });

    it('does not subscribe when isUnauthenticated is true', () => {
      const { core, chrome } = makeDeps({ isUnauthenticated: true });
      const service = new NavigationCustomizationService();

      service.start({ core, chrome, isUnauthenticated: true });

      expect(core.userStorage.get$).not.toHaveBeenCalled();
      expect(chrome.project.setNavigationCustomization).not.toHaveBeenCalled();
    });

    it('stops forwarding updates after stop()', () => {
      const { core, chrome, userStorage$, isUnauthenticated } = makeDeps();
      const service = new NavigationCustomizationService();

      service.start({ core, chrome, isUnauthenticated });
      // Ignore the synchronous seed fired during start(); this test covers the
      // get$ subscription specifically.
      (chrome.project.setNavigationCustomization as jest.Mock).mockClear();
      service.stop();

      userStorage$.next({ moves: [], hidden: [] });

      expect(chrome.project.setNavigationCustomization).not.toHaveBeenCalled();
    });
  });

  describe('enableUi()', () => {
    it('registers the chrome handler on first call', () => {
      const { core, chrome } = makeDeps();
      const service = new NavigationCustomizationService();

      service.enableUi({ core, chrome });

      expect(chrome.project.registerCustomizeNavigationHandler).toHaveBeenCalledTimes(1);
    });

    it('does not re-register the handler on subsequent calls', () => {
      const { core, chrome, security } = makeDeps();
      const service = new NavigationCustomizationService();

      service.enableUi({ core, chrome });
      service.enableUi({ core, chrome });
      service.enableUi({ core, chrome, security });

      expect(chrome.project.registerCustomizeNavigationHandler).toHaveBeenCalledTimes(1);
    });

    it('adds the user-menu link when security is provided', async () => {
      const { core, chrome, security } = makeDeps();
      const service = new NavigationCustomizationService();

      service.enableUi({ core, chrome, security });
      await flushAsync();

      expect(security.navControlService.addUserMenuLinks).toHaveBeenCalledTimes(1);
      const [links] = (security.navControlService.addUserMenuLinks as jest.Mock).mock.calls[0];
      expect(links).toHaveLength(1);
      expect(links[0]).toMatchObject({ iconType: 'controls', order: 500 });
    });

    it('does not add the menu link when security is absent', async () => {
      const { core, chrome, security } = makeDeps();
      const service = new NavigationCustomizationService();

      service.enableUi({ core, chrome }); // no security
      await flushAsync();

      expect(security.navControlService.addUserMenuLinks).not.toHaveBeenCalled();
    });

    it('adds the menu link once even when enableUi is called multiple times with security', async () => {
      const { core, chrome, security } = makeDeps();
      const service = new NavigationCustomizationService();

      service.enableUi({ core, chrome, security });
      service.enableUi({ core, chrome, security });
      await flushAsync();

      expect(security.navControlService.addUserMenuLinks).toHaveBeenCalledTimes(1);
    });

    it('adds the menu link on a later call after the handler was registered without security', async () => {
      const { core, chrome, security } = makeDeps();
      const service = new NavigationCustomizationService();

      // Stateful path: register handler synchronously (no security yet)
      service.enableUi({ core, chrome });
      // Later: active space confirmed, add menu link
      service.enableUi({ core, chrome, security });
      await flushAsync();

      expect(chrome.project.registerCustomizeNavigationHandler).toHaveBeenCalledTimes(1);
      expect(security.navControlService.addUserMenuLinks).toHaveBeenCalledTimes(1);
    });
  });

  // Payload/state derivation for these events is covered in
  // navigation_customization_reporter.test.ts; here we only assert that the
  // service wires the reporter to the right lifecycle points and inputs.
  describe('per-load nav-state event', () => {
    it('emits once the solution resolves, gated on the user signal', async () => {
      const { core, chrome } = makeDeps();
      const reportEvent = core.analytics.reportEvent as jest.Mock;
      const service = new NavigationCustomizationService();

      service.enableUi({ core, chrome, solution: 'es' });

      // Not emitted synchronously: it waits for getCurrentUser() to resolve so
      // EBT's context.userId is stamped before the event ships.
      expect(core.security.authc.getCurrentUser).toHaveBeenCalledTimes(1);
      expect(reportEvent).not.toHaveBeenCalled();

      await flushAsync();

      expect(reportEvent).toHaveBeenCalledTimes(1);
      expect(reportEvent).toHaveBeenCalledWith(NAV_LOADED_EVENT_TYPE, {
        nav_customize_state: false,
      });
    });

    it('never writes to User Storage to emit the event', () => {
      const { core, chrome } = makeDeps();
      const service = new NavigationCustomizationService();

      service.enableUi({ core, chrome, solution: 'es' });

      expect(core.userStorage.set).not.toHaveBeenCalled();
      expect(core.userStorage.remove).not.toHaveBeenCalled();
    });

    it.each([
      ['only items hideItemByDefault hid', ['discover'], false],
      ['items the user hid too', ['discover', 'dashboards'], true],
    ] as Array<[string, NavigationCustomization['hidden'], boolean]>)(
      'counts as customized by the user only for their own changes: %s',
      async (_label, hidden, expected) => {
        const { core, chrome } = makeDeps();
        const stored: Record<string, unknown> = {
          [NAV_CUSTOMIZATION_STORAGE_KEY]: { moves: [], hidden },
          [NAV_AUTO_HIDDEN_STORAGE_KEY]: { discover: 'hidden' },
        };
        core.userStorage.peek.mockImplementation(
          ((key: string) => stored[key]) as typeof core.userStorage.peek
        );
        const service = new NavigationCustomizationService();

        service.enableUi({ core, chrome, solution: 'es' });
        await flushAsync();

        expect(core.analytics.reportEvent).toHaveBeenCalledWith(NAV_LOADED_EVENT_TYPE, {
          nav_customize_state: expected,
        });
      }
    );

    it('does not report before the solution is resolved (handler-only registration)', async () => {
      const { core, chrome } = makeDeps();
      const reportEvent = core.analytics.reportEvent as jest.Mock;
      const service = new NavigationCustomizationService();

      service.enableUi({ core, chrome }); // no solution yet
      await flushAsync();

      expect(core.security.authc.getCurrentUser).not.toHaveBeenCalled();
      expect(reportEvent).not.toHaveBeenCalled();
    });
  });

  describe('openModal() callbacks', () => {
    const openModalGetCallbacks = async (
      savedCustomization?: NavigationCustomization
    ): Promise<any> => {
      const { openCustomizeNavigationModal: openCustomizeNavigationModalModule } =
        await import('@kbn/navigation-customization-components');
      (openCustomizeNavigationModalModule as jest.Mock).mockClear();

      const { core, chrome } = makeDeps();
      (core.userStorage.peek as jest.Mock).mockReturnValue(savedCustomization);

      const service = new NavigationCustomizationService();
      service.start({ core, chrome, isUnauthenticated: false });
      service.enableUi({ core, chrome });
      await flushAsync();

      const [handler] = (chrome.project.registerCustomizeNavigationHandler as jest.Mock).mock
        .calls[0];
      // openModal fires run() without awaiting it, so flush microtasks to let the
      // dynamic imports and getNavigationItems resolve before inspecting callbacks.
      (handler as () => void)();
      await flushAsync();
      await flushAsync();

      const callbacks = (openCustomizeNavigationModalModule as jest.Mock).mock.calls[0]?.[0];
      return { core, chrome, callbacks };
    };

    afterEach(() => {
      jest.clearAllMocks();
    });

    it('onReset does not write to User Storage', async () => {
      const { core, callbacks } = await openModalGetCallbacks();
      await callbacks.onReset();
      expect(core.userStorage.remove).not.toHaveBeenCalled();
      expect(core.userStorage.set).not.toHaveBeenCalled();
    });

    it('onReset clears the live nav preview', async () => {
      const { chrome, callbacks } = await openModalGetCallbacks();
      await callbacks.onReset();
      expect(chrome.project.setNavigationCustomization).toHaveBeenCalledWith(undefined);
    });

    it('onSave with a real customization writes to userStorage', async () => {
      const { core, callbacks } = await openModalGetCallbacks();
      const c: NavigationCustomization = { moves: [{ id: 'a', afterId: null }], hidden: [] };
      callbacks.onSave(c);
      expect(core.userStorage.set).toHaveBeenCalledWith(NAV_CUSTOMIZATION_STORAGE_KEY, c);
      expect(core.userStorage.remove).not.toHaveBeenCalled();
    });

    it('onSave with the identity customization removes the stored key', async () => {
      const { core, callbacks } = await openModalGetCallbacks();
      const c: NavigationCustomization = { moves: [], hidden: [] };
      callbacks.onSave(c);
      expect(core.userStorage.remove).toHaveBeenCalledWith(NAV_CUSTOMIZATION_STORAGE_KEY);
      expect(core.userStorage.set).not.toHaveBeenCalled();
    });

    it('Cancel after Reset leaves User Storage untouched and restores the live nav', async () => {
      const saved: NavigationCustomization = { moves: [{ id: 'b', afterId: 'a' }], hidden: [] };
      const { core, chrome, callbacks } = await openModalGetCallbacks(saved);
      await callbacks.onReset();
      callbacks.onClose();
      expect(core.userStorage.remove).not.toHaveBeenCalled();
      expect(core.userStorage.set).not.toHaveBeenCalled();
      expect(chrome.project.setNavigationCustomization).toHaveBeenLastCalledWith(saved);
    });
  });

  describe('save reporting', () => {
    beforeEach(() => {
      openModalMock.mockClear();
    });

    /**
     * Opens the modal through the registered chrome handler and returns the
     * `onSave` callback the service handed to `openCustomizeNavigationModal`,
     * plus the analytics mock. The per-load nav-state event fires from `enableUi`,
     * so we clear analytics after opening to isolate the save event under test.
     */
    const openModalAndGetOnSave = async (
      deps: ReturnType<typeof makeDeps>
    ): Promise<{
      onSave: (c: NavigationCustomization, order: string[], hiddenIds: string[]) => void;
      reportEvent: jest.Mock;
    }> => {
      const { core, chrome } = deps;
      const service = new NavigationCustomizationService();

      service.enableUi({ core, chrome, solution: 'es' });

      const handler = (chrome.project.registerCustomizeNavigationHandler as jest.Mock).mock
        .calls[0][0] as () => void;
      handler();
      await flushAsync();

      const reportEvent = core.analytics.reportEvent as jest.Mock;
      reportEvent.mockClear();

      const { onSave } = openModalMock.mock.calls[0][0];
      return { onSave, reportEvent };
    };

    // Payload derivation (action / did_customize / item arrays) is covered in
    // the reporter test; here we assert the save event fires only after the
    // write resolves, with the modal's inputs forwarded through.
    it('reports the save event, forwarding modal inputs, after persistence resolves', async () => {
      const deps = makeDeps();
      const { onSave, reportEvent } = await openModalAndGetOnSave(deps);

      onSave({ moves: [{ id: 'b', afterId: null }], hidden: [] }, ['b', 'a'], []);
      await flushAsync();

      expect(reportEvent).toHaveBeenCalledTimes(1);
      expect(reportEvent).toHaveBeenCalledWith(
        NAV_CUSTOMIZATION_EVENT_TYPE,
        expect.objectContaining({
          action: 'customization_saved',
          did_customize: true,
          visible_item_ids: ['b', 'a'],
        })
      );
    });

    it('does not report when persistence fails', async () => {
      const deps = makeDeps();
      // Both the set (real customization) and remove (reset) paths can reject
      // on a User Storage write failure; fail both so either branch is covered.
      (deps.core.userStorage.set as jest.Mock).mockRejectedValue(new Error('Forbidden'));
      (deps.core.userStorage.remove as jest.Mock).mockRejectedValue(new Error('Forbidden'));
      const { onSave, reportEvent } = await openModalAndGetOnSave(deps);

      onSave({ moves: [{ id: 'b', afterId: null }], hidden: [] }, ['b', 'a'], []);
      await flushAsync();

      // The write failed (the user saw the error toast instead), so no event is
      // emitted for a customization that never landed.
      expect(deps.core.userStorage.set).toHaveBeenCalled();
      expect(reportEvent).not.toHaveBeenCalled();
      expect(deps.core.notifications.toasts.addError).toHaveBeenCalled();
    });
  });

  /** Starts the service on an in-memory user storage holding the given values. */
  /** The active nav's default order in these tests. */
  const DEFAULT_ITEM_IDS = ['a', 'b', 'c', 'discover', 'dashboards'];

  const startWithStorage = ({
    autoHidden,
    customization,
    isUnauthenticated = false,
    isCustomizable = true,
  }: {
    autoHidden?: Record<string, 'hidden' | 'skipped'>;
    customization?: NavigationCustomization;
    isUnauthenticated?: boolean;
    /** `unknown` leaves it unset, as before the active space resolves. */
    isCustomizable?: boolean | 'unknown';
  }) => {
    const deps = makeDeps({ isUnauthenticated });
    // What the server holds; the hide reads it fresh, not from the page's preloaded copy.
    const stored: Record<string, unknown> = {
      [NAV_AUTO_HIDDEN_STORAGE_KEY]: autoHidden,
      [NAV_CUSTOMIZATION_STORAGE_KEY]: customization,
    };
    (deps.core.http.get as jest.Mock).mockImplementation((path: string) =>
      Promise.resolve({ value: stored[decodeURIComponent(path.split('/').pop() ?? '')] })
    );
    (deps.chrome.project.getNavigation$ as jest.Mock).mockReturnValue(
      of({ renderableNodes: [], overflowItemIds: [], defaultItemIds: DEFAULT_ITEM_IDS })
    );
    (deps.core.userStorage.set as jest.Mock).mockImplementation((key: string, value: unknown) => {
      stored[key] = value;
      return Promise.resolve(value);
    });
    (deps.core.userStorage.remove as jest.Mock).mockImplementation((key: string) => {
      delete stored[key];
      return Promise.resolve();
    });
    const service = new NavigationCustomizationService();
    service.start({ core: deps.core, chrome: deps.chrome, isUnauthenticated });
    if (isCustomizable !== 'unknown') service.setCustomizable(isCustomizable);
    return { ...deps, service };
  };

  describe('hideItemByDefault()', () => {
    it('hides the item, keeps the existing customization, and marks it as done', async () => {
      const { core, service } = startWithStorage({
        autoHidden: { other: 'skipped' },
        customization: { moves: [{ id: 'c', afterId: 'a' }], hidden: ['discover'] },
      });

      await expect(service.hideItemByDefault('a')).resolves.toBe('hidden');

      expect(core.userStorage.set).toHaveBeenCalledWith(NAV_CUSTOMIZATION_STORAGE_KEY, {
        moves: [{ id: 'c', afterId: 'a' }],
        hidden: ['discover', 'a'],
      });
      expect(core.userStorage.set).toHaveBeenLastCalledWith(NAV_AUTO_HIDDEN_STORAGE_KEY, {
        other: 'skipped',
        a: 'hidden',
      });
    });

    it('hides the item when the user has no stored customization', async () => {
      const { core, service } = startWithStorage({});

      await expect(service.hideItemByDefault('a')).resolves.toBe('hidden');

      expect(core.userStorage.set).toHaveBeenCalledWith(NAV_CUSTOMIZATION_STORAGE_KEY, {
        moves: [],
        hidden: ['a'],
      });
      expect(core.userStorage.set).toHaveBeenCalledWith(NAV_AUTO_HIDDEN_STORAGE_KEY, {
        a: 'hidden',
      });
    });

    it('does nothing when it already ran for the item, so a restored item stays visible', async () => {
      const { core, service } = startWithStorage({
        autoHidden: { a: 'hidden' },
        customization: { moves: [], hidden: [] },
      });

      await expect(service.hideItemByDefault('a')).resolves.toBe('skipped');

      expect(core.userStorage.set).not.toHaveBeenCalled();
    });

    it.each([
      ['moved', { moves: [{ id: 'a', afterId: 'b' }], hidden: [] }],
      ['hidden', { moves: [], hidden: ['a'] }],
    ] as Array<[string, NavigationCustomization]>)(
      'leaves an item the user already %s alone, and marks it as done',
      async (_label, customization) => {
        const { core, service } = startWithStorage({ customization });

        await expect(service.hideItemByDefault('a')).resolves.toBe('skipped');

        expect(core.userStorage.set).not.toHaveBeenCalledWith(
          NAV_CUSTOMIZATION_STORAGE_KEY,
          expect.anything()
        );
        expect(core.userStorage.set).toHaveBeenCalledWith(NAV_AUTO_HIDDEN_STORAGE_KEY, {
          a: 'skipped',
        });
      }
    );

    // Dragging `a` one slot down can be saved as `b` moving to the top, which names only `b`.
    it('leaves an item the user dragged alone, even when the saved move names its neighbour', async () => {
      const { core, service } = startWithStorage({
        customization: { moves: [{ id: 'b', afterId: null }], hidden: [] },
      });

      await expect(service.hideItemByDefault('a')).resolves.toBe('skipped');

      expect(core.userStorage.set).not.toHaveBeenCalledWith(
        NAV_CUSTOMIZATION_STORAGE_KEY,
        expect.anything()
      );
    });

    // Default order: a, b, c, discover, dashboards.
    it.each([
      [
        'moved another item past it (discover to the top)',
        [{ id: 'discover', afterId: null }],
        'hidden',
      ],
      ['moved it further down (after discover)', [{ id: 'a', afterId: 'discover' }], 'skipped'],
    ] as Array<[string, NavigationCustomization['moves'], 'hidden' | 'skipped']>)(
      'judges by the resulting order when the user %s',
      async (_label, moves, expected) => {
        const { service } = startWithStorage({ customization: { moves, hidden: [] } });

        await expect(service.hideItemByDefault('a')).resolves.toBe(expected);
      }
    );

    it('keeps nav changes another tab saved after this page loaded', async () => {
      const { core, service } = startWithStorage({
        customization: { moves: [{ id: 'c', afterId: 'a' }], hidden: ['discover'] },
      });
      // This page's preloaded copy predates the other tab's save.
      core.userStorage.peek.mockReturnValue({ moves: [], hidden: [] });

      await service.hideItemByDefault('a');

      expect(core.userStorage.set).toHaveBeenCalledWith(NAV_CUSTOMIZATION_STORAGE_KEY, {
        moves: [{ id: 'c', afterId: 'a' }],
        hidden: ['discover', 'a'],
      });
    });

    it('leaves an id that is not in the active nav alone', async () => {
      const { core, service } = startWithStorage({});

      await expect(service.hideItemByDefault('not-in-this-nav')).resolves.toBe('skipped');

      expect(core.userStorage.set).not.toHaveBeenCalled();
    });

    it('still hides the item when another item was moved after it', async () => {
      const { service } = startWithStorage({
        customization: { moves: [{ id: 'b', afterId: 'a' }], hidden: [] },
      });

      await expect(service.hideItemByDefault('a')).resolves.toBe('hidden');
    });

    it('does not mark the item when hiding it fails, so a later call retries', async () => {
      const { core, service } = startWithStorage({});
      (core.userStorage.set as jest.Mock).mockRejectedValueOnce(new Error('Forbidden'));

      await expect(service.hideItemByDefault('a')).rejects.toThrow('Forbidden');

      expect(core.userStorage.set).toHaveBeenCalledTimes(1);
      expect(core.userStorage.set).not.toHaveBeenCalledWith(
        NAV_AUTO_HIDDEN_STORAGE_KEY,
        expect.anything()
      );
    });

    it('runs hides of different items one after another, so neither write is lost', async () => {
      const { core, service } = startWithStorage({});

      await Promise.all([service.hideItemByDefault('a'), service.hideItemByDefault('b')]);

      expect(core.userStorage.set).toHaveBeenLastCalledWith(NAV_AUTO_HIDDEN_STORAGE_KEY, {
        a: 'hidden',
        b: 'hidden',
      });
      expect(core.userStorage.set).toHaveBeenCalledWith(NAV_CUSTOMIZATION_STORAGE_KEY, {
        moves: [],
        hidden: ['a', 'b'],
      });
    });

    it('reports hidden only once for concurrent calls', async () => {
      const { core, service } = startWithStorage({});

      const results = await Promise.all([
        service.hideItemByDefault('a'),
        service.hideItemByDefault('a'),
      ]);

      expect(results).toEqual(['hidden', 'skipped']);
      expect(core.userStorage.set).toHaveBeenCalledTimes(2);
    });

    it('skips when user storage is unavailable', async () => {
      const { core, service } = startWithStorage({});
      (core.userStorage.isAvailable as jest.Mock).mockReturnValue(false);

      await expect(service.hideItemByDefault('a')).resolves.toBe('skipped');

      expect(core.userStorage.get).not.toHaveBeenCalled();
    });

    it('skips without writing anything when the active nav is the classic nav', async () => {
      const { core, service } = startWithStorage({ isCustomizable: false });

      await expect(service.hideItemByDefault('a')).resolves.toBe('skipped');

      expect(core.userStorage.set).not.toHaveBeenCalled();
    });

    it('waits until it is known whether the nav is customizable', async () => {
      const { service } = startWithStorage({ isCustomizable: 'unknown' });

      const result = service.hideItemByDefault('a');
      await flushAsync();
      service.setCustomizable(true);

      await expect(result).resolves.toBe('hidden');
    });

    it('skips when it does not learn in time whether the nav is customizable', async () => {
      jest.useFakeTimers();
      try {
        const { core, service } = startWithStorage({ isCustomizable: 'unknown' });

        const result = service.hideItemByDefault('a');
        await jest.advanceTimersByTimeAsync(10_000);

        await expect(result).resolves.toBe('skipped');
        expect(core.userStorage.set).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });

    it('skips for unauthenticated users', async () => {
      const { core, service } = startWithStorage({ isUnauthenticated: true });

      await expect(service.hideItemByDefault('a')).resolves.toBe('skipped');

      expect(core.userStorage.get).not.toHaveBeenCalled();
    });
  });

  describe('hasHideItemByDefaultRun()', () => {
    it('reads the preloaded record of items it already ran for', () => {
      const { core, chrome, isUnauthenticated } = makeDeps();
      core.userStorage.peek.mockImplementation(((key: string, defaultValue?: unknown) =>
        key === NAV_AUTO_HIDDEN_STORAGE_KEY
          ? { a: 'hidden' }
          : defaultValue) as typeof core.userStorage.peek);
      const service = new NavigationCustomizationService();
      service.start({ core, chrome, isUnauthenticated });

      expect(service.hasHideItemByDefaultRun('a')).toBe(true);
      expect(service.hasHideItemByDefaultRun('b')).toBe(false);
    });

    it('is false for unauthenticated users', () => {
      const { core, chrome } = makeDeps({ isUnauthenticated: true });
      const service = new NavigationCustomizationService();
      service.start({ core, chrome, isUnauthenticated: true });

      expect(service.hasHideItemByDefaultRun('a')).toBe(false);
    });
  });

  describe('openCustomizeNavigation()', () => {
    it('opens the customize navigation modal', async () => {
      openModalMock.mockClear();
      const { core, chrome, isUnauthenticated } = makeDeps();
      const service = new NavigationCustomizationService();
      service.start({ core, chrome, isUnauthenticated });
      service.setCustomizable(true);

      service.openCustomizeNavigation();
      await flushAsync();

      expect(openModalMock).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['the classic nav', false],
      ['a nav not yet known to be customizable', undefined],
    ])('does nothing for %s', async (_label, isCustomizable) => {
      openModalMock.mockClear();
      const { core, chrome, isUnauthenticated } = makeDeps();
      const service = new NavigationCustomizationService();
      service.start({ core, chrome, isUnauthenticated });
      if (isCustomizable !== undefined) service.setCustomizable(isCustomizable);

      service.openCustomizeNavigation();
      await flushAsync();

      expect(openModalMock).not.toHaveBeenCalled();
    });

    it('does nothing for unauthenticated users', async () => {
      openModalMock.mockClear();
      const { core, chrome } = makeDeps({ isUnauthenticated: true });
      const service = new NavigationCustomizationService();
      service.start({ core, chrome, isUnauthenticated: true });
      service.setCustomizable(true);

      service.openCustomizeNavigation();
      await flushAsync();

      expect(openModalMock).not.toHaveBeenCalled();
    });
  });
});
