/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import * as Rx from 'rxjs';
import moment from 'moment';
import type { ISavedObjectsRepository, Logger } from '@kbn/core/server';
import type { ApplicationUsageReport } from './schema';
import { getDailyId } from '../../common/application_usage';
import { USAGE_COUNTERS_BACKOFF_DELAY_IN_MS } from '../../common/constants';

/** Maximum number of `application_usage_daily` documents written in parallel. */
export const MAX_CONCURRENT_APPLICATION_USAGE_WRITES = 10;

interface DailyApplicationUsage {
  dayId: string;
  appId: string;
  viewId: string;
  numberOfClicks: number;
  minutesOnScreen: number;
}

export interface ApplicationUsageBufferDeps {
  logger: Logger;
  retryCount: number;
  bufferDurationMs: number;
}

/** Public API of the {@link ApplicationUsageBuffer} used by the UI Counters report route. */
export interface IApplicationUsageBuffer {
  add: (appUsages: ApplicationUsageReport[], timestamp: Date) => void;
}

/**
 * Buffers the application usage reported by all browsers, merges the entries that
 * target the same `application_usage_daily` document, and writes them periodically.
 */
export class ApplicationUsageBuffer implements IApplicationUsageBuffer {
  private readonly usage$ = new Rx.Subject<DailyApplicationUsage>();
  private readonly logger: Logger;
  private readonly retryCount: number;
  private readonly bufferDurationMs: number;

  constructor({ logger, retryCount, bufferDurationMs }: ApplicationUsageBufferDeps) {
    this.logger = logger;
    this.retryCount = retryCount;
    this.bufferDurationMs = bufferDurationMs;
  }

  public start = (repository: ISavedObjectsRepository): void => {
    this.usage$
      .pipe(
        Rx.bufferTime(this.bufferDurationMs),
        Rx.filter((usages) => usages.length > 0),
        Rx.map(aggregateDailyUsages),
        Rx.concatMap((usages) =>
          Rx.from(usages).pipe(
            Rx.mergeMap(
              (usage) => this.storeDailyUsage$(repository, usage),
              MAX_CONCURRENT_APPLICATION_USAGE_WRITES
            )
          )
        )
      )
      .subscribe();
  };

  public add = (appUsages: ApplicationUsageReport[], timestamp: Date): void => {
    const dayId = getDayId(timestamp);
    appUsages.forEach(({ appId, viewId, numberOfClicks, minutesOnScreen }) =>
      this.usage$.next({ dayId, appId, viewId, numberOfClicks, minutesOnScreen })
    );
  };

  /** Flushes the pending entries and stops accepting new ones. */
  public stop = (): void => {
    this.usage$.complete();
  };

  private storeDailyUsage$(repository: ISavedObjectsRepository, usage: DailyApplicationUsage) {
    return Rx.defer(() => incrementDailyUsage(repository, usage)).pipe(
      Rx.retry({
        count: this.retryCount,
        delay: (error, retryIndex) => {
          this.logger.debug(`Error: ${error.message}, retrying attempt ${retryIndex}`);
          return Rx.timer(Math.pow(2, retryIndex) * USAGE_COUNTERS_BACKOFF_DELAY_IN_MS);
        },
      }),
      Rx.catchError((error) => {
        this.logger.warn(error);
        return Rx.EMPTY;
      })
    );
  }
}

const aggregateDailyUsages = (usages: DailyApplicationUsage[]): DailyApplicationUsage[] => [
  ...usages
    .reduce((map, usage) => {
      const key = getDailyId(usage);
      const aggregated = map.get(key);
      if (!aggregated) {
        map.set(key, { ...usage });
        return map;
      }

      aggregated.minutesOnScreen += usage.minutesOnScreen;
      aggregated.numberOfClicks += usage.numberOfClicks;
      return map;
    }, new Map<string, DailyApplicationUsage>())
    .values(),
];

const incrementDailyUsage = (
  repository: ISavedObjectsRepository,
  { dayId, appId, viewId, numberOfClicks, minutesOnScreen }: DailyApplicationUsage
) => {
  const dailyId = getDailyId({ appId, viewId, dayId });

  return repository.incrementCounter(
    'application_usage_daily',
    dailyId,
    [
      { fieldName: 'numberOfClicks', incrementBy: numberOfClicks },
      { fieldName: 'minutesOnScreen', incrementBy: minutesOnScreen },
    ],
    {
      upsertAttributes: {
        appId,
        viewId,
        timestamp: getTimestamp(dayId),
      },
      refresh: false,
    }
  );
};

const getDayId = (timestamp: Date) => moment(timestamp).format('YYYY-MM-DD');

const getTimestamp = (dayId: string) => {
  // Concatenating the day in YYYY-MM-DD form to T00:00:00Z to reduce the TZ effects
  return moment(`${moment(dayId).format('YYYY-MM-DD')}T00:00:00Z`).toISOString();
};
