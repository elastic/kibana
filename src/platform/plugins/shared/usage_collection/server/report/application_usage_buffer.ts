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

/** Maximum number of distinct `application_usage_daily` documents waiting to be written. */
export const MAX_PENDING_APPLICATION_USAGE_DOCUMENTS = 10_000;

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
 * Entries reported while a flush is still running are merged into the next one.
 */
export class ApplicationUsageBuffer implements IApplicationUsageBuffer {
  private readonly logger: Logger;
  private readonly retryCount: number;
  private readonly bufferDurationMs: number;
  private pending = new Map<string, DailyApplicationUsage>();
  private repository?: ISavedObjectsRepository;
  private flushTimer?: NodeJS.Timeout;
  private ongoingFlush?: Promise<void>;
  private isStopped = false;

  constructor({ logger, retryCount, bufferDurationMs }: ApplicationUsageBufferDeps) {
    this.logger = logger;
    this.retryCount = retryCount;
    this.bufferDurationMs = bufferDurationMs;
  }

  public start = (repository: ISavedObjectsRepository): void => {
    this.repository = repository;
    this.flushTimer = setInterval(this.flush, this.bufferDurationMs);
  };

  public add = (appUsages: ApplicationUsageReport[], timestamp: Date): void => {
    if (this.isStopped) {
      return;
    }
    const dayId = getDayId(timestamp);
    appUsages.forEach(({ appId, viewId, numberOfClicks, minutesOnScreen }) => {
      const key = getDailyId({ appId, viewId, dayId });
      const existing = this.pending.get(key);
      if (existing) {
        existing.numberOfClicks += numberOfClicks;
        existing.minutesOnScreen += minutesOnScreen;
        return;
      }
      if (this.pending.size >= MAX_PENDING_APPLICATION_USAGE_DOCUMENTS) {
        this.logger.debug(`Dropping the application usage of [${key}]: too many pending writes`);
        return;
      }
      this.pending.set(key, { dayId, appId, viewId, numberOfClicks, minutesOnScreen });
    });
  };

  /** Stops accepting new entries and resolves once the pending ones are written. */
  public stop = async (): Promise<void> => {
    this.isStopped = true;
    clearInterval(this.flushTimer);
    await this.ongoingFlush;
    await this.flush();
  };

  private flush = (): Promise<void> => {
    const { repository } = this;
    if (this.ongoingFlush || !repository || this.pending.size === 0) {
      return this.ongoingFlush ?? Promise.resolve();
    }

    const usages = [...this.pending.values()];
    this.pending = new Map();
    this.ongoingFlush = Rx.lastValueFrom(
      Rx.from(usages).pipe(
        Rx.mergeMap(
          (usage) => this.storeDailyUsage$(repository, usage),
          MAX_CONCURRENT_APPLICATION_USAGE_WRITES
        ),
        Rx.ignoreElements()
      ),
      { defaultValue: undefined }
    ).finally(() => {
      this.ongoingFlush = undefined;
    });
    return this.ongoingFlush;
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
