/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  BehaviorSubject,
  ReplaySubject,
  filter,
  firstValueFrom,
  of,
  take,
  takeUntil,
  timeout,
} from 'rxjs';
import { i18n } from '@kbn/i18n';
import type { CoreStart } from '@kbn/core/public';
import type {
  ChromeProjectNavigationNode,
  NavigationCustomization,
  SolutionId,
} from '@kbn/core-chrome-browser';
import type { InternalChromeStart } from '@kbn/core-chrome-browser-internal';
import type { SecurityPluginStart } from '@kbn/security-plugin/public';
import { getNavigationNodeIcon } from '@kbn/core-chrome-browser-navigation-utils';
import { toMountPoint } from '@kbn/react-kibana-mount';
import { NAV_AUTO_HIDDEN_STORAGE_KEY, NAV_CUSTOMIZATION_STORAGE_KEY } from '../../common/constants';
import { NavigationCustomizationReporter } from './navigation_customization_reporter';

/**
 * Upper bound for waiting on the first navigation snapshot when the modal is opened.
 * Falls back to empty lists instead of hanging the modal open if nav initialization triggers.
 */
const NAV_SNAPSHOT_TIMEOUT_MS = 5_000;

/**
 * Upper bound for `hideItemByDefault` waiting to learn whether the nav is customizable (stateful
 * only learns it once the active space resolves). On timeout it skips, and a later call retries.
 */
const CUSTOMIZABLE_TIMEOUT_MS = 10_000;

const EMPTY_CUSTOMIZATION: NavigationCustomization = { moves: [], hidden: [] };

/** `hidden`: the item was moved under More; `skipped`: it was left where it was. */
export type HideItemByDefaultResult = 'hidden' | 'skipped';

export interface NavigationCustomizationServiceStartDeps {
  core: CoreStart;
  chrome: InternalChromeStart;
  isUnauthenticated: boolean;
}

export interface NavigationCustomizationServiceUiDeps {
  core: CoreStart;
  chrome: InternalChromeStart;
  security?: SecurityPluginStart;
  solution?: SolutionId;
}

/**
 * Owns all navigation-customization concerns: stored-customization sync,
 * chrome handler registration, and user-menu link rendering.
 *
 * Both `handlerRegistered` and `menuLinkAdded` are tracked independently so
 * callers can invoke `enableUi` from different code paths (stateful handler
 * registration is synchronous; menu-link registration is async after the
 * active space resolves) without double-registering either capability.
 *
 * This file has no React or JSX. All UI is delegated to
 * `@kbn/navigation-customization-components` via dynamic imports.
 */
export class NavigationCustomizationService {
  private readonly stop$ = new ReplaySubject<void>(1);
  private readonly reporter = new NavigationCustomizationReporter();
  private handlerRegistered = false;
  private menuLinkAdded = false;
  private deps?: { core: CoreStart; chrome: InternalChromeStart };
  private readonly pendingHides = new Map<string, Promise<HideItemByDefaultResult>>();
  /** Whether the active nav is a solution nav users can customize; `undefined` until known. */
  private readonly isCustomizable$ = new BehaviorSubject<boolean | undefined>(undefined);

  /**
   * Applies the stored customization to the project navigation. Must be called
   * once per plugin lifecycle; skips if the user is unauthenticated.
   *
   * The stored value is seeded synchronously via `peek()` so the navigation has
   * the customization applied on first paint. The `get$()` subscription then
   * keeps it in sync with later updates (in-tab saves and multi-tab sync).
   */
  start({ core, chrome, isUnauthenticated }: NavigationCustomizationServiceStartDeps): void {
    if (isUnauthenticated) return;

    this.deps = { core, chrome };

    chrome.project.setNavigationCustomization(
      core.userStorage.peek<NavigationCustomization>(NAV_CUSTOMIZATION_STORAGE_KEY)
    );

    core.userStorage
      .get$<NavigationCustomization>(NAV_CUSTOMIZATION_STORAGE_KEY)
      .pipe(takeUntil(this.stop$))
      .subscribe((customization) => {
        chrome.project.setNavigationCustomization(customization);
      });
  }

  /**
   * Enables the customization UI. Each capability is independently idempotent:
   *
   * - Chrome handler: registered on the first call regardless of whether
   *   `security` is provided. Safe to call synchronously (before the active
   *   space is confirmed) because the handler is looked up lazily by chrome
   *   when the user actually clicks the customize button.
   *
   * - User-menu link: added the first time `security` is provided. In
   *   stateful mode this happens after the active space has confirmed a
   *   project-nav solution; in serverless mode it happens inside
   *   `navigation.initNavigation()`, once the solution ID is known.
   */
  enableUi({ core, chrome, security, solution }: NavigationCustomizationServiceUiDeps): void {
    if (!this.handlerRegistered) {
      this.handlerRegistered = true;
      chrome.project.registerCustomizeNavigationHandler(() => this.openModal(core, chrome));
    }

    // Once the active space resolves, enable save reporting and emit the
    // per-load nav-state event (the reporter dedupes it to once per lifecycle).
    if (solution) {
      this.isCustomizable$.next(true);
      this.reporter.markSolutionResolved();
      this.reporter.reportLoadedOnce({
        analytics: core.analytics,
        getCurrentUser: () => core.security.authc.getCurrentUser(),
        savedCustomization: core.userStorage.peek<NavigationCustomization>(
          NAV_CUSTOMIZATION_STORAGE_KEY
        ),
      });
    }

    if (!this.menuLinkAdded && security) {
      this.menuLinkAdded = true;
      const openModal = () => this.openModal(core, chrome);
      // Lazy-load the helper — it pulls in React + EUI that must stay out of
      // the page-load bundle.
      import('@kbn/navigation-customization-components').then(({ createCustomizeNavMenuLink }) => {
        security.navControlService.addUserMenuLinks([createCustomizeNavMenuLink(openModal)]);
      });
    }
  }

  stop(): void {
    this.stop$.next();
  }

  /**
   * Records whether the active space's nav can be customized (stateful: a solution view, not the
   * classic nav). On Serverless, `enableUi` records it when it receives the solution.
   */
  setCustomizable(isCustomizable: boolean): void {
    this.isCustomizable$.next(isCustomizable);
  }

  /**
   * Moves a top-level nav item under More for the current user, once per space.
   *
   * Skipped when it already ran for this item (so a user who restores it keeps it there), when
   * the user already moved or hid the item themselves, when user storage is unavailable, and when
   * the active nav can't be customized (so nothing is hidden where the user couldn't restore it).
   * Concurrent calls for the same item share one run, so only one of them reports `hidden`.
   */
  hideItemByDefault(id: string): Promise<HideItemByDefaultResult> {
    const pending = this.pendingHides.get(id);
    if (pending) return pending.then(() => 'skipped');

    const run = this.runHideItemByDefault(id).finally(() => this.pendingHides.delete(id));
    this.pendingHides.set(id, run);
    return run;
  }

  /**
   * Whether `hideItemByDefault` already ran for this item, so callers can skip their own checks.
   * Synchronous: the list is preloaded with the page.
   */
  isItemHiddenByDefault(id: string): boolean {
    return (
      this.deps?.core.userStorage.peek<string[]>(NAV_AUTO_HIDDEN_STORAGE_KEY, []).includes(id) ??
      false
    );
  }

  /** Opens the "Customize navigation" modal; a no-op when the active nav can't be customized. */
  openCustomizeNavigation(): void {
    if (!this.deps || this.isCustomizable$.getValue() !== true) return;
    this.openModal(this.deps.core, this.deps.chrome);
  }

  private async runHideItemByDefault(id: string): Promise<HideItemByDefaultResult> {
    const userStorage = this.deps?.core.userStorage;
    if (!userStorage?.isAvailable()) return 'skipped';

    const isCustomizable = await firstValueFrom(
      this.isCustomizable$.pipe(
        filter((value): value is boolean => value !== undefined),
        timeout({ first: CUSTOMIZABLE_TIMEOUT_MS, with: () => of(false) })
      )
    );
    if (!isCustomizable) return 'skipped';

    // Read with get(), not peek(): both are written below, and peek() could be a stale base.
    const autoHidden = await userStorage.get<string[]>(NAV_AUTO_HIDDEN_STORAGE_KEY, []);
    if (autoHidden.includes(id)) return 'skipped';

    const { moves, hidden } = await userStorage.get<NavigationCustomization>(
      NAV_CUSTOMIZATION_STORAGE_KEY,
      EMPTY_CUSTOMIZATION
    );
    const isCustomizedByUser =
      hidden.some((hiddenId) => hiddenId === id) || moves.some((move) => move.id === id);

    if (!isCustomizedByUser) {
      await userStorage.set<NavigationCustomization>(NAV_CUSTOMIZATION_STORAGE_KEY, {
        moves,
        // Hidden ids are node ids (`id ?? link`), not only deep links; the modal casts the same way.
        hidden: [...hidden, id] as NavigationCustomization['hidden'],
      });
    }

    // Marked last: if the write above fails, the next call tries again. If this write fails, the
    // next call finds the item already hidden and only marks it.
    await userStorage.set<string[]>(NAV_AUTO_HIDDEN_STORAGE_KEY, [...autoHidden, id]);

    return isCustomizedByUser ? 'skipped' : 'hidden';
  }

  private openModal(core: CoreStart, chrome: InternalChromeStart): void {
    const run = async () => {
      // Lazy-load the modal helper and computeMoves together so neither hits
      // the page-load bundle.
      const [{ openCustomizeNavigationModal }, { computeMoves }] = await Promise.all([
        import('@kbn/navigation-customization-components'),
        import('@kbn/core-chrome-navigation-customization'),
      ]);

      const { items, defaultItemIds } = await this.getNavigationItems(chrome);

      const savedCustomization = core.userStorage.peek<NavigationCustomization>(
        NAV_CUSTOMIZATION_STORAGE_KEY
      );

      // Captured after mountModal is called synchronously by openCustomizeNavigationModal.
      let closeModal: () => void = () => {};

      openCustomizeNavigationModal({
        items,
        defaultItemIds,
        computeMoves,
        onChange: (c) => chrome.project.setNavigationCustomization(c),
        onSave: (c, order, hiddenIds) => {
          // The live nav was already updated optimistically via onChange. The
          // User Storage write can still fail, so surface a toast rather than
          // letting the failure pass silently and the change vanish on the next
          // page load.
          //
          // When the user applied a reset (or manually returned every item to
          // its default position/visibility), the customization is the identity
          // — remove the stored key rather than writing an empty object so the
          // storage stays clean and a future page load starts with no key.
          const persist =
            c.moves.length === 0 && c.hidden.length === 0
              ? core.userStorage.remove(NAV_CUSTOMIZATION_STORAGE_KEY)
              : core.userStorage.set(NAV_CUSTOMIZATION_STORAGE_KEY, c);

          persist
            .then(() => {
              // Report the persisted layout (gated on a resolved solution).
              this.reporter.reportSave({
                analytics: core.analytics,
                customization: c,
                order,
                hiddenIds,
              });
            })
            .catch((error: Error) => {
              core.notifications.toasts.addError(error, {
                title: i18n.translate('navigation.customization.saveErrorTitle', {
                  defaultMessage: 'Unable to save navigation customization',
                }),
                toastMessage: i18n.translate('navigation.customization.saveErrorMessage', {
                  defaultMessage: 'Your navigation customization could not be saved.',
                }),
              });
            });

          closeModal();
        },
        onReset: () => {
          // Only update the live preview, user has not yet clicked Apply.
          chrome.project.setNavigationCustomization(undefined);
          return this.getNavigationItems(chrome).then((nav) => nav.items);
        },
        onClose: () => {
          chrome.project.setNavigationCustomization(savedCustomization);
          closeModal();
        },
        // toMountPoint is a regular function (no JSX) — safe to import in .ts.
        mountModal: (element) => {
          const ref = core.overlays.openModal(
            toMountPoint(core.rendering.addContext(element), core)
          );
          closeModal = () => ref.close();
        },
      });
    };

    run();
  }

  private async getNavigationItems(chrome: InternalChromeStart): Promise<{
    items: Array<{ id: string; title: string; hidden: boolean; icon?: string }>;
    defaultItemIds: string[];
  }> {
    const nav = await firstValueFrom(
      chrome.project
        .getNavigation$()
        .pipe(take(1), timeout({ first: NAV_SNAPSHOT_TIMEOUT_MS, with: () => of(undefined) }))
    );

    if (!nav) {
      return { items: [], defaultItemIds: [] };
    }

    const overflowSet = new Set(nav.overflowItemIds);
    const items = nav.renderableNodes.map((node: ChromeProjectNavigationNode) => ({
      id: node.id,
      title: (node.title ?? node.id) as string,
      hidden: overflowSet.has(node.id),
      icon: getNavigationNodeIcon(node),
    }));

    return { items, defaultItemIds: nav.defaultItemIds };
  }
}
