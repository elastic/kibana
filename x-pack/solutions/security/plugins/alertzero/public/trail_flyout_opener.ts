/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart } from '@kbn/core/public';
import type { Logger } from '@kbn/logging';
import { i18n } from '@kbn/i18n';
import { Subscription, skip } from 'rxjs';
import type { AlertZeroStartDependencies } from './types';

/** What the lazily loaded flyout host provides; see `pages/trails/open_trail_flyout.tsx`. */
interface TrailFlyoutHostModule {
  mountTrailFlyout: (options: {
    core: CoreStart;
    startDeps: AlertZeroStartDependencies;
    alertId: string;
    onClose: () => void;
  }) => { unmount: () => void };
}

interface TrailFlyoutOpenerDeps {
  /** The start services, or `undefined` while the plugin has not started (or is disabled). */
  getServices: () => { core: CoreStart; startDeps: AlertZeroStartDependencies } | undefined;
  /** Loads the flyout UI code; a dynamic `import()` so it stays out of the main plugin bundle. */
  loadHost: () => Promise<TrailFlyoutHostModule>;
  logger: Logger;
}

const LOAD_FAILED_TITLE = i18n.translate('xpack.alertzero.trails.openFlyout.loadFailedTitle', {
  defaultMessage: 'Could not open the trail',
});

/**
 * Builds `openTrailFlyout`: opens the trail flyout of an alert, one at a time, and returns a handle
 * at once. The flyout code loads on the first call; closing the handle before it has loaded cancels
 * the open. A host that cannot be loaded shows a toast and leaves nothing open. The flyout also closes
 * when the app location changes (a link, a deep link) and when the browser history moves (Back, Forward),
 * so it never stays over a page it was not opened on.
 */
export const createTrailFlyoutOpener = ({
  getServices,
  loadHost,
  logger,
}: TrailFlyoutOpenerDeps) => {
  let current: { close: () => void } | undefined;

  return ({ alertId }: { alertId: string }): { close: () => void } => {
    const services = getServices();
    if (!services) {
      return { close: () => {} };
    }
    const { core, startDeps } = services;

    current?.close();

    let isClosed = false;
    let unmount: (() => void) | undefined;
    const subscriptions = new Subscription();
    const handle = {
      close: () => {
        if (isClosed) return;
        isClosed = true;
        subscriptions.unsubscribe();
        unmount?.();
        if (current === handle) current = undefined;
      },
    };
    current = handle;

    // `currentLocation$` replays the current location on subscribe: that first emission is where the
    // flyout opens, only the ones after it are navigations (in-app links, browser Back, deep links).
    // A subscription added after the handle was closed (by a synchronous emission) is unsubscribed at once.
    subscriptions.add(
      core.application.currentLocation$.pipe(skip(1)).subscribe(() => handle.close())
    );
    // `currentLocation$` reports the path and the hash only, so a Back that changes just the query
    // string (the Alerts page keeps its table and flyout state there) would leave the flyout open
    // over a changed page. Core has no API for that, so the browser's own `popstate` (fired on
    // Back and Forward only, never by the app's own `pushState`) closes it too.
    const closeOnHistoryMove = () => handle.close();
    window.addEventListener('popstate', closeOnHistoryMove);
    subscriptions.add(() => window.removeEventListener('popstate', closeOnHistoryMove));

    loadHost()
      .then(({ mountTrailFlyout }) => {
        if (isClosed) return;
        ({ unmount } = mountTrailFlyout({ core, startDeps, alertId, onClose: handle.close }));
      })
      .catch((error) => {
        if (isClosed) return;
        logger.error('Failed to open the AlertZero trail flyout', error);
        core.notifications.toasts.addDanger({ title: LOAD_FAILED_TITLE });
        handle.close();
      });

    return handle;
  };
};
