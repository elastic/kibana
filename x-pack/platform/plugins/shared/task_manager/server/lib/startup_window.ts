/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Observable } from 'rxjs';
import { delay, filter, take } from 'rxjs';
import type { Logger, ServiceStatus } from '@kbn/core/server';
import { ServiceStatusLevels } from '@kbn/core/server';

export interface StartupWindow {
  isOpen(): boolean;
  stop(): void;
}

interface CreateStartupWindowOpts {
  overall$: Observable<ServiceStatus>;
  gracePeriodMs: number;
  logger: Logger;
}

/**
 * Returns a window that stays open until Kibana's overall status is first `available`, plus a
 * grace period, and never reopens.
 */
export function createStartupWindow({
  overall$,
  gracePeriodMs,
  logger,
}: CreateStartupWindowOpts): StartupWindow {
  let open = true;
  const subscription = overall$
    .pipe(
      filter(({ level }) => level === ServiceStatusLevels.available),
      take(1),
      delay(gracePeriodMs)
    )
    .subscribe(() => {
      open = false;
      logger.debug(
        `Kibana became available more than ${gracePeriodMs}ms ago, ensureScheduled no longer offsets runAt`
      );
    });

  return {
    isOpen() {
      return open;
    },
    stop() {
      subscription.unsubscribe();
    },
  };
}
