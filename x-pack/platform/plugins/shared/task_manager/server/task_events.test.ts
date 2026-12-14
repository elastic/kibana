/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHistogram, monitorEventLoopDelay, type IntervalHistogram } from 'perf_hooks';
import { startTaskTimer, startEventLoopMonitoring } from './task_events';

jest.mock('perf_hooks', () => {
  const actualPerfHooks = jest.requireActual('perf_hooks');
  return {
    ...actualPerfHooks,
    monitorEventLoopDelay: jest.fn(actualPerfHooks.monitorEventLoopDelay),
  };
});

const DelayIterations = 4;
const DelayMillis = 250;
const DelayTotal = DelayIterations * DelayMillis;

async function basicNonBlockingDelay(millis: number) {
  await new Promise((resolve) => setTimeout(resolve, millis));
}

async function nonBlockingDelay(millis: number) {
  // can't just use basicNonBlockingDelay because:
  // https://github.com/nodejs/node/issues/26578
  const end = Date.now() + millis;

  while (Date.now() <= end) {
    await basicNonBlockingDelay(millis);
  }
}

async function blockingDelay(millis: number) {
  // get task in async queue
  await nonBlockingDelay(0);

  const end = Date.now() + millis;

  // eslint-disable-next-line no-empty
  while (Date.now() <= end) {}
}

async function nonBlockingTask() {
  for (let i = 0; i < DelayIterations; i++) {
    await nonBlockingDelay(DelayMillis);
  }
}

async function blockingTask() {
  for (let i = 0; i < DelayIterations; i++) {
    await blockingDelay(DelayMillis);
  }
}

const createRecordedHistogram = (samplesMs: number[]): IntervalHistogram => {
  const histogram = createHistogram();
  samplesMs.forEach((sampleMs) => histogram.record(sampleMs * 1_000_000));
  return Object.assign(histogram, {
    enable: () => true,
    disable: () => true,
    [Symbol.dispose]: () => {},
  });
};

const monitorRecordedSamples = (samplesMs: number[]) => {
  jest.mocked(monitorEventLoopDelay).mockReturnValueOnce(createRecordedHistogram(samplesMs));
  return startEventLoopMonitoring({ monitor: true, warn_threshold: 5000 })();
};

const repeat = (sampleMs: number, times: number): number[] => new Array(times).fill(sampleMs);

describe('task_events', () => {
  test('startTaskTimer', async () => {
    const stopTaskTimer = startTaskTimer();
    await nonBlockingTask();
    const result = stopTaskTimer();
    expect(result.stop - result.start).not.toBeLessThan(DelayTotal);
    expect(result.eventLoopBlockMs).toBe(undefined);
  });

  describe('startEventLoopMonitoring', () => {
    test('non-blocking', async () => {
      const stopMonitoring = startEventLoopMonitoring({
        monitor: true,
        warn_threshold: 5000,
      });
      await nonBlockingTask();
      const { eventLoopBlockMs, eventLoopBlockedTotalMs } = stopMonitoring();
      expect(eventLoopBlockMs).toBeLessThan(DelayMillis);
      expect(eventLoopBlockedTotalMs).toBeLessThan(DelayMillis);
    });

    test('blocking', async () => {
      const stopMonitoring = startEventLoopMonitoring({
        monitor: true,
        warn_threshold: 5000,
      });
      await blockingTask();
      const { eventLoopBlockMs, eventLoopBlockedTotalMs } = stopMonitoring();
      expect(eventLoopBlockMs).not.toBeLessThan(DelayMillis);
      expect(eventLoopBlockedTotalMs).not.toBeLessThan(DelayMillis - 10);
    });

    test('blocking repeatedly', async () => {
      const stopMonitoring = startEventLoopMonitoring({
        monitor: true,
        warn_threshold: 5000,
      });
      // the histogram never records its first sampling interval
      await basicNonBlockingDelay(50);
      for (let i = 0; i < DelayIterations; i++) {
        await blockingDelay(DelayMillis);
        await basicNonBlockingDelay(50);
      }
      const { eventLoopBlockMs, eventLoopBlockedTotalMs } = stopMonitoring();
      expect(eventLoopBlockMs).not.toBeLessThan(DelayMillis);
      expect(eventLoopBlockMs).toBeLessThan(2 * DelayMillis);
      expect(eventLoopBlockedTotalMs).not.toBeLessThan(DelayIterations * (DelayMillis - 10));
    });

    test('not monitoring', async () => {
      const stopMonitoring = startEventLoopMonitoring({
        monitor: false,
        warn_threshold: 5000,
      });
      await blockingTask();
      expect(stopMonitoring()).toEqual({});
    });

    test('reports the total blocked time of repeated blocks next to the longest one', () => {
      const { eventLoopBlockMs, eventLoopBlockedTotalMs } = monitorRecordedSamples([
        ...repeat(10, 1000),
        ...repeat(1000, 10),
      ]);
      expect(eventLoopBlockMs).toBeGreaterThanOrEqual(1000);
      expect(eventLoopBlockMs).toBeLessThanOrEqual(1001);
      expect(eventLoopBlockedTotalMs).toBeGreaterThanOrEqual(10 * (1000 - 10));
      expect(eventLoopBlockedTotalMs).toBeLessThan(10 * (1000 - 10) + 20);
    });

    test('sums blocks of different lengths', () => {
      const blocksMs = [150, 400, 2000, 2000, 9000];
      const { eventLoopBlockedTotalMs } = monitorRecordedSamples([...repeat(10, 500), ...blocksMs]);
      const expectedTotalMs = blocksMs.reduce((total, blockMs) => total + blockMs - 10, 0);
      expect(eventLoopBlockedTotalMs).toBeGreaterThanOrEqual(expectedTotalMs);
      expect(eventLoopBlockedTotalMs).toBeLessThan(expectedTotalMs + 20);
    });

    test('looks up one percentile per distinct block', () => {
      const blocksMs = Array.from({ length: 500 }, (_, index) => 101 + index * 10);
      const histogram = createRecordedHistogram([...repeat(10, 100_000), ...blocksMs]);
      const percentileSpy = jest.spyOn(histogram, 'percentile');
      jest.mocked(monitorEventLoopDelay).mockReturnValueOnce(histogram);
      const { eventLoopBlockedTotalMs } = startEventLoopMonitoring({
        monitor: true,
        warn_threshold: 5000,
      })();
      const expectedTotalMs = blocksMs.reduce((total, blockMs) => total + blockMs - 10, 0);
      expect(eventLoopBlockedTotalMs).toBeGreaterThanOrEqual(expectedTotalMs);
      expect(eventLoopBlockedTotalMs).toBeLessThan(expectedTotalMs * 1.001);
      expect(percentileSpy).toHaveBeenCalledTimes(blocksMs.length + 1);
    });

    test('does not count delays at or below the block threshold', () => {
      const { eventLoopBlockMs, eventLoopBlockedTotalMs } = monitorRecordedSamples([
        ...repeat(10, 1000),
        ...repeat(90, 20),
      ]);
      expect(eventLoopBlockMs).toBe(90);
      expect(eventLoopBlockedTotalMs).toBe(0);
    });

    test('reports zero when no sample was recorded', () => {
      expect(monitorRecordedSamples([])).toEqual({
        eventLoopBlockMs: 0,
        eventLoopBlockedTotalMs: 0,
      });
    });
  });
});
