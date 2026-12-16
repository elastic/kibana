/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Observable } from 'rxjs';
import { BehaviorSubject, distinctUntilChanged } from 'rxjs';

/**
 * Pauses fetching until children have published their filters, both on load and whenever the grid re-opens
 */
export function initializePauseFetchManager(initialPublishPending$: Observable<boolean>) {
  const isFetchPaused$ = new BehaviorSubject<boolean>(true);

  // fetch starts paused, waiting on children; it is tracked so we only resume a pause we caused
  let isAwaitingPublish = true;
  const setAwaitingPublish = (paused: boolean) => {
    isAwaitingPublish = paused;
    isFetchPaused$.next(paused);
  };

  // a manual change takes ownership of the pause, so a publish completing never overrides it
  const setFetchPaused = (paused: boolean) => {
    isAwaitingPublish = false;
    isFetchPaused$.next(paused);
  };

  const initialPublishSubscription = initialPublishPending$
    .pipe(distinctUntilChanged())
    .subscribe((publishPending) => {
      const canPause = !isFetchPaused$.getValue();
      if (publishPending && canPause) setAwaitingPublish(true);
      if (!publishPending && isAwaitingPublish) setAwaitingPublish(false);
    });

  return {
    api: {
      isFetchPaused$,
      setFetchPaused,
    },
    cleanup: () => {
      initialPublishSubscription.unsubscribe();
    },
  };
}
