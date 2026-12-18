/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import moment from 'moment';
import { loggingSystemMock, savedObjectsRepositoryMock } from '@kbn/core/server/mocks';
import type { SavedObject } from '@kbn/core/server';
import { getDailyId } from '../../common/application_usage';
import {
  ApplicationUsageBuffer,
  MAX_CONCURRENT_APPLICATION_USAGE_WRITES,
  MAX_PENDING_APPLICATION_USAGE_DOCUMENTS,
} from './application_usage_buffer';
import type { ApplicationUsageReport } from './schema';

const BUFFER_DURATION_MS = 5000;
const RETRY_COUNT = 3;

const createReport = (parts: Partial<ApplicationUsageReport>): ApplicationUsageReport => ({
  appId: 'appId',
  viewId: 'viewId',
  numberOfClicks: 0,
  minutesOnScreen: 0,
  ...parts,
});

describe('ApplicationUsageBuffer', () => {
  let repository: ReturnType<typeof savedObjectsRepositoryMock.create>;
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;
  let buffer: ApplicationUsageBuffer;
  let timestamp: Date;

  beforeEach(() => {
    jest.useFakeTimers();
    repository = savedObjectsRepositoryMock.create();
    repository.incrementCounter.mockResolvedValue({} as SavedObject);
    logger = loggingSystemMock.createLogger();
    buffer = new ApplicationUsageBuffer({
      logger,
      retryCount: RETRY_COUNT,
      bufferDurationMs: BUFFER_DURATION_MS,
    });
    buffer.start(repository);
    timestamp = new Date();
  });

  afterEach(() => {
    // Some tests leave writes pending on purpose, so waiting for them would never resolve
    void buffer.stop();
    jest.useRealTimers();
  });

  it('does not write anything when nothing is reported', async () => {
    buffer.add([], timestamp);
    await jest.advanceTimersByTimeAsync(BUFFER_DURATION_MS);
    expect(repository.incrementCounter).not.toHaveBeenCalled();
  });

  it('writes the reported usage once the buffer window elapses', async () => {
    const report = createReport({
      appId: 'app1',
      viewId: 'view1',
      numberOfClicks: 2,
      minutesOnScreen: 5,
    });

    buffer.add([report], timestamp);
    expect(repository.incrementCounter).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(BUFFER_DURATION_MS);
    expect(repository.incrementCounter).toHaveBeenCalledTimes(1);
    expect(repository.incrementCounter).toHaveBeenCalledWith(
      ...expectedIncrementParams(report, timestamp)
    );
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('merges the usage reported by multiple requests that target the same document', async () => {
    const report1 = createReport({
      appId: 'app1',
      viewId: 'view1',
      numberOfClicks: 2,
      minutesOnScreen: 5,
    });
    const report2 = createReport({
      appId: 'app1',
      viewId: 'view2',
      numberOfClicks: 1,
      minutesOnScreen: 7,
    });
    const report3 = createReport({
      appId: 'app1',
      viewId: 'view1',
      numberOfClicks: 3,
      minutesOnScreen: 9,
    });

    buffer.add([report1, report2], timestamp);
    buffer.add([report3], timestamp);
    await jest.advanceTimersByTimeAsync(BUFFER_DURATION_MS);

    expect(repository.incrementCounter).toHaveBeenCalledTimes(2);
    expect(repository.incrementCounter).toHaveBeenCalledWith(
      ...expectedIncrementParams(
        {
          appId: 'app1',
          viewId: 'view1',
          numberOfClicks: report1.numberOfClicks + report3.numberOfClicks,
          minutesOnScreen: report1.minutesOnScreen + report3.minutesOnScreen,
        },
        timestamp
      )
    );
    expect(repository.incrementCounter).toHaveBeenCalledWith(
      ...expectedIncrementParams(report2, timestamp)
    );
  });

  it('does not merge the usage reported on different days', async () => {
    const report = createReport({ appId: 'app1', numberOfClicks: 1 });
    const nextDay = moment(timestamp).add(1, 'day').toDate();

    buffer.add([report], timestamp);
    buffer.add([report], nextDay);
    await jest.advanceTimersByTimeAsync(BUFFER_DURATION_MS);

    expect(repository.incrementCounter).toHaveBeenCalledTimes(2);
    expect(repository.incrementCounter).toHaveBeenCalledWith(
      ...expectedIncrementParams(report, timestamp)
    );
    expect(repository.incrementCounter).toHaveBeenCalledWith(
      ...expectedIncrementParams(report, nextDay)
    );
  });

  it(`writes at most ${MAX_CONCURRENT_APPLICATION_USAGE_WRITES} documents in parallel`, async () => {
    const pendingWrites: Array<() => void> = [];
    repository.incrementCounter.mockImplementation(
      () =>
        new Promise<SavedObject>((resolve) => {
          pendingWrites.push(() => resolve({} as SavedObject));
        })
    );
    const reports = Array.from({ length: MAX_CONCURRENT_APPLICATION_USAGE_WRITES + 5 }, (_, i) =>
      createReport({ appId: `app${i}`, numberOfClicks: 1 })
    );

    buffer.add(reports, timestamp);
    await jest.advanceTimersByTimeAsync(BUFFER_DURATION_MS);
    expect(repository.incrementCounter).toHaveBeenCalledTimes(
      MAX_CONCURRENT_APPLICATION_USAGE_WRITES
    );

    pendingWrites.splice(0, 5).forEach((resolve) => resolve());
    await jest.advanceTimersByTimeAsync(0);
    expect(repository.incrementCounter).toHaveBeenCalledTimes(reports.length);
  });

  it('retries failed writes', async () => {
    repository.incrementCounter
      .mockRejectedValueOnce(new Error('Oh no!'))
      .mockResolvedValueOnce({} as SavedObject);

    buffer.add([createReport({ appId: 'app1', numberOfClicks: 1 })], timestamp);
    await jest.advanceTimersByTimeAsync(BUFFER_DURATION_MS);
    expect(repository.incrementCounter).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(1000);
    expect(repository.incrementCounter).toHaveBeenCalledTimes(2);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('logs a warning and keeps processing when all the retries fail', async () => {
    const error = new Error('Oh no!');
    repository.incrementCounter.mockRejectedValue(error);

    buffer.add([createReport({ appId: 'app1', numberOfClicks: 1 })], timestamp);
    await jest.advanceTimersByTimeAsync(BUFFER_DURATION_MS + 10_000);
    expect(repository.incrementCounter).toHaveBeenCalledTimes(RETRY_COUNT + 1);
    expect(logger.warn).toHaveBeenCalledWith(error);

    repository.incrementCounter.mockReset();
    repository.incrementCounter.mockResolvedValue({} as SavedObject);
    buffer.add([createReport({ appId: 'app2', numberOfClicks: 1 })], timestamp);
    await jest.advanceTimersByTimeAsync(BUFFER_DURATION_MS);
    expect(repository.incrementCounter).toHaveBeenCalledTimes(1);
  });

  it('merges the usage reported while a flush is running into the next flush', async () => {
    const pendingWrites: Array<() => void> = [];
    repository.incrementCounter.mockImplementation(
      () =>
        new Promise<SavedObject>((resolve) => {
          pendingWrites.push(() => resolve({} as SavedObject));
        })
    );
    const report = createReport({ appId: 'app1', numberOfClicks: 1 });

    buffer.add([report], timestamp);
    await jest.advanceTimersByTimeAsync(BUFFER_DURATION_MS);
    expect(repository.incrementCounter).toHaveBeenCalledTimes(1);

    // The first write is still running during the next windows
    buffer.add([report], timestamp);
    await jest.advanceTimersByTimeAsync(BUFFER_DURATION_MS);
    buffer.add([report], timestamp);
    await jest.advanceTimersByTimeAsync(BUFFER_DURATION_MS);
    expect(repository.incrementCounter).toHaveBeenCalledTimes(1);

    pendingWrites.forEach((resolve) => resolve());
    await jest.advanceTimersByTimeAsync(BUFFER_DURATION_MS);
    expect(repository.incrementCounter).toHaveBeenCalledTimes(2);
    expect(repository.incrementCounter).toHaveBeenLastCalledWith(
      ...expectedIncrementParams({ ...report, numberOfClicks: 2 }, timestamp)
    );
  });

  it(`keeps at most ${MAX_PENDING_APPLICATION_USAGE_DOCUMENTS} documents pending`, async () => {
    const reports = Array.from({ length: MAX_PENDING_APPLICATION_USAGE_DOCUMENTS + 1 }, (_, i) =>
      createReport({ appId: `app${i}`, numberOfClicks: 1 })
    );

    buffer.add(reports, timestamp);
    // Documents already pending keep being merged
    buffer.add([reports[0]], timestamp);
    await jest.advanceTimersByTimeAsync(BUFFER_DURATION_MS + 1000);

    expect(repository.incrementCounter).toHaveBeenCalledTimes(
      MAX_PENDING_APPLICATION_USAGE_DOCUMENTS
    );
    expect(repository.incrementCounter).toHaveBeenCalledWith(
      ...expectedIncrementParams({ ...reports[0], numberOfClicks: 2 }, timestamp)
    );
    expect(repository.incrementCounter).not.toHaveBeenCalledWith(
      ...expectedIncrementParams(reports[MAX_PENDING_APPLICATION_USAGE_DOCUMENTS], timestamp)
    );
  });

  it('flushes the pending usage on stop and ignores later reports', async () => {
    const report = createReport({ appId: 'app1', numberOfClicks: 1 });

    buffer.add([report], timestamp);
    await buffer.stop();
    expect(repository.incrementCounter).toHaveBeenCalledTimes(1);

    buffer.add([report], timestamp);
    await jest.advanceTimersByTimeAsync(BUFFER_DURATION_MS);
    expect(repository.incrementCounter).toHaveBeenCalledTimes(1);
  });

  it('does not retry the failed writes of the final flush', async () => {
    const error = new Error('Oh no!');
    repository.incrementCounter.mockRejectedValue(error);

    buffer.add([createReport({ appId: 'app1', numberOfClicks: 1 })], timestamp);
    await buffer.stop();

    expect(repository.incrementCounter).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(error);
  });

  it('stops retrying the writes waiting for their backoff on stop', async () => {
    const error = new Error('Oh no!');
    repository.incrementCounter.mockRejectedValue(error);

    buffer.add([createReport({ appId: 'app1', numberOfClicks: 1 })], timestamp);
    await jest.advanceTimersByTimeAsync(BUFFER_DURATION_MS);
    expect(repository.incrementCounter).toHaveBeenCalledTimes(1);

    await buffer.stop();

    expect(repository.incrementCounter).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(error);
  });

  it('resolves stop once the running and the pending writes finish', async () => {
    const pendingWrites: Array<() => void> = [];
    repository.incrementCounter.mockImplementation(
      () =>
        new Promise<SavedObject>((resolve) => {
          pendingWrites.push(() => resolve({} as SavedObject));
        })
    );

    buffer.add([createReport({ appId: 'app1', numberOfClicks: 1 })], timestamp);
    await jest.advanceTimersByTimeAsync(BUFFER_DURATION_MS);
    buffer.add([createReport({ appId: 'app2', numberOfClicks: 1 })], timestamp);

    let stopped = false;
    const stopPromise = buffer.stop().then(() => {
      stopped = true;
    });
    await jest.advanceTimersByTimeAsync(0);
    expect(stopped).toBe(false);

    // The running write finishes, so the pending one starts
    pendingWrites[0]();
    await jest.advanceTimersByTimeAsync(0);
    expect(repository.incrementCounter).toHaveBeenCalledTimes(2);
    expect(stopped).toBe(false);

    pendingWrites[1]();
    await stopPromise;
    expect(stopped).toBe(true);
  });
});

const expectedIncrementParams = (
  { appId, viewId, minutesOnScreen, numberOfClicks }: ApplicationUsageReport,
  timestamp: Date
) => {
  const dayId = moment(timestamp).format('YYYY-MM-DD');
  return [
    'application_usage_daily',
    getDailyId({ appId, viewId, dayId }),
    [
      { fieldName: 'numberOfClicks', incrementBy: numberOfClicks },
      { fieldName: 'minutesOnScreen', incrementBy: minutesOnScreen },
    ],
    {
      upsertAttributes: {
        appId,
        viewId,
        timestamp: moment(`${moment(dayId).format('YYYY-MM-DD')}T00:00:00Z`).toISOString(),
      },
      refresh: false,
    },
  ];
};
