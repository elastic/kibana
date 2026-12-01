/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Subject } from 'rxjs';
import type { ServiceStatus } from '@kbn/core/server';
import { ServiceStatusLevels } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { createStartupWindow } from './startup_window';

const GRACE_PERIOD_MS = 30_000;

function status(level: ServiceStatus['level']): ServiceStatus {
  return { level, summary: level.toString() };
}

describe('createStartupWindow', () => {
  let overall$: Subject<ServiceStatus>;

  beforeEach(() => {
    jest.useFakeTimers();
    overall$ = new Subject<ServiceStatus>();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  function createWindow() {
    return createStartupWindow({
      overall$,
      gracePeriodMs: GRACE_PERIOD_MS,
      logger: loggingSystemMock.createLogger(),
    });
  }

  test('is open until Kibana becomes available', () => {
    const startupWindow = createWindow();

    overall$.next(status(ServiceStatusLevels.unavailable));
    overall$.next(status(ServiceStatusLevels.degraded));
    jest.advanceTimersByTime(GRACE_PERIOD_MS * 10);

    expect(startupWindow.isOpen()).toBe(true);
  });

  test('closes once the grace period has passed after Kibana becomes available', () => {
    const startupWindow = createWindow();

    overall$.next(status(ServiceStatusLevels.available));
    jest.advanceTimersByTime(GRACE_PERIOD_MS - 1);
    expect(startupWindow.isOpen()).toBe(true);

    jest.advanceTimersByTime(1);
    expect(startupWindow.isOpen()).toBe(false);
  });

  test('stays closed when Kibana stops being available afterwards', () => {
    const startupWindow = createWindow();

    overall$.next(status(ServiceStatusLevels.available));
    jest.advanceTimersByTime(GRACE_PERIOD_MS);
    overall$.next(status(ServiceStatusLevels.unavailable));
    overall$.next(status(ServiceStatusLevels.available));
    jest.advanceTimersByTime(GRACE_PERIOD_MS);

    expect(startupWindow.isOpen()).toBe(false);
  });

  test('keeps the grace period running when Kibana stops being available during it', () => {
    const startupWindow = createWindow();

    overall$.next(status(ServiceStatusLevels.available));
    overall$.next(status(ServiceStatusLevels.degraded));
    jest.advanceTimersByTime(GRACE_PERIOD_MS);

    expect(startupWindow.isOpen()).toBe(false);
  });

  test('stop unsubscribes from the status', () => {
    const startupWindow = createWindow();

    startupWindow.stop();

    expect(overall$.observed).toBe(false);
  });
});
