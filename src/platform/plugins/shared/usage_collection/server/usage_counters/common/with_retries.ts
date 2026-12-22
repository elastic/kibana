/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import * as Rx from 'rxjs';
import type { Logger } from '@kbn/core/server';
import { USAGE_COUNTERS_BACKOFF_DELAY_IN_MS } from '../../../common/constants';

export interface WithRetriesOptions {
  retryCount: number;
  logger: Logger;
  /**
   * Stops retrying when it emits, failing with the last error right away.
   * It must replay to late subscribers (e.g. a `ReplaySubject`) to also stop the retries scheduled afterwards.
   */
  stop$?: Rx.Observable<void>;
}

/** Calls `fn`, retrying it with exponential backoff (1s, 2s, 4s...) while it fails. */
export const withRetries = <T>(
  fn: () => Promise<T>,
  { retryCount, logger, stop$ = Rx.NEVER }: WithRetriesOptions
): Rx.Observable<T> =>
  Rx.defer(fn).pipe(
    Rx.retry({
      count: retryCount,
      delay: (error, retryIndex) => {
        logger.debug(`Error: ${error.message}, retrying attempt ${retryIndex}`);
        return Rx.race(
          Rx.timer(Math.pow(2, retryIndex) * USAGE_COUNTERS_BACKOFF_DELAY_IN_MS),
          stop$.pipe(
            Rx.take(1),
            Rx.mergeMap(() => Rx.throwError(() => error))
          )
        );
      },
    })
  );
