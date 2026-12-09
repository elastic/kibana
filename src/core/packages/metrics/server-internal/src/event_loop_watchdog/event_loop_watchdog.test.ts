/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import fsPromises from 'node:fs/promises';
import type { ManagedWorker, ManagedWorkerOptions } from '@kbn/core-threads-server-internal';
import { createManagedWorker } from '@kbn/core-threads-server-internal';
import { loggerMock } from '@kbn/logging-mocks';
import { EventLoopWatchdog, type EventLoopWatchdogParams } from './event_loop_watchdog';
import { uninstallExecutionContextReader } from './execution_context_reader';
import type { WatchdogWorkerData } from './types';
import { CONTEXT_READER_KEY, HEARTBEAT_INTERVAL_MS, Slot, WATCHDOG_WORKER_NAME } from './constants';
import { PROFILING_DIR_MAX_LENGTH } from './sanitize';

jest.mock('@kbn/core-threads-server-internal', () => ({ createManagedWorker: jest.fn() }));

const createWorker = jest.mocked(createManagedWorker);

const logging = {
  context: 'metrics.event_loop_watchdog',
  level: 'info',
  format: 'json',
  service: { node: { roles: ['ui'] }, version: '9.3.0', type: 'kibana' },
} as const;
const profiling = {
  startAfterMs: { starting: 30_000, running: 30_000 },
  maxDurationMs: { starting: 10_000, running: 10_000 },
  cooldownMs: { starting: 60_000, running: 60_000 },
  diagnosticDir: '/diag',
};

describe('EventLoopWatchdog', () => {
  let worker: jest.Mocked<ManagedWorker>;
  let resolveStop: () => void;
  let logger: ReturnType<typeof loggerMock.create>;

  const options = () => createWorker.mock.calls[0][0] as ManagedWorkerOptions<WatchdogWorkerData>;
  const slots = (call = 0) =>
    new BigInt64Array(
      (createWorker.mock.calls[call][0] as ManagedWorkerOptions<WatchdogWorkerData>).workerData!
        .shared
    );
  const create = (
    { diagnosticDir }: { diagnosticDir?: string } = profiling,
    overrides: Partial<EventLoopWatchdogParams> = {}
  ) =>
    new EventLoopWatchdog({
      logger,
      thresholdsMs: { starting: 300, running: 200 },
      logging,
      profiling: { ...profiling, diagnosticDir },
      workerEntry: '/entry.js',
      ...overrides,
    });

  beforeEach(() => {
    jest.useFakeTimers();
    // Fake timers also fake process.hrtime, starting at 0; a real monotonic clock never reads 0.
    jest.advanceTimersByTime(1000);
    logger = loggerMock.create();
    worker = {
      start: jest.fn(),
      stop: jest.fn(() => new Promise<void>((resolve) => (resolveStop = resolve))),
      status: jest.fn(),
    };
    createWorker.mockReset();
    createWorker.mockReturnValue(worker);
  });
  afterEach(() => jest.useRealTimers());

  it('creates and starts the worker with the watchdog settings', () => {
    create().start();
    expect(createWorker).toHaveBeenCalledTimes(1);
    expect(options()).toMatchObject({
      name: WATCHDOG_WORKER_NAME,
      entry: '/entry.js',
      unref: true,
      logger,
      resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16 },
      restart: { maxAttempts: Infinity },
      workerData: {
        shared: expect.any(SharedArrayBuffer),
        thresholdsMs: { starting: 300, running: 200 },
        logging,
        profiling,
      },
    });
    expect(worker.start).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith('Event loop watchdog started');
  });

  it('defaults the entry to the worker module', () => {
    new EventLoopWatchdog({
      logger,
      thresholdsMs: { starting: 200, running: 200 },
      logging,
      profiling,
    }).start();
    expect(options().entry).toBe(require.resolve('./worker'));
  });

  it('stamps the heartbeat before the worker starts, then every interval', () => {
    let heartbeatAtCreate = 0n;
    createWorker.mockImplementation((opts) => {
      heartbeatAtCreate = new BigInt64Array(
        (opts as ManagedWorkerOptions<WatchdogWorkerData>).workerData!.shared
      )[Slot.heartbeat];
      return worker;
    });
    create().start();
    expect(heartbeatAtCreate).toBeGreaterThan(0n);

    const first = slots()[Slot.heartbeat];
    jest.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
    expect(slots()[Slot.heartbeat]).toBeGreaterThan(first);
  });

  it('does not keep the process alive with the heartbeat timer', () => {
    jest.useRealTimers();
    const setIntervalSpy = jest.spyOn(global, 'setInterval');
    const watchdog = create();
    watchdog.start();
    const timer = setIntervalSpy.mock.results[0].value as NodeJS.Timeout;
    expect(timer.hasRef()).toBe(false);
    setIntervalSpy.mockRestore();
    watchdog.stop();
    resolveStop();
  });

  it('ignores a second start', () => {
    const watchdog = create();
    watchdog.start();
    watchdog.start();
    expect(createWorker).toHaveBeenCalledTimes(1);
  });

  it('marks running once, in the shared slot', () => {
    const watchdog = create();
    watchdog.start();
    expect(slots()[Slot.runningSince]).toBe(0n);
    watchdog.markRunning();
    const runningSince = slots()[Slot.runningSince];
    expect(runningSince).toBeGreaterThan(0n);
    jest.advanceTimersByTime(1000);
    watchdog.markRunning();
    expect(slots()[Slot.runningSince]).toBe(runningSince);
  });

  it('stamps the heartbeat when it marks running, so the next block is measured from it', () => {
    const watchdog = create();
    watchdog.start();
    jest.advanceTimersByTime(HEARTBEAT_INTERVAL_MS / 2);
    watchdog.markRunning();
    expect(slots()[Slot.heartbeat]).toBe(slots()[Slot.runningSince]);
  });

  it('carries running over to a worker started later', async () => {
    const watchdog = create();
    watchdog.markRunning();
    watchdog.start();
    expect(slots()[Slot.runningSince]).toBeGreaterThan(0n);
  });

  it('starts with CPU profiling disabled', () => {
    create().start();
    expect(slots()[Slot.profiling]).toBe(0n);
  });

  it('updates CPU profiling state without restarting the worker', () => {
    const watchdog = create();
    watchdog.start();
    watchdog.setProfiling(true);
    expect(slots()[Slot.profiling]).toBe(1n);
    watchdog.setProfiling(false);
    expect(slots()[Slot.profiling]).toBe(0n);
    expect(createWorker).toHaveBeenCalledTimes(1);
    expect(worker.stop).not.toHaveBeenCalled();
  });

  it('carries profiling over to a worker started later', async () => {
    const watchdog = create();
    watchdog.setProfiling(true);
    watchdog.start();
    expect(slots()[Slot.profiling]).toBe(1n);
    const stopped = watchdog.stop();
    watchdog.setProfiling(false);
    watchdog.setProfiling(true);
    resolveStop();
    await stopped;
    watchdog.start();
    expect(slots(1)[Slot.profiling]).toBe(1n);
  });

  it('writes the initial startAfter to the shared slots before the worker starts', () => {
    create().start();
    expect(slots()[Slot.startAfterStarting]).toBe(30_000n);
    expect(slots()[Slot.startAfterRunning]).toBe(30_000n);
  });

  it('updates startAfter without restarting the worker', () => {
    const watchdog = create();
    watchdog.start();
    watchdog.setStartAfter({ starting: 5_000, running: 1_000 });
    expect(slots()[Slot.startAfterStarting]).toBe(5_000n);
    expect(slots()[Slot.startAfterRunning]).toBe(1_000n);
    expect(createWorker).toHaveBeenCalledTimes(1);
  });

  it('carries startAfter over to a worker started later', async () => {
    const watchdog = create();
    watchdog.setStartAfter({ starting: 5_000, running: 1_000 });
    watchdog.start();
    const stopped = watchdog.stop();
    watchdog.setStartAfter({ starting: 4_000, running: 2_000 });
    resolveStop();
    await stopped;
    watchdog.start();
    expect(slots(1)[Slot.startAfterStarting]).toBe(4_000n);
    expect(slots(1)[Slot.startAfterRunning]).toBe(2_000n);
  });

  describe('profiling log line', () => {
    const ON = 'Event loop watchdog profiling on for this node. Profile directory: /diag';
    const OFF = 'Event loop watchdog profiling off for this node';
    const profilingLines = () =>
      logger.info.mock.calls
        .map(([message]) => message)
        .filter((message) => String(message).includes('profiling o'));

    it('logs each change while the worker runs', () => {
      const watchdog = create();
      watchdog.start();
      watchdog.setProfiling(true);
      watchdog.setProfiling(true);
      watchdog.setProfiling(false);
      expect(profilingLines()).toEqual([ON, OFF]);
    });

    it('logs the full directory when profiling turns on', () => {
      const long = `/${'d'.repeat(200)}`;
      const watchdog = create({ diagnosticDir: long });
      watchdog.start();
      watchdog.setProfiling(true);
      expect(profilingLines()).toEqual([
        `Event loop watchdog profiling on for this node. Profile directory: ${long}`,
      ]);
    });

    it('omits the directory from the log when no directory is set', () => {
      const watchdog = create({});
      watchdog.start();
      watchdog.setProfiling(true);
      expect(profilingLines()).toEqual(['Event loop watchdog profiling on for this node']);
    });

    it('logs nothing while the worker is stopped, and on once it starts', () => {
      const watchdog = create();
      watchdog.setProfiling(true);
      expect(profilingLines()).toEqual([]);
      watchdog.start();
      expect(profilingLines()).toEqual([ON]);
    });

    it('logs off when the worker stops', async () => {
      const watchdog = create();
      watchdog.start();
      watchdog.setProfiling(true);
      const stopped = watchdog.stop();
      expect(profilingLines()).toEqual([ON, OFF]);
      resolveStop();
      await stopped;
    });
  });

  describe('execution context sampling', () => {
    const task = { type: 'task manager', name: 'run alerting:example', id: 'task-1' };
    const readExecutionContext = () => task;
    const reader = () => Reflect.get(globalThis, Symbol.for(CONTEXT_READER_KEY));

    // A test that leaves its watchdog running leaves the reader too.
    afterEach(() => uninstallExecutionContextReader());

    const ON = 'Event loop watchdog execution context sampling on';
    const OFF = 'Event loop watchdog execution context sampling off';
    const samplingLines = () =>
      logger.info.mock.calls
        .map(([message]) => message)
        .filter((message) => String(message).includes('execution context sampling'));

    it('starts with sampling off and no reader installed', () => {
      create(profiling, { readExecutionContext }).start();
      expect(slots()[Slot.contextSampling]).toBe(0n);
      expect(reader()).toBeUndefined();
      expect(samplingLines()).toEqual([]);
    });

    it('turns sampling on and off without restarting the worker', () => {
      const watchdog = create(profiling, { readExecutionContext });
      watchdog.start();
      watchdog.setContextSampling(true);
      expect(slots()[Slot.contextSampling]).toBe(1n);
      expect(reader()()).toEqual(task);
      watchdog.setContextSampling(true);
      watchdog.setContextSampling(false);
      expect(slots()[Slot.contextSampling]).toBe(0n);
      expect(reader()).toBeUndefined();
      expect(samplingLines()).toEqual([ON, OFF]);
      expect(createWorker).toHaveBeenCalledTimes(1);
      expect(worker.stop).not.toHaveBeenCalled();
    });

    it("leaves sampling off when it can't read the execution context", () => {
      const watchdog = create();
      watchdog.start();
      watchdog.setContextSampling(true);
      expect(slots()[Slot.contextSampling]).toBe(0n);
      expect(reader()).toBeUndefined();
      expect(samplingLines()).toEqual([]);
    });

    it('removes the reader when the worker stops', async () => {
      const watchdog = create(profiling, { readExecutionContext });
      watchdog.start();
      watchdog.setContextSampling(true);
      const stopped = watchdog.stop();
      expect(reader()).toBeUndefined();
      expect(samplingLines()).toEqual([ON, OFF]);
      resolveStop();
      await stopped;
    });

    it('carries sampling over to a worker started later', async () => {
      const watchdog = create(profiling, { readExecutionContext });
      watchdog.setContextSampling(true);
      expect(reader()).toBeUndefined();
      expect(samplingLines()).toEqual([]);
      watchdog.start();
      expect(slots()[Slot.contextSampling]).toBe(1n);
      const stopped = watchdog.stop();
      resolveStop();
      await stopped;
      watchdog.start();
      expect(slots(1)[Slot.contextSampling]).toBe(1n);
      expect(reader()()).toEqual(task);
      expect(samplingLines()).toEqual([ON, OFF, ON]);
    });
  });

  describe('profile directory check', () => {
    const NO_DIR_WARNING =
      "Event loop watchdog profiling is on, but no profile directory is set. Set ops.eventLoopWatchdog.profiling.dir or Node's --diagnostic-dir to write profile files.";
    const fsError = (code: string, message: string) => Object.assign(new Error(message), { code });
    const warnings = () => logger.warn.mock.calls;
    /** Lets the asynchronous directory check finish. */
    const settle = async () => {
      for (let i = 0; i < 5; i++) {
        await Promise.resolve();
      }
    };
    let access: jest.SpyInstance;

    beforeEach(() => {
      access = jest.spyOn(fsPromises, 'access').mockResolvedValue();
    });
    afterEach(() => access.mockRestore());

    it("doesn't check the directory while profiling stays off", async () => {
      const watchdog = create();
      watchdog.start();
      watchdog.setProfiling(false);
      await settle();
      expect(access).not.toHaveBeenCalled();
      expect(warnings()).toEqual([]);
    });

    it("doesn't check the directory while the worker is stopped, and checks once it starts", async () => {
      const watchdog = create({});
      watchdog.setProfiling(true);
      await settle();
      expect(warnings()).toEqual([]);
      watchdog.start();
      await settle();
      expect(warnings()).toEqual([[NO_DIR_WARNING]]);
    });

    it("doesn't warn when profiling turns on with a writable directory", async () => {
      const watchdog = create();
      watchdog.start();
      watchdog.setProfiling(true);
      await settle();
      expect(access).toHaveBeenCalledWith('/diag', fsPromises.constants.W_OK);
      expect(warnings()).toEqual([]);
    });

    it('warns when profiling turns on without a directory, and still turns profiling on', async () => {
      const watchdog = create({});
      watchdog.start();
      watchdog.setProfiling(true);
      await settle();
      expect(access).not.toHaveBeenCalled();
      expect(warnings()).toEqual([[NO_DIR_WARNING]]);
      expect(slots()[Slot.profiling]).toBe(1n);
    });

    it("warns when profiling turns on and the directory doesn't exist", async () => {
      access.mockRejectedValue(
        fsError('ENOENT', "ENOENT: no such file or directory, access '/diag'")
      );
      const watchdog = create();
      watchdog.start();
      watchdog.setProfiling(true);
      await settle();
      expect(warnings()).toEqual([
        [
          "Event loop watchdog profiling is on, but the profile directory /diag can't be written (ENOENT). Profile file writes will fail.",
        ],
      ]);
      expect(slots()[Slot.profiling]).toBe(1n);
    });

    it("warns when profiling turns on and the directory can't be written", async () => {
      access.mockRejectedValue(fsError('EACCES', "EACCES: permission denied, access '/diag'"));
      const watchdog = create();
      watchdog.start();
      watchdog.setProfiling(true);
      await settle();
      expect(warnings()).toEqual([
        [
          "Event loop watchdog profiling is on, but the profile directory /diag can't be written (EACCES). Profile file writes will fail.",
        ],
      ]);
    });

    it('shows the full directory in the warning', async () => {
      const long = `/${'a'.repeat(PROFILING_DIR_MAX_LENGTH - 2)}z`;
      access.mockRejectedValue(fsError('EACCES', `EACCES: permission denied, access '${long}'`));
      const watchdog = create({ diagnosticDir: long });
      watchdog.start();
      watchdog.setProfiling(true);
      await settle();
      expect(warnings()).toEqual([
        [
          `Event loop watchdog profiling is on, but the profile directory ${long} can't be written (EACCES). Profile file writes will fail.`,
        ],
      ]);
    });

    it("doesn't warn if profiling turns off before the check finishes", async () => {
      let rejectAccess: (error: Error) => void = () => {};
      access.mockReturnValue(new Promise((_, reject) => (rejectAccess = reject)));
      const watchdog = create();
      watchdog.start();
      watchdog.setProfiling(true);
      watchdog.setProfiling(false);
      rejectAccess(fsError('EACCES', "EACCES: permission denied, access '/diag'"));
      await settle();
      expect(warnings()).toEqual([]);
    });

    it('warns again each time profiling turns back on', async () => {
      const watchdog = create({});
      watchdog.start();
      watchdog.setProfiling(true);
      await settle();
      expect(warnings()).toEqual([[NO_DIR_WARNING]]);
      watchdog.setProfiling(false);
      watchdog.setProfiling(true);
      await settle();
      expect(warnings()).toEqual([[NO_DIR_WARNING], [NO_DIR_WARNING]]);
    });
  });

  it('stops the heartbeat and the worker', async () => {
    const watchdog = create();
    watchdog.start();
    const stopped = watchdog.stop();
    expect(jest.getTimerCount()).toBe(0);
    expect(worker.stop).toHaveBeenCalledTimes(1);
    resolveStop();
    await stopped;
    expect(logger.info).toHaveBeenLastCalledWith('Event loop watchdog stopped');
  });

  it('refuses to start while stopping, and starts again once stopped', async () => {
    const watchdog = create();
    watchdog.start();
    const stopped = watchdog.stop();
    expect(watchdog.stop()).toBe(stopped);
    expect(() => watchdog.start()).toThrow(
      'Cannot start the event loop watchdog while it is stopping'
    );
    resolveStop();
    await stopped;
    watchdog.start();
    expect(createWorker).toHaveBeenCalledTimes(2);
  });

  it('does not warn when its log lines are on', () => {
    create().start();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('warns when no console appender is configured for its logger', () => {
    new EventLoopWatchdog({
      logger,
      thresholdsMs: { starting: 200, running: 200 },
      logging: { ...logging, format: undefined },
      profiling,
      workerEntry: '/entry.js',
    }).start();
    expect(logger.warn).toHaveBeenCalledWith(
      'Event loop watchdog log lines are off: no console appender is configured for logger [metrics.event_loop_watchdog]'
    );
  });

  it('warns when profiling turns on and its logger level hides the profile log lines without a file', () => {
    const watchdog = new EventLoopWatchdog({
      logger,
      thresholdsMs: { starting: 200, running: 200 },
      logging: { ...logging, level: 'warn' },
      profiling,
      workerEntry: '/entry.js',
    });
    watchdog.start();
    expect(logger.warn).not.toHaveBeenCalled();
    watchdog.setProfiling(true);
    expect(logger.warn).toHaveBeenCalledWith(
      'Event loop watchdog profile log lines without a file are off: logger [metrics.event_loop_watchdog] has level [warn], and they are written at [info]'
    );
  });

  it.each(['error', 'fatal', 'off'] as const)(
    'logs an error when level %s hides its block warnings too',
    (level) => {
      new EventLoopWatchdog({
        logger,
        thresholdsMs: { starting: 200, running: 200 },
        logging: { ...logging, level },
        profiling,
        workerEntry: '/entry.js',
      }).start();
      expect(logger.error).toHaveBeenCalledWith(
        `Event loop watchdog log lines are off: logger [metrics.event_loop_watchdog] has level [${level}], and block warnings are written at [warn]`
      );
      expect(logger.warn).not.toHaveBeenCalled();
    }
  );

  it('resolves stop when it never started', async () => {
    await expect(create().stop()).resolves.toBeUndefined();
  });

  it('stops the heartbeat when the worker runs out of restarts', () => {
    create().start();
    expect(jest.getTimerCount()).toBe(1);
    options().onExhausted!();
    expect(jest.getTimerCount()).toBe(0);
  });
});
