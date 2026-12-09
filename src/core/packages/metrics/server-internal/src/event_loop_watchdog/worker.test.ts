/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type * as WorkerThreads from 'node:worker_threads';
import { loggerMock } from '@kbn/logging-mocks';
import { createWorkerLogger, type WorkerLogger } from '@kbn/core-threads-server-internal';
import {
  MAX_FRAMES_MESSAGE_BYTES,
  MAX_MESSAGE_CONTEXT_LENGTH,
  runWatchdogWorker,
  type WatchdogWorkerDeps,
} from './worker';
import type {
  BlockContextSampling,
  BlockLogMeta,
  ProfileLogMeta,
  WatchdogWorkerData,
} from './types';
import type { CpuProfile, InspectorSession } from './profile_capture';
import { prepareProfile } from './profile_file';
import {
  CONTEXT_SAMPLE_AFTER_MS,
  CONTEXT_SAMPLE_INTERVAL_MS,
  FILES_PER_HOUR,
  HOUR_MS,
  MAX_CONTEXT_FIELD_LENGTH,
  MAX_REPORTED_CONTEXTS,
  REPORT_AFTER_MS,
  SLOT_COUNT,
  START_AFTER_SLOTS,
  Slot,
  WATCHDOG_WORKER_NAME,
} from './constants';
import { MAX_LOCATION_LENGTH, MAX_NAME_LENGTH } from './sanitize';
import { PROFILING_DIR_MAX_LENGTH } from '../ops_config';

jest.mock('node:worker_threads', () => ({ isMainThread: true, threadId: 99 }));
const workerThreads = jest.requireMock<typeof WorkerThreads>('node:worker_threads');

const ROOT = '/kibana';

describe('runWatchdogWorker', () => {
  let nowUs: number;
  let shared: BigInt64Array;
  let logger: jest.Mocked<WorkerLogger>;
  let stop: () => void;
  let sessions: Array<jest.Mocked<InspectorSession>>;
  let failConnect: boolean;
  let failStart: boolean;
  let failStop: boolean;
  let profile: CpuProfile;
  /** When set, `Profiler.start` and `Profiler.stop` reply only once these resolve. */
  let startReply: Promise<void> | undefined;
  let stopReply: Promise<void> | undefined;
  /** What the main thread's execution context reader returns to a sample. */
  let runningContext: unknown;

  const setSlot = (slot: number, value: number) => Atomics.store(shared, slot, BigInt(value));
  const beat = () => setSlot(Slot.heartbeat, nowUs);
  /** Moves the clock forward in poll-sized steps without a heartbeat. */
  const stall = (ms: number) => {
    for (let elapsed = 0; elapsed < ms; elapsed += 25) {
      nowUs += 25_000;
      jest.advanceTimersByTime(25);
    }
  };
  /** Moves the clock forward with the heartbeat kept fresh. */
  const idle = (ms: number) => {
    for (let elapsed = 0; elapsed < ms; elapsed += 25) {
      nowUs += 25_000;
      beat();
      jest.advanceTimersByTime(25);
    }
  };
  /** Ends a block: a fresh heartbeat, then one poll. */
  const resume = () => {
    beat();
    stall(25);
  };
  const block = (ms: number) => {
    beat();
    stall(ms);
    resume();
  };

  /** Sets each phase's `startAfter` the way the main thread does. */
  const setStartAfter = ({ starting, running }: { starting: number; running: number }) => {
    setSlot(START_AFTER_SLOTS.starting, starting);
    setSlot(START_AFTER_SLOTS.running, running);
  };
  const start = (
    overrides: Partial<WatchdogWorkerData> = {},
    readClock = () => nowUs,
    depOverrides: Partial<WatchdogWorkerDeps> = {}
  ) => {
    // The main thread writes the initial values to the slots before the worker starts.
    setStartAfter(overrides.profiling?.startAfterMs ?? { starting: 30_000, running: 30_000 });
    stop = runWatchdogWorker(
      {
        shared: shared.buffer as SharedArrayBuffer,
        thresholdsMs: { starting: 200, running: 200 },
        logging: {
          context: 'metrics.event_loop_watchdog',
          level: 'info',
          format: 'json',
          service: { node: { roles: ['ui'] }, version: '9.3.0', type: 'kibana' },
        },
        profiling: {
          startAfterMs: { starting: 30_000, running: 30_000 },
          maxDurationMs: { starting: 10_000, running: 10_000 },
          cooldownMs: { starting: 60_000, running: 60_000 },
        },
        ...overrides,
      },
      {
        logger,
        nowUs: readClock,
        heapUsed: () => 1234,
        createSession,
        root: ROOT,
        ...depOverrides,
      }
    );
  };
  const node = (
    id: number,
    functionName: string,
    { url, lineNumber, children }: { url?: string; lineNumber?: number; children?: number[] } = {}
  ) => ({
    id,
    callFrame: {
      functionName,
      ...(url ? { url } : {}),
      ...(lineNumber !== undefined ? { lineNumber } : {}),
    },
    ...(children ? { children } : {}),
  });
  const sampledProfile: CpuProfile = {
    nodes: [
      node(1, '(root)', { children: [2, 3] }),
      node(2, 'handleRequest', {
        url: `file://${ROOT}/src/core/server/http/router.ts`,
        lineNumber: 41,
        children: [4],
      }),
      node(3, '(idle)'),
      node(4, 'runStep', {
        url: `file://${ROOT}/x-pack/plugins/workflows/server/step.ts`,
        lineNumber: 19,
        children: [5],
      }),
      node(5, 'spin', {
        url: `file://${ROOT}/src/core/server/spin.ts`,
        lineNumber: 9,
      }),
    ],
    startTime: 0,
    endTime: 3_000_000,
    samples: [5, 5, 3],
    timeDeltas: [1_000_000, 1_000_000, 1_000_000],
  };
  const createSession = () => {
    let close = () => {};
    // Like the real session, ending it rejects the commands still waiting for a reply.
    const closed = new Promise<never>((_, reject) => {
      close = () => reject(new Error('Session closed'));
    });
    closed.catch(() => {});
    const session: jest.Mocked<InspectorSession> = {
      connectToMainThread: jest.fn(() => {
        if (failConnect) {
          throw new Error('inspector not available');
        }
      }),
      disconnect: jest.fn(() => close()),
      post: jest.fn(async (method: string) => {
        if (method === 'Profiler.start') {
          await Promise.race([startReply, closed]);
          if (failStart) {
            throw new Error('inspector unavailable');
          }
        }
        if (method === 'Runtime.evaluate') {
          return runningContext === null
            ? { result: { type: 'object', subtype: 'null', value: null } }
            : { result: { type: 'object', value: runningContext } };
        }
        if (method !== 'Profiler.stop') {
          return {};
        }
        await Promise.race([stopReply, closed]);
        if (failStop) {
          throw new Error('Profiler is not started');
        }
        return { profile };
      }) as jest.Mocked<InspectorSession>['post'],
    };
    sessions.push(session);
    return session;
  };
  const posted = (session = 0) => sessions[session].post.mock.calls.map(([method]) => method);
  /** Runs enough microtask hops for the fake Inspector replies and capture pipeline to finish. */
  const settle = async () => {
    for (let i = 0; i < 20; i++) {
      await Promise.resolve();
    }
  };
  const isCaptureLine = ([message]: unknown[]) =>
    String(message).startsWith('Event loop block profile #');
  const profileLines = () => logger.info.mock.calls.filter(isCaptureLine);
  const framesLines = () =>
    logger.warn.mock.calls.filter(([message]) =>
      String(message).startsWith('Event loop block frames #')
    );
  const profileMeta = (line = 0) =>
    (profileLines()[line][1] as ProfileLogMeta).kibana.event_loop_watchdog.profile;
  const profilingData = {
    startAfterMs: { starting: 1_000, running: 1_000 },
    maxDurationMs: { starting: 5_000, running: 5_000 },
    cooldownMs: { starting: 60_000, running: 60_000 },
  };
  const startProfiling = () => {
    start({ profiling: profilingData });
    setSlot(Slot.profiling, 1);
  };
  /** A block whose capture is requested `startAfterMs` in, with `Profiler.start` resolving then. */
  const profiledBlock = async (ms: number, startAfterMs = profilingData.startAfterMs.starting) => {
    beat();
    stall(startAfterMs);
    await settle();
    stall(ms - startAfterMs);
    resume();
    await settle();
  };
  beforeEach(() => {
    jest.useFakeTimers();
    nowUs = 1_000_000_000;
    sessions = [];
    failConnect = false;
    failStart = false;
    failStop = false;
    profile = sampledProfile;
    startReply = undefined;
    stopReply = undefined;
    runningContext = null;
    shared = new BigInt64Array(new SharedArrayBuffer(SLOT_COUNT * 8));
    beat();
    logger = { ...loggerMock.create(), getDroppedLogLineCount: jest.fn(() => 0) };
  });
  afterEach(() => {
    stop();
    jest.useRealTimers();
  });

  it("doesn't report a block when the worker pauses while it reads the clock", () => {
    let pauseOnNextClockRead = false;
    start({}, () => {
      if (pauseOnNextClockRead) {
        // The worker is paused for 250ms while the main thread keeps stamping its heartbeat.
        pauseOnNextClockRead = false;
        nowUs += 250_000;
        beat();
      }
      return nowUs;
    });
    pauseOnNextClockRead = true;
    jest.advanceTimersByTime(25);
    resume();
    resume();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("doesn't log a warning for a block shorter than the report threshold", () => {
    start();
    block(REPORT_AFTER_MS - 25);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('logs a warning while a block is still ongoing, and again once it ends', () => {
    start();
    const blockStartedAt = new Date(Date.now()).toISOString();
    beat();
    stall(REPORT_AFTER_MS - 25);
    expect(logger.warn).not.toHaveBeenCalled();
    stall(25);
    expect(logger.warn).toHaveBeenCalledWith(
      `Event loop blocked for ~${REPORT_AFTER_MS}ms so far`,
      {
        tags: ['event-loop-watchdog'],
        kibana: {
          event_loop_watchdog: {
            blockedMs: REPORT_AFTER_MS,
            startedAt: blockStartedAt,
            phase: 'starting',
            ongoing: true,
          },
        },
      }
    );
    stall(500);
    resume();
    expect(logger.warn).toHaveBeenCalledTimes(2);
    expect(logger.warn).toHaveBeenLastCalledWith(
      `Event loop blocked for ~${REPORT_AFTER_MS + 500}ms`,
      {
        tags: ['event-loop-watchdog'],
        kibana: {
          event_loop_watchdog: {
            blockedMs: REPORT_AFTER_MS + 500,
            startedAt: blockStartedAt,
            phase: 'starting',
            ongoing: false,
          },
        },
      }
    );
  });

  it("doesn't log heartbeat gaps below the threshold", () => {
    start();
    block(150);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('judges each phase against its own threshold', () => {
    start({ thresholdsMs: { starting: 6_000, running: 200 } });
    block(5_500);
    expect(logger.warn).not.toHaveBeenCalled();

    setSlot(Slot.runningSince, nowUs);
    block(5_500);
    expect(logger.warn).toHaveBeenCalledTimes(2);
    expect(logger.warn.mock.calls[1][1]).toMatchObject({
      kibana: { event_loop_watchdog: { phase: 'running', ongoing: false } },
    });
  });

  it('keeps the starting phase for a block that is open when running is marked', () => {
    start({ thresholdsMs: { starting: 200, running: 1000 } });
    beat();
    stall(5_300);
    setSlot(Slot.runningSince, nowUs);
    resume();
    expect(logger.warn.mock.lastCall?.[1]).toMatchObject({
      kibana: { event_loop_watchdog: { phase: 'starting', blockedMs: 5_300, ongoing: false } },
    });
  });

  it('reports whole milliseconds', () => {
    start();
    nowUs += 900; // heartbeat at x.9ms
    beat();
    stall(5000);
    nowUs -= 400; // block ends at y.5ms: 4999.6ms in microseconds
    resume();
    expect(logger.warn.mock.lastCall?.[0]).toBe('Event loop blocked for ~5000ms');
  });

  it('logs every block of 5 s or more, however many', () => {
    start();
    for (let i = 0; i < 6; i++) {
      block(REPORT_AFTER_MS + 100);
    }
    const ended = logger.warn.mock.calls.filter(([message]) => !String(message).endsWith('so far'));
    expect(ended).toHaveLength(6);
  });

  describe('execution context sampling', () => {
    const task = { type: 'task manager', name: 'run alerting:example', id: 'task-1' };
    const rule = { ...task, child: { type: 'alert', name: 'execute example', id: 'rule-1' } };
    const startSampling = (depOverrides: Partial<WatchdogWorkerDeps> = {}) => {
      start({}, () => nowUs, depOverrides);
      setSlot(Slot.contextSampling, 1);
    };
    const sampling = (numbers: Partial<BlockContextSampling> = {}): BlockContextSampling => ({
      requested: 0,
      answered: 0,
      answerMs: 0,
      maxAnswerMs: 0,
      failed: false,
      ...numbers,
    });
    /** Stalls in sampling-interval steps, letting each sample's answer arrive during the block. */
    const stallSampled = async (ms: number) => {
      for (let elapsed = 0; elapsed < ms; elapsed += CONTEXT_SAMPLE_INTERVAL_MS) {
        stall(Math.min(CONTEXT_SAMPLE_INTERVAL_MS, ms - elapsed));
        await settle();
      }
    };
    const sampledBlock = async (ms: number) => {
      beat();
      await stallSampled(ms);
      resume();
      await settle();
    };
    const blockMeta = (call = 0) =>
      (logger.warn.mock.calls[call][1] as BlockLogMeta).kibana.event_loop_watchdog;
    const lastBlockMeta = () => blockMeta(logger.warn.mock.calls.length - 1);

    it("doesn't sample while sampling is off", async () => {
      start();
      runningContext = task;
      await sampledBlock(5_500);
      expect(sessions).toHaveLength(0);
      expect(logger.warn).toHaveBeenLastCalledWith('Event loop blocked for ~5500ms', {
        tags: ['event-loop-watchdog'],
        kibana: {
          event_loop_watchdog: expect.not.objectContaining({ contexts: expect.anything() }),
        },
      });
      expect(lastBlockMeta()).not.toHaveProperty('contextSampling');
    });

    it('follows sampling being turned on and off, without a restart', async () => {
      start();
      runningContext = task;
      await sampledBlock(5_500);
      expect(sessions).toHaveLength(0);
      expect(lastBlockMeta()).not.toHaveProperty('contexts');

      setSlot(Slot.contextSampling, 1);
      await sampledBlock(5_500);
      expect(sessions).toHaveLength(1);
      expect(lastBlockMeta().contexts?.samples).toBe(10);

      setSlot(Slot.contextSampling, 0);
      await sampledBlock(5_500);
      expect(sessions).toHaveLength(1);
      expect(lastBlockMeta()).not.toHaveProperty('contexts');
    });

    it('keeps the samples of a block when sampling is turned off during it', async () => {
      startSampling();
      runningContext = task;
      beat();
      await stallSampled(1_500);
      setSlot(Slot.contextSampling, 0);
      await stallSampled(4_000);
      resume();
      expect(posted()).toEqual(new Array(2).fill('Runtime.evaluate'));
      expect(logger.warn).toHaveBeenLastCalledWith(
        'Event loop blocked for ~5500ms; 2 of 2 samples in task manager:run alerting:example:task-1',
        expect.anything()
      );
    });

    it("doesn't sample a block shorter than the first sample", async () => {
      startSampling();
      runningContext = task;
      await sampledBlock(CONTEXT_SAMPLE_AFTER_MS - 25);
      expect(sessions).toHaveLength(0);
      expect(logger.warn).not.toHaveBeenCalled();
      expect(logger.debug).not.toHaveBeenCalled();
    });

    it('logs a sampled block that is too short for a warning at debug level, once it ends', async () => {
      startSampling();
      runningContext = task;
      beat();
      await stallSampled(2_000);
      expect(logger.debug).not.toHaveBeenCalled();
      resume();
      expect(logger.warn).not.toHaveBeenCalled();
      expect(logger.debug).toHaveBeenCalledTimes(1);
      expect(logger.debug).toHaveBeenCalledWith(
        'Event loop blocked for ~2000ms; 3 of 3 samples in task manager:run alerting:example:task-1',
        {
          tags: ['event-loop-watchdog'],
          kibana: {
            event_loop_watchdog: {
              blockedMs: 2_000,
              startedAt: expect.any(String),
              phase: 'starting',
              ongoing: false,
              contexts: { samples: 3, withoutContext: 0, top: [{ context: task, samples: 3 }] },
              contextSampling: sampling({ requested: 3, answered: 3 }),
            },
          },
        }
      );
      // The block's sampling ended with it.
      expect(posted()).toEqual(new Array(3).fill('Runtime.evaluate'));
      expect(sessions[0].disconnect).toHaveBeenCalledTimes(1);
    });

    it("doesn't log a block that is too short for a warning while sampling is off", () => {
      start();
      runningContext = task;
      block(2_000);
      expect(logger.warn).not.toHaveBeenCalled();
      expect(logger.debug).not.toHaveBeenCalled();
    });

    it('says which execution context a block ran in, while it is ongoing and once it ends', async () => {
      startSampling();
      runningContext = rule;
      await sampledBlock(6_000);

      // The samples from 1s to 4.5s were in by the 5s report; the block ended with 11 (1s to 6s).
      // The rule's context, nested in the task's, is left out.
      expect(logger.warn.mock.calls.map(([message]) => message)).toEqual([
        'Event loop blocked for ~5000ms so far; 8 of 8 samples in task manager:run alerting:example:task-1',
        'Event loop blocked for ~6000ms; 11 of 11 samples in task manager:run alerting:example:task-1',
      ]);
      expect(blockMeta(0)).toMatchObject({
        ongoing: true,
        contexts: { samples: 8, withoutContext: 0, top: [{ context: task, samples: 8 }] },
        contextSampling: sampling({ requested: 8, answered: 8 }),
      });
      const contexts = { samples: 11, withoutContext: 0, top: [{ context: task, samples: 11 }] };
      expect(blockMeta(1)).toMatchObject({
        ongoing: false,
        contexts,
        contextSampling: sampling({ requested: 11, answered: 11 }),
      });
      expect(blockMeta(1).contexts?.top[0].context).toEqual(task);

      // One session for the block, ended with it.
      expect(sessions).toHaveLength(1);
      expect(posted()).toEqual(new Array(11).fill('Runtime.evaluate'));
      expect(sessions[0].disconnect).toHaveBeenCalledTimes(1);
    });

    it("says on a block's warning how long its samples took, and how many weren't answered in time", async () => {
      startSampling();
      runningContext = task;
      beat();
      // Requested at 1s, answered 25ms later: the clock moves before the reply settles.
      stall(1_025);
      await settle();
      // Requested at 1.5s, answered once the block is over.
      stall(4_500);
      resume();
      await settle();
      expect(logger.warn).toHaveBeenLastCalledWith(
        'Event loop blocked for ~5525ms; 1 of 1 samples in task manager:run alerting:example:task-1',
        expect.anything()
      );
      expect(lastBlockMeta().contextSampling).toEqual(
        sampling({ requested: 2, answered: 1, answerMs: 25, maxAnswerMs: 25 })
      );
    });

    it('says when most samples found no execution context', async () => {
      startSampling();
      runningContext = task;
      beat();
      await stallSampled(1_000);
      runningContext = null;
      await stallSampled(4_500);
      resume();
      expect(logger.warn).toHaveBeenLastCalledWith(
        'Event loop blocked for ~5500ms; 9 of 10 samples outside any execution context',
        expect.anything()
      );
      expect(lastBlockMeta().contexts).toEqual({
        samples: 10,
        withoutContext: 9,
        top: [{ context: task, samples: 1 }],
      });
    });

    it('leaves out a sample answered after the main thread resumed', async () => {
      startSampling();
      runningContext = task;
      beat();
      await stallSampled(5_000);
      // Requested at 5.5s, but answered from the event loop once the block is over.
      runningContext = null;
      stall(500);
      beat();
      await settle();
      stall(25);
      expect(lastBlockMeta()).toMatchObject({
        blockedMs: 5_500,
        ongoing: false,
        contexts: { samples: 9, withoutContext: 0, top: [{ context: task, samples: 9 }] },
        contextSampling: sampling({ requested: 10, answered: 9 }),
      });
    });

    it('cuts a long execution context in the message, and keeps it whole in the log line data', async () => {
      startSampling();
      const long = (label: string) =>
        label.repeat(MAX_CONTEXT_FIELD_LENGTH).slice(0, MAX_CONTEXT_FIELD_LENGTH);
      runningContext = { type: long('t'), name: long('n'), id: long('i') };
      await sampledBlock(REPORT_AFTER_MS);
      const [message] = logger.warn.mock.calls[0];
      const context = String(message).slice(String(message).indexOf(' samples in ') + 12);
      expect(context).toHaveLength(MAX_MESSAGE_CONTEXT_LENGTH);
      expect(context.endsWith('...')).toBe(true);
      expect(blockMeta().contexts?.top[0].context).toEqual(runningContext);
    });

    it(`lists the ${MAX_REPORTED_CONTEXTS} most sampled contexts in the log line`, async () => {
      startSampling();
      beat();
      await stallSampled(CONTEXT_SAMPLE_AFTER_MS - CONTEXT_SAMPLE_INTERVAL_MS);
      for (let index = 0; index < MAX_REPORTED_CONTEXTS + 1; index++) {
        runningContext = { ...task, id: `task-${index}` };
        await stallSampled(CONTEXT_SAMPLE_INTERVAL_MS);
      }
      // Long enough for a warning, without more samples.
      setSlot(Slot.contextSampling, 0);
      stall(REPORT_AFTER_MS);
      resume();
      const logged = lastBlockMeta().contexts;
      expect(logged).toMatchObject({ samples: MAX_REPORTED_CONTEXTS + 1, withoutContext: 0 });
      expect(logged?.top).toHaveLength(MAX_REPORTED_CONTEXTS);
    });

    it("logs one sampling failure per hour, and says so on each failed block's warning", async () => {
      startSampling();
      failConnect = true;
      const failures = () =>
        logger.warn.mock.calls.filter(([message]) =>
          String(message).startsWith('Failed to sample')
        );
      await sampledBlock(5_500);
      await sampledBlock(5_500);
      expect(failures()).toEqual([
        [
          'Failed to sample the execution context of an event loop block: inspector not available',
          { tags: ['event-loop-watchdog'] },
        ],
      ]);
      // A block whose sampling failed is still reported, without contexts.
      expect(logger.warn).toHaveBeenLastCalledWith(
        'Event loop blocked for ~5500ms',
        expect.anything()
      );
      expect(lastBlockMeta()).not.toHaveProperty('contexts');
      expect(lastBlockMeta().contextSampling).toEqual(sampling({ requested: 1, failed: true }));

      nowUs += HOUR_MS * 1000;
      await sampledBlock(5_500);
      expect(failures()).toHaveLength(2);
    });

    it('samples and profiles the same block through separate sessions', async () => {
      start({ profiling: profilingData });
      setSlot(Slot.profiling, 1);
      setSlot(Slot.contextSampling, 1);
      runningContext = task;
      await sampledBlock(5_500);
      expect(sessions).toHaveLength(2);
      expect(posted(0)).toEqual(new Array(10).fill('Runtime.evaluate'));
      expect(posted(1)).toEqual([
        'Profiler.enable',
        'Profiler.setSamplingInterval',
        'Profiler.start',
        'Profiler.stop',
      ]);
      expect(logger.warn).toHaveBeenCalledWith(
        'Event loop blocked for ~5500ms; 10 of 10 samples in task manager:run alerting:example:task-1',
        expect.anything()
      );
      expect(profileLines()).toHaveLength(1);
    });

    it('ends the sampling session when the worker stops', async () => {
      startSampling();
      runningContext = task;
      beat();
      await stallSampled(1_000);
      stop();
      expect(sessions[0].disconnect).toHaveBeenCalledTimes(1);
    });

    it('keeps a worst-case block log line within 4,094 bytes through createWorkerLogger', async () => {
      jest.replaceProperty(workerThreads, 'isMainThread', false);
      jest.spyOn(process, 'uptime').mockReturnValue(999_999.999_999_999);
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'watchdog-line-size-'));
      const logFile = path.join(tmpDir, 'worker.log');
      const fd = fs.openSync(logFile, 'w');
      try {
        const realLogger = createWorkerLogger(
          {
            context: 'metrics.event_loop_watchdog',
            level: 'info',
            format: 'json',
            service: {
              node: { roles: ['background_tasks', 'ui'] },
              version: '9.3.0-SNAPSHOT',
              type: 'kibana',
            },
          },
          WATCHDOG_WORKER_NAME,
          fd
        );
        startSampling({ logger: realLogger });
        // Every field at its cap, more contexts than are logged.
        const field = (label: string) => label.padEnd(MAX_CONTEXT_FIELD_LENGTH + 10, 'x');
        beat();
        await stallSampled(CONTEXT_SAMPLE_AFTER_MS - CONTEXT_SAMPLE_INTERVAL_MS);
        for (let index = 0; index < MAX_REPORTED_CONTEXTS; index++) {
          runningContext = {
            type: field(`type-${index}`),
            name: field(`name-${index}`),
            id: field(`id-${index}`),
          };
          await stallSampled(CONTEXT_SAMPLE_INTERVAL_MS);
        }
        // A block of 6 digits, as in the capture line's worst case.
        stall(
          100_000 -
            CONTEXT_SAMPLE_AFTER_MS -
            (MAX_REPORTED_CONTEXTS - 1) * CONTEXT_SAMPLE_INTERVAL_MS
        );
        resume();

        expect(realLogger.getDroppedLogLineCount()).toBe(0);
        const lines = fs
          .readFileSync(logFile, 'utf8')
          .trim()
          .split('\n')
          .filter((line) => line.includes('"Event loop blocked for ~100000ms;'));
        expect(lines).toHaveLength(1);
        expect(Buffer.byteLength(lines[0], 'utf8')).toBeLessThanOrEqual(4_094);
        const parsed = JSON.parse(lines[0]);
        expect(parsed.message).not.toMatch(/\[truncated\]$/);
        const { top } = parsed.kibana.event_loop_watchdog.contexts;
        expect(top).toHaveLength(MAX_REPORTED_CONTEXTS);
        for (const { context } of top) {
          expect(context.type).toHaveLength(MAX_CONTEXT_FIELD_LENGTH);
          expect(context.name).toHaveLength(MAX_CONTEXT_FIELD_LENGTH);
          expect(context.id).toHaveLength(MAX_CONTEXT_FIELD_LENGTH);
        }
      } finally {
        fs.closeSync(fd);
        fs.rmSync(tmpDir, { recursive: true, force: true });
        jest.restoreAllMocks();
      }
    });
  });

  describe('profiling', () => {
    it("doesn't profile while profiling is off", () => {
      start({ profiling: profilingData });
      block(3_000);
      block(500);
      expect(sessions).toHaveLength(0);
    });

    it("doesn't profile a block shorter than the start threshold", () => {
      startProfiling();
      block(900);
      expect(sessions).toHaveLength(0);
    });

    it('starts profiling at the block threshold when it is longer than startAfter', async () => {
      start({ thresholdsMs: { starting: 3_000, running: 3_000 }, profiling: profilingData });
      setSlot(Slot.profiling, 1);
      block(2_000);
      await settle();
      expect(sessions).toHaveLength(0);

      await profiledBlock(4_000, 3_000);
      expect(profileMeta()).toMatchObject({ profiledAfterMs: 3_000 });
    });

    it('reads startAfter from the shared slots, not the worker data', async () => {
      startProfiling();
      setStartAfter({ starting: 3_000, running: 3_000 });
      block(2_000);
      await settle();
      expect(sessions).toHaveLength(0);

      await profiledBlock(4_000, 3_000);
      expect(profileMeta()).toMatchObject({ profiledAfterMs: 3_000 });
    });

    it('applies a startAfter change to the next block without a restart', async () => {
      startProfiling();
      await profiledBlock(2_000);
      expect(profileMeta()).toMatchObject({ profiledAfterMs: 1_000 });

      // Past the cooldown, so only startAfter decides.
      idle(profilingData.cooldownMs.starting);
      setStartAfter({ starting: 600, running: 600 });
      await profiledBlock(2_000, 600);
      expect(profileMeta(1)).toMatchObject({ profiledAfterMs: 600 });
    });

    it('starts a capture right away when startAfter drops below the length of a block in progress', async () => {
      startProfiling();
      setStartAfter({ starting: 10_000, running: 10_000 });
      beat();
      stall(2_000);
      await settle();
      expect(sessions).toHaveLength(0);

      setStartAfter({ starting: 1_000, running: 1_000 });
      stall(25);
      await settle();
      expect(sessions).toHaveLength(1);
      stall(500);
      resume();
      await settle();
      expect(profileMeta()).toMatchObject({ profiledAfterMs: 2_025, stopReason: 'block_ended' });
    });

    it('leaves a running capture alone when startAfter changes', async () => {
      startProfiling();
      beat();
      stall(1_000);
      await settle();
      expect(sessions).toHaveLength(1);
      setStartAfter({ starting: 60_000, running: 60_000 });
      stall(500);
      resume();
      await settle();
      expect(profileLines()).toHaveLength(1);
      expect(profileMeta()).toMatchObject({ profiledAfterMs: 1_000, stopReason: 'block_ended' });
    });

    it('judges each phase against its own start threshold', async () => {
      start({ profiling: { ...profilingData, startAfterMs: { starting: 3_000, running: 1_000 } } });
      setSlot(Slot.profiling, 1);
      block(1_500);
      await settle();
      expect(sessions).toHaveLength(0);

      setSlot(Slot.runningSince, nowUs);
      await profiledBlock(1_500, 1_000);
      expect(sessions).toHaveLength(1);
      expect(profileMeta()).toMatchObject({ phase: 'running' });
    });

    it('finishes a capture already running when profiling is turned off during the block', async () => {
      startProfiling();
      beat();
      stall(1_000);
      await settle();
      setSlot(Slot.profiling, 0);
      stall(500);
      resume();
      await settle();
      expect(profileLines()).toHaveLength(1);
      expect(profileMeta()).toMatchObject({ stopReason: 'block_ended' });
    });

    it('profiles a block once it passes the start threshold, and logs it when the block ends', async () => {
      startProfiling();
      beat();
      stall(1_000);
      await settle();
      expect(posted()).toEqual([
        'Profiler.enable',
        'Profiler.setSamplingInterval',
        'Profiler.start',
      ]);
      stall(1_000);
      resume();
      await settle();
      expect(posted()).toContain('Profiler.stop');
      expect(sessions[0].disconnect).toHaveBeenCalled();
      expect(profileLines()).toHaveLength(1);
      const [message] = profileLines()[0];
      expect(message).toContain(
        'Event loop block profile #1: block ~2000ms (profiled after ~1000ms, profiler start took ~'
      );
      expect(String(message).endsWith('ms), 2 samples; stopped: block_ended.')).toBe(true);
      expect(framesLines()).toEqual([
        [
          'Event loop block frames #1: {"blockedMs":2000,"top":[{"percent":100,"function":"spin","location":"src/core/server/spin.ts:10"}],"kibanaCode":[{"percent":100,"function":"spin","location":"src/core/server/spin.ts:10","callers":["runStep (x-pack/plugins/workflows/server/step.ts:20)","handleRequest (src/core/server/http/router.ts:42)"]}],"truncated":false}',
          {
            tags: ['event-loop-watchdog'],
            kibana: { event_loop_watchdog: { frames: { phase: 'starting', blockedMs: 2_000 } } },
          },
        ],
      ]);
      expect(profileMeta()).toEqual({
        phase: 'starting',
        blockedMs: 2_000,
        profiledAfterMs: 1_000,
        profilerStartMs: expect.any(Number),
        sampledMs: 1_000,
        coverage: 0.5,
        captureDurationMs: 1_025,
        samples: 2,
        frames: [{ name: 'spin', location: 'src/core/server/spin.ts:10', percent: 100 }],
        kibanaFrames: [
          {
            name: 'spin',
            location: 'src/core/server/spin.ts:10',
            percent: 100,
            callers: [
              { name: 'runStep', location: 'x-pack/plugins/workflows/server/step.ts:20' },
              { name: 'handleRequest', location: 'src/core/server/http/router.ts:42' },
            ],
          },
        ],
        topKibanaFrame: {
          location: 'src/core/server/spin.ts:10',
          percent: 100,
        },
        nodes: 5,
        heapUsed: 1234,
        stopReason: 'block_ended',
        file: 'no_directory',
        // The block ended one poll before the stop resolved.
        stopHeartbeatGapMs: 25,
      });
    });

    it('logs an empty Kibana code list when the profile has no Kibana call frames', async () => {
      profile = {
        nodes: [
          node(1, '(root)', { children: [2] }),
          node(2, 'zodParse', { url: `file://${ROOT}/node_modules/zod/index.js`, lineNumber: 4 }),
        ],
        startTime: 0,
        endTime: 1_000_000,
        samples: [2],
        timeDeltas: [500_000],
      };
      startProfiling();
      await profiledBlock(1_500);
      expect(String(profileLines()[0][0]).endsWith('1 samples; stopped: block_ended.')).toBe(true);
      expect(framesLines()[0][0]).toBe(
        'Event loop block frames #1: {"blockedMs":1500,"top":[{"percent":100,"function":"zodParse","location":"node_modules/zod/index.js:5"}],"kibanaCode":[],"truncated":false}'
      );
      expect(profileMeta().topKibanaFrame).toBeUndefined();
    });

    it('ends the message after the stop reason when the profile has no call frames', async () => {
      // `(program)` is busy but not a call frame, so both frame lists are empty.
      profile = {
        nodes: [node(1, '(root)', { children: [2] }), node(2, '(program)')],
        startTime: 0,
        endTime: 1_000_000,
        samples: [2],
        timeDeltas: [500_000],
      };
      startProfiling();
      await profiledBlock(1_500);
      expect(profileLines()[0][0]).toMatch(
        /^Event loop block profile #1: block ~1500ms \(profiled after ~1000ms, profiler start took ~\d+ms\), 1 samples; stopped: block_ended\.$/
      );
      expect(profileMeta()).toMatchObject({ samples: 1, frames: [], kibanaFrames: [] });
      expect(profileMeta().topKibanaFrame).toBeUndefined();
      expect(framesLines()).toEqual([]);
    });

    it('stops a capture at the maximum duration while the block goes on, counting every sample up to the stop', async () => {
      // Third sample is at 3_000_000 µs (endTime), busy in spin.
      profile = {
        ...sampledProfile,
        samples: [5, 3, 5],
      };
      startProfiling();
      beat();
      stall(1_000);
      await settle();
      stall(5_000);
      await settle();
      expect(posted()).toContain('Profiler.stop');
      expect(profileMeta()).toMatchObject({
        stopReason: 'max_duration',
        blockedMs: 6_000,
        sampledMs: 2_000,
        coverage: 0.33,
        samples: 2,
      });
      expect(profileMeta()).not.toHaveProperty('stopHeartbeatGapMs');
      expect(profileLines()[0][0]).toMatch(/block ~6000ms so far/);
    });

    it('measures sampledMs for block_ended to the block end on the profile clock, not the stop, and caps coverage at 1', async () => {
      // The first sample (500_000 µs) is the start resolving 500ms into the block, so the block
      // ends at 1_500_000 µs and sampledMs is 1_000ms, not 1_025ms to the stop (endTime).
      profile = {
        nodes: [node(1, '(root)', { children: [2] }), node(2, 'spin')],
        startTime: 0,
        endTime: 1_525_000,
        samples: [2, 2],
        timeDeltas: [500_000, 1_025_000],
      };
      start({ profiling: { ...profilingData, startAfterMs: { starting: 500, running: 500 } } });
      setSlot(Slot.profiling, 1);
      await profiledBlock(1_500, 500);
      expect(profileMeta()).toMatchObject({
        blockedMs: 1_500,
        sampledMs: 1_000,
        coverage: 0.67,
        samples: 1,
      });

      // A max_duration capture measures to endTime; when that exceeds blockedMs, coverage is capped at 1.
      profile = { ...sampledProfile, endTime: 7_000_000 };
      idle(profilingData.cooldownMs.starting);
      beat();
      stall(500);
      await settle();
      stall(profilingData.maxDurationMs.starting);
      await settle();
      expect(profileMeta(1)).toMatchObject({
        stopReason: 'max_duration',
        blockedMs: 5_500,
        sampledMs: 6_000,
        coverage: 1,
      });
    });

    it('profiles a block once, however long it lasts', async () => {
      startProfiling();
      beat();
      stall(1_000);
      await settle();
      stall(profilingData.cooldownMs.running + 10_000);
      await settle();
      resume();
      await settle();
      expect(sessions).toHaveLength(1);
    });

    it('waits out the cooldown', async () => {
      startProfiling();
      await profiledBlock(1_500);
      block(1_500);
      block(1_500);
      await settle();
      expect(sessions).toHaveLength(1);
      idle(profilingData.cooldownMs.running);
      block(1_500);
      await settle();
      expect(sessions).toHaveLength(2);
    });

    it('numbers capture lines from #1, counting up across captures', async () => {
      startProfiling();
      await profiledBlock(1_500);
      idle(profilingData.cooldownMs.running);
      await profiledBlock(1_500);
      expect(
        profileLines().map(
          ([message]) => /^Event loop block profile #(\d+):/.exec(String(message))?.[1]
        )
      ).toEqual(['1', '2']);
    });

    it('starts the cooldown when a capture ends, not when it was requested', async () => {
      startProfiling();
      beat();
      stall(1_000);
      await settle();
      // Stopped at the maximum duration, 6s into the block.
      stall(5_000);
      await settle();
      resume();
      // 60s after the request, but only 55s after the capture ended.
      idle(54_000);
      block(1_500);
      await settle();
      expect(sessions).toHaveLength(1);
      idle(5_000);
      block(1_500);
      await settle();
      expect(sessions).toHaveLength(2);
    });

    it('profiles a block that outlasts the cooldown', async () => {
      startProfiling();
      await profiledBlock(1_500);
      await profiledBlock(
        profilingData.cooldownMs.running + 2_000,
        profilingData.cooldownMs.running
      );
      expect(sessions).toHaveLength(2);
      expect(profileLines()).toHaveLength(2);
    });

    it('logs a capture that fails to start, and ends its session', async () => {
      failStart = true;
      startProfiling();
      beat();
      stall(1_000);
      await settle();
      expect(logger.warn).toHaveBeenCalledWith(
        'Failed to start profiling an event loop block: inspector unavailable',
        { tags: ['event-loop-watchdog'] }
      );
      expect(sessions[0].disconnect).toHaveBeenCalled();
      resume();
      await settle();
      expect(profileLines()).toHaveLength(0);
    });

    it('waits out the cooldown after failing to connect to the main thread', async () => {
      failConnect = true;
      startProfiling();
      block(1_500);
      block(1_500);
      await settle();
      expect(
        logger.warn.mock.calls.filter(([message]) => String(message).startsWith('Failed'))
      ).toEqual([
        [
          'Failed to start profiling an event loop block: inspector not available',
          { tags: ['event-loop-watchdog'] },
        ],
      ]);
    });

    it('logs a failed start once when the block ends before the start fails', async () => {
      failStart = true;
      startProfiling();
      beat();
      stall(1_000);
      resume();
      await settle();
      expect(posted()).not.toContain('Profiler.stop');
      expect(logger.warn).toHaveBeenCalledWith(
        'Failed to start profiling an event loop block: inspector unavailable',
        { tags: ['event-loop-watchdog'] }
      );
      expect(logger.error).not.toHaveBeenCalled();
    });

    it('logs a capture whose profile fails to stop, and ends its session', async () => {
      failStop = true;
      startProfiling();
      block(1_500);
      await settle();
      expect(logger.error).toHaveBeenCalledWith(
        'Failed to process an event loop block profile: Profiler is not started',
        { tags: ['event-loop-watchdog'] }
      );
      expect(sessions[0].disconnect).toHaveBeenCalled();
      expect(profileLines()).toHaveLength(0);
    });

    it('logs a capture when summarising the profile throws, and keeps the worker running', async () => {
      profile = {
        get nodes(): CpuProfile['nodes'] {
          throw new Error('corrupt profile');
        },
        startTime: 0,
        endTime: 100_000,
      };
      startProfiling();
      block(1_500);
      await settle();
      expect(logger.error).toHaveBeenCalledWith(
        'Failed to summarise an event loop block profile: corrupt profile',
        { tags: ['event-loop-watchdog'] }
      );
      expect(sessions[0].disconnect).toHaveBeenCalled();
      expect(profileLines()).toHaveLength(0);

      // Worker keeps running and profiles a subsequent block after cooldown.
      profile = sampledProfile;
      idle(profilingData.cooldownMs.running);
      block(1_500);
      await settle();
      expect(profileLines()).toHaveLength(1);
    });

    it.each([
      ['while the profiler is starting', () => (startReply = new Promise(() => {}))],
      ['while the profile is stopping', () => (stopReply = new Promise(() => {}))],
    ])("doesn't report a failure when the worker stops %s", async (_, hold) => {
      hold();
      startProfiling();
      block(1_500);
      await settle();
      stop();
      await settle();
      expect(sessions[0].disconnect).toHaveBeenCalled();
      expect(logger.warn).not.toHaveBeenCalledWith(
        expect.stringMatching(/^Failed/),
        expect.anything()
      );
      expect(logger.error).not.toHaveBeenCalled();
    });

    it.each([
      ['without samples', { nodes: [node(1, '(root)')], startTime: 0, endTime: 1_000 }],
      [
        'with only idle samples',
        {
          nodes: [node(1, '(root)', { children: [2] }), node(2, '(idle)')],
          startTime: 0,
          endTime: 50_000,
          samples: [2, 2],
          timeDeltas: [10_000, 10_000],
        },
      ],
      [
        'whose busy samples all land after the block ended',
        {
          // The first sample (10_000 µs, idle) is the start resolving 1_000ms into the block, so
          // the block ends at 510_000 µs; the busy sample at 530_000 µs is after it.
          nodes: [node(1, '(root)', { children: [2, 3] }), node(2, '(idle)'), node(3, 'lateWork')],
          startTime: 0,
          endTime: 550_000,
          samples: [2, 3],
          timeDeltas: [10_000, 520_000],
        },
      ],
    ])('logs a capture %s as empty', async (_, emptyProfile) => {
      profile = emptyProfile;
      startProfiling();
      await profiledBlock(1_500);
      expect(profileMeta()).toMatchObject({
        samples: 0,
        frames: [],
        kibanaFrames: [],
        file: 'empty',
      });
    });

    it('keeps a busy sample at the block end of a block_ended capture', async () => {
      // The first sample (10_000 µs, idle) is the start resolving 1_000ms into the block, so the
      // block ends at 510_000 µs: the busy sample there counts, the one at 525_000 µs doesn't.
      profile = {
        nodes: [node(1, '(root)', { children: [2, 3] }), node(2, '(idle)'), node(3, 'inBlockWork')],
        startTime: 0,
        endTime: 525_000,
        samples: [2, 3, 3],
        timeDeltas: [10_000, 500_000, 15_000],
      };
      startProfiling();
      await profiledBlock(1_500);
      expect(profileMeta()).toMatchObject({
        samples: 1,
        frames: [{ name: 'inBlockWork', percent: 100 }],
      });
    });

    it('leaves out the samples after the block when Profiler.stop resolves late, so a capture with only those is empty', async () => {
      const profiledBlockWithLateStop = async () => {
        let reply = () => {};
        stopReply = new Promise((resolve) => {
          reply = resolve;
        });
        beat();
        stall(1_000);
        await settle();
        stall(500);
        resume();
        // Native work after the block delays the stop by 300ms.
        stall(300);
        reply();
        await settle();
      };
      // The first sample (10_000 µs) is the start resolving 1_000ms into the block, so the block
      // ends at 510_000 µs. The stop is requested at 535_000 µs and resolves at endTime.
      const nodes = [
        node(1, '(root)', { children: [2, 3, 4] }),
        node(2, '(idle)'),
        node(3, 'inBlockWork'),
        node(4, 'postBlockWork'),
      ];
      profile = {
        nodes,
        startTime: 0,
        endTime: 835_000,
        samples: [3, 3, 4, 4],
        timeDeltas: [10_000, 500_000, 100_000, 200_000],
      };
      startProfiling();
      await profiledBlockWithLateStop();
      expect(profileMeta()).toMatchObject({
        stopReason: 'block_ended',
        sampledMs: 500,
        samples: 2,
        frames: [{ name: 'inBlockWork', percent: 100 }],
      });

      profile = {
        nodes,
        startTime: 0,
        endTime: 835_000,
        samples: [2, 4, 4],
        timeDeltas: [10_000, 600_000, 200_000],
      };
      idle(profilingData.cooldownMs.starting);
      await profiledBlockWithLateStop();
      expect(profileMeta(1)).toMatchObject({ samples: 0, frames: [], kibanaFrames: [] });
    });

    it('logs a capture as empty with sampledMs: 0 when the block ends while the profiler is still starting', async () => {
      let releaseStart = () => {};
      startReply = new Promise((resolve) => {
        releaseStart = resolve;
      });
      // Profiler.start resolves 325ms after the block ended, and its first sample (10_000 µs) is
      // busy, after the block. inBlockUntilUs is 10_000 - 325_000 = -315_000 µs, before that
      // sample (reaching the sampledMs clamp at 0).
      profile = {
        nodes: [node(1, '(root)', { children: [2] }), node(2, 'lateWork')],
        startTime: 0,
        endTime: 300_000,
        samples: [2],
        timeDeltas: [10_000],
      };
      startProfiling();
      beat();
      stall(1_000);
      resume();
      // Block has ended and stopCapture was called, but Profiler.start hasn't resolved yet.
      expect(posted()).not.toContain('Profiler.stop');
      stall(300);
      releaseStart();
      await settle();
      expect(posted()).toContain('Profiler.stop');
      expect(profileMeta()).toMatchObject({
        samples: 0,
        sampledMs: 0,
        coverage: 0,
        frames: [],
        kibanaFrames: [],
      });
    });

    it('reads heapUsed after the summary is built, and captureDurationMs before it', async () => {
      let callFrameReads = 0;
      let heapReadAfterNodes = false;
      profile = {
        nodes: [
          node(1, '(root)', { children: [2] }),
          {
            id: 2,
            get callFrame() {
              callFrameReads++;
              // Advance the clock during summarising to verify captureDurationMs was read before.
              nowUs += 500_000;
              return { functionName: 'spin', url: `file://${ROOT}/src/spin.ts`, lineNumber: 0 };
            },
          },
        ],
        startTime: 0,
        endTime: 100_000,
        samples: [2],
        timeDeltas: [10_000],
      };
      start({ profiling: profilingData }, () => nowUs, {
        heapUsed: () => {
          heapReadAfterNodes = callFrameReads > 0;
          return 4321;
        },
      });
      setSlot(Slot.profiling, 1);
      await profiledBlock(1_500);
      expect(heapReadAfterNodes).toBe(true);
      expect(profileMeta().heapUsed).toBe(4321);
      // 1_500ms block - 1_000ms startAfter + 25ms resume poll = 525ms (without the 500ms added inside summarizeProfile).
      expect(profileMeta().captureDurationMs).toBe(525);
    });

    const LONGEST_DIR = `/${'d'.repeat(PROFILING_DIR_MAX_LENGTH - 1)}`;
    const MAX_HOSTNAME_LENGTH = 63;
    const MAX_PID_DIGITS = 7;

    /** Logs one capture with every name built from `noisyName`, through a real worker logger. */
    const logCaptureLine = async (
      noisyName: string
    ): Promise<{ line: string; framesLine: string; droppedLogLines: number }> => {
      const makeUrl = (prefix: string, tag: string) =>
        `file://${ROOT}/${prefix}/${'a_segment/'.repeat(15)}${tag}_file.ts`;

      // Caller chains: root(1) -> callerB -> callerA -> kibanaLeaf (-> nonKibanaLeaf for 2 of them)
      // Sample counts picked so percentages render with 3 digits + decimal (e.g. 45.5%, 36.4%).
      profile = {
        nodes: [
          node(1, '(root)', { children: [2, 6, 10] }),
          node(2, `c1_${noisyName}`, { url: makeUrl('src', 'c1'), lineNumber: 99, children: [3] }),
          node(3, `c2_${noisyName}`, {
            url: makeUrl('x-pack', 'c2'),
            lineNumber: 99,
            children: [4],
          }),
          node(4, `k1_${noisyName}`, {
            url: makeUrl('node_modules/@kbn/pkg', 'k1'),
            lineNumber: 99,
            children: [5],
          }),
          node(5, `f1_${noisyName}`, {
            url: makeUrl('node_modules/ext', 'f1'),
            lineNumber: 99,
          }),
          node(6, `c3_${noisyName}`, { url: makeUrl('src', 'c3'), lineNumber: 99, children: [7] }),
          node(7, `c4_${noisyName}`, {
            url: makeUrl('x-pack', 'c4'),
            lineNumber: 99,
            children: [8],
          }),
          node(8, `k2_${noisyName}`, { url: makeUrl('src', 'k2'), lineNumber: 99, children: [9] }),
          node(9, `f2_${noisyName}`, {
            url: makeUrl('node_modules/ext', 'f2'),
            lineNumber: 99,
          }),
          node(10, `c5_${noisyName}`, {
            url: makeUrl('src', 'c5'),
            lineNumber: 99,
            children: [11],
          }),
          node(11, `c6_${noisyName}`, {
            url: makeUrl('x-pack', 'c6'),
            lineNumber: 99,
            children: [12],
          }),
          node(12, `k3_${noisyName}`, { url: makeUrl('src', 'k3'), lineNumber: 99 }),
        ],
        startTime: 0,
        endTime: 10_000_000,
        // 11 busy samples: node 5 x5 (45.5%), node 9 x4 (36.4%), node 12 x2 (18.2%).
        samples: [5, 5, 5, 5, 5, 9, 9, 9, 9, 12, 12],
        timeDeltas: Array.from({ length: 11 }, () => 100_000),
      };
      let reply = () => {};
      stopReply = new Promise((resolve) => {
        reply = resolve;
      });

      jest.replaceProperty(workerThreads, 'isMainThread', false);
      jest.spyOn(process, 'uptime').mockReturnValue(999_999.999_999_999);
      jest.spyOn(fsPromises, 'writeFile').mockResolvedValue();
      // Pair the longest supported directory and hostname to exercise the maximum output path.
      jest.spyOn(os, 'hostname').mockReturnValue('h'.repeat(MAX_HOSTNAME_LENGTH));

      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'watchdog-line-size-'));
      const logFile = path.join(tmpDir, 'worker.log');
      const fd = fs.openSync(logFile, 'w');
      try {
        const realLogger = createWorkerLogger(
          {
            context: 'metrics.event_loop_watchdog',
            level: 'info',
            format: 'json',
            service: {
              node: { roles: ['background_tasks', 'ui'] },
              version: '9.3.0-SNAPSHOT',
              type: 'kibana',
            },
          },
          WATCHDOG_WORKER_NAME,
          fd
        );
        start(
          {
            profiling: {
              startAfterMs: { starting: 60_000, running: 60_000 },
              maxDurationMs: { starting: 100_000, running: 100_000 },
              cooldownMs: { starting: 60_000, running: 60_000 },
              diagnosticDir: LONGEST_DIR,
            },
          },
          () => nowUs,
          {
            logger: realLogger,
            heapUsed: () => 9_999_999_999,
          }
        );
        setSlot(Slot.profiling, 1);
        beat();
        // Profiler starts at 60_000ms; stall 100ms before the start reply so profilerStartMs = 100.
        startReply = new Promise((resolve) => setTimeout(resolve, 100));
        stall(60_000);
        stall(100);
        await settle();
        // Block reaches 100_000ms (6 digits), then ends; stop resolves 100ms later (stopHeartbeatGapMs = 125).
        stall(39_900);
        resume();
        stall(100);
        reply();
        await settle();

        const droppedLogLines = realLogger.getDroppedLogLineCount();
        const lines = fs.readFileSync(logFile, 'utf8').trim().split('\n');
        const captureLines = lines.filter((l) => l.includes('"Event loop block profile #'));
        const framesLogLines = lines.filter((l) => l.includes('"Event loop block frames #'));
        expect(captureLines).toHaveLength(1);
        expect(framesLogLines).toHaveLength(1);
        return { line: captureLines[0], framesLine: framesLogLines[0], droppedLogLines };
      } finally {
        fs.closeSync(fd);
        fs.rmSync(tmpDir, { recursive: true, force: true });
        jest.restoreAllMocks();
      }
    };

    const framesJson = (framesLine: string) => {
      const { message } = JSON.parse(framesLine);
      return JSON.parse(message.slice(message.indexOf('{')));
    };

    it('keeps worst-case capture and frames log lines within 4,094 bytes through createWorkerLogger', async () => {
      const { line, framesLine, droppedLogLines } = await logCaptureLine(
        'a_long_function_name_'.repeat(4)
      );
      expect(droppedLogLines).toBe(0);
      const pidPadding = MAX_PID_DIGITS - String(process.pid).length;
      expect(Buffer.byteLength(line, 'utf8') + 2 * pidPadding).toBeLessThanOrEqual(4_094);
      expect(Buffer.byteLength(framesLine, 'utf8') + pidPadding).toBeLessThanOrEqual(4_094);

      const parsed = JSON.parse(line);
      expect(parsed.message.endsWith(' [truncated]')).toBe(false);
      expect(parsed.message).toContain(
        'stopped: block_ended. Writing event-loop-block-starting-100000ms-'
      );
      expect(parsed.message).not.toContain(LONGEST_DIR);
      expect(
        parsed.message.endsWith(`-${'h'.repeat(MAX_HOSTNAME_LENGTH)}-${process.pid}.cpuprofile.`)
      ).toBe(true);
      expect(parsed.kibana.event_loop_watchdog.profile.file).toBe('admitted');
      expect(parsed.kibana.worker).toEqual({ name: WATCHDOG_WORKER_NAME, thread_id: 99 });
      const loggedProfile = parsed.kibana.event_loop_watchdog.profile;
      expect(loggedProfile.frames).toHaveLength(2);
      for (const frame of loggedProfile.frames) {
        expect(frame.name).toHaveLength(MAX_NAME_LENGTH);
        expect(frame.location).toHaveLength(MAX_LOCATION_LENGTH);
      }
      expect(loggedProfile.kibanaFrames).toHaveLength(3);
      for (const frame of loggedProfile.kibanaFrames) {
        expect(frame.name).toHaveLength(MAX_NAME_LENGTH);
        expect(frame.location).toHaveLength(MAX_LOCATION_LENGTH);
        expect(frame.callers).toHaveLength(2);
        for (const caller of frame.callers) {
          expect(caller.name).toHaveLength(MAX_NAME_LENGTH);
          expect(caller.location).toHaveLength(MAX_LOCATION_LENGTH);
        }
      }
      expect(loggedProfile.topKibanaFrame).toEqual({
        location: loggedProfile.kibanaFrames[0].location,
        percent: 45.5,
      });

      const parsedFrames = JSON.parse(framesLine);
      expect(parsedFrames.log.level).toBe('WARN');
      expect(parsedFrames.message.startsWith('Event loop block frames #1: {')).toBe(true);
      expect(parsedFrames.kibana.event_loop_watchdog).toEqual({
        frames: { phase: 'starting', blockedMs: 100_000 },
      });
      const frames = framesJson(framesLine);
      expect(frames).toMatchObject({ blockedMs: 100_000, truncated: false });
      expect(frames.top).toHaveLength(2);
      expect(frames.kibanaCode).toHaveLength(3);
      expect(frames.kibanaCode[0]).toMatchObject({
        percent: 45.5,
        function: loggedProfile.kibanaFrames[0].name,
        location: loggedProfile.kibanaFrames[0].location,
      });
      expect(frames.kibanaCode[0].callers).toHaveLength(2);
    });

    it('drops whole top frames before Kibana code when non-ASCII names would push the frames log line past 4,094 bytes', async () => {
      const { line, framesLine, droppedLogLines } = await logCaptureLine('€'.repeat(84));
      expect(droppedLogLines).toBe(0);
      expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(4_094);
      expect(JSON.parse(line).message).toContain('Event loop block profile #1: block ~100000ms ');
      expect(Buffer.byteLength(framesLine, 'utf8')).toBeLessThanOrEqual(4_094);
      const parsed = JSON.parse(framesLine);
      expect(parsed.message.endsWith(' [truncated]')).toBe(false);
      expect(Buffer.byteLength(JSON.stringify(parsed.message))).toBeLessThanOrEqual(
        MAX_FRAMES_MESSAGE_BYTES + 'Event loop block frames #1: '.length
      );
      const frames = framesJson(framesLine);
      expect(frames.truncated).toBe(true);
      expect(frames.top.length).toBeLessThan(2);
      expect(frames.kibanaCode).toHaveLength(3);
    });

    describe('files', () => {
      const DIR = '/diag';
      /** 10:00 UTC: the start of a clock hour. */
      const HOUR_START = Date.UTC(2026, 10, 20, 10);
      let wallMs = HOUR_START;
      const startWriting = () => {
        start({ profiling: { ...profilingData, diagnosticDir: DIR } }, undefined, {
          wallClockMs: () => wallMs,
        });
        setSlot(Slot.profiling, 1);
      };
      /**
       * A new profile like `sampledProfile`, with its top Kibana frame in a file of its own. Writing
       * a file changes the profile in place, so each capture needs its own, as from the inspector.
       */
      const profileInFrame = (frame: number): CpuProfile => ({
        ...sampledProfile,
        nodes: [
          node(1, '(root)', { children: [2] }),
          node(2, 'runStep', {
            url: `file://${ROOT}/x-pack/plugins/workflows/server/step.ts`,
            lineNumber: 19,
            children: [3],
          }),
          node(3, 'spin', {
            url: `file://${ROOT}/src/core/server/spin_${frame}.ts`,
            lineNumber: 9,
          }),
        ],
        samples: [3, 3],
        timeDeltas: [1_000_000, 1_000_000],
      });
      /** Profiles a block in each of `frames`, waiting out the cooldown after each. */
      const profiledBlocksInFrames = async (frames: number[]) => {
        for (const frame of frames) {
          profile = profileInFrame(frame);
          await profiledBlock(2_000);
          idle(profilingData.cooldownMs.starting);
        }
      };
      const warnLines = () => logger.warn.mock.calls.filter(isCaptureLine);
      const warnLineOrder = () =>
        logger.warn.mock.invocationCallOrder[logger.warn.mock.calls.findIndex(isCaptureLine)];
      /** Frames 0 to FILES_PER_HOUR - 1: enough distinct frames to fill a clock hour. */
      const hourOfFrames = Array.from({ length: FILES_PER_HOUR }, (_, frame) => frame);

      beforeEach(() => {
        wallMs = HOUR_START;
      });
      afterEach(() => jest.restoreAllMocks());

      it('logs the capture at warn with the file name, then writes the prepared profile', async () => {
        const writeFile = jest.spyOn(fsPromises, 'writeFile').mockResolvedValue();
        startWriting();
        await profiledBlock(2_000);

        expect(writeFile).toHaveBeenCalledTimes(1);
        const [file, data] = writeFile.mock.calls[0];
        expect(path.dirname(String(file))).toBe(DIR);
        expect(path.basename(String(file))).toContain('event-loop-block-starting-002000ms-');
        expect(path.basename(String(file))).toContain('.cpuprofile');
        expect(JSON.parse(String(data))).toEqual(
          JSON.parse(JSON.stringify(prepareProfile(sampledProfile, ROOT)))
        );
        expect(profileLines()).toHaveLength(0);
        expect(warnLines()).toHaveLength(1);
        const [message, meta] = warnLines()[0];
        expect(message).toContain(`stopped: block_ended. Writing ${path.basename(String(file))}.`);
        expect((meta as ProfileLogMeta).kibana.event_loop_watchdog.profile.file).toBe('admitted');
        expect(warnLineOrder()).toBeLessThan(writeFile.mock.invocationCallOrder[0]);
      });

      it('logs a failed write once at error after the capture', async () => {
        jest
          .spyOn(fsPromises, 'writeFile')
          .mockRejectedValue(
            Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
          );
        startWriting();
        await profiledBlock(2_000);

        expect(logger.error).toHaveBeenCalledTimes(1);
        expect(logger.error).toHaveBeenCalledWith(
          'Failed to write an event loop block profile: EACCES: permission denied',
          { tags: ['event-loop-watchdog'] }
        );
        expect(warnLines()).toHaveLength(1);
        expect(warnLines()[0][0]).toContain('Writing event-loop-block-starting-');
        expect(warnLineOrder()).toBeLessThan(logger.error.mock.invocationCallOrder[0]);
      });

      it("doesn't write or ask admission without a directory", async () => {
        const writeFile = jest.spyOn(fsPromises, 'writeFile');
        startProfiling();
        await profiledBlock(2_000);

        expect(writeFile).not.toHaveBeenCalled();
        expect(profileMeta().file).toBe('no_directory');
      });

      it("doesn't write a capture with no busy samples", async () => {
        const writeFile = jest.spyOn(fsPromises, 'writeFile');
        profile = { nodes: [node(1, '(root)')], startTime: 0, endTime: 1_000 };
        startWriting();
        await profiledBlock(2_000);

        expect(writeFile).not.toHaveBeenCalled();
        expect(profileMeta().file).toBe('empty');
      });

      it('logs a capture in a frame the hour already wrote at info, without writing it', async () => {
        const writeFile = jest.spyOn(fsPromises, 'writeFile').mockResolvedValue();
        startWriting();
        await profiledBlocksInFrames([0, 0]);

        expect(writeFile).toHaveBeenCalledTimes(1);
        expect(warnLines()).toHaveLength(1);
        expect(profileLines()).toHaveLength(1);
        expect(profileLines()[0][0]).not.toContain('Writing ');
        expect(profileMeta().file).toBe('same_frame');
      });

      it('refuses a new frame once the clock hour has FILES_PER_HOUR files', async () => {
        const writeFile = jest.spyOn(fsPromises, 'writeFile').mockResolvedValue();
        startWriting();
        await profiledBlocksInFrames([...hourOfFrames, FILES_PER_HOUR]);

        expect(writeFile).toHaveBeenCalledTimes(FILES_PER_HOUR);
        expect(profileMeta().file).toBe('hour_limit');
      });

      it('counts a failed write toward the clock hour', async () => {
        const writeFile = jest
          .spyOn(fsPromises, 'writeFile')
          .mockRejectedValue(new Error('ENOSPC'));
        startWriting();
        await profiledBlocksInFrames([...hourOfFrames, FILES_PER_HOUR]);

        expect(writeFile).toHaveBeenCalledTimes(FILES_PER_HOUR);
        expect(profileMeta().file).toBe('hour_limit');
      });

      it('writes the same frame again in the next clock hour', async () => {
        const writeFile = jest.spyOn(fsPromises, 'writeFile').mockResolvedValue();
        startWriting();
        await profiledBlocksInFrames([0]);
        wallMs = HOUR_START + HOUR_MS;
        await profiledBlocksInFrames([0]);

        expect(writeFile).toHaveBeenCalledTimes(2);
        expect(warnLines()).toHaveLength(2);
        expect(profileLines()).toHaveLength(0);
      });

      it('shares the clock hour between the starting and running phases', async () => {
        const writeFile = jest.spyOn(fsPromises, 'writeFile').mockResolvedValue();
        startWriting();
        await profiledBlocksInFrames([0]);
        setSlot(Slot.runningSince, nowUs);
        profile = profileInFrame(0);
        await profiledBlock(2_000, profilingData.startAfterMs.running);

        expect(writeFile).toHaveBeenCalledTimes(1);
        expect(profileMeta()).toMatchObject({ phase: 'running', file: 'same_frame' });
      });

      it('writes to the full directory but logs only the file name', async () => {
        const writeFile = jest.spyOn(fsPromises, 'writeFile').mockResolvedValue();
        const longDir = `/${'d'.repeat(PROFILING_DIR_MAX_LENGTH - 1)}`;
        start({ profiling: { ...profilingData, diagnosticDir: longDir } }, undefined, {
          wallClockMs: () => wallMs,
        });
        setSlot(Slot.profiling, 1);
        await profiledBlock(2_000);

        const file = String(writeFile.mock.calls[0][0]);
        expect(path.dirname(file)).toBe(longDir);
        expect(warnLines()[0][0]).toContain(`Writing ${path.basename(file)}.`);
        expect(warnLines()[0][0]).not.toContain(longDir);
      });

      it('writes a running-phase capture with the running phase in the file name', async () => {
        const writeFile = jest.spyOn(fsPromises, 'writeFile').mockResolvedValue();
        startWriting();
        setSlot(Slot.runningSince, nowUs);
        await profiledBlock(2_000, profilingData.startAfterMs.running);

        expect(path.basename(String(writeFile.mock.calls[0][0]))).toContain(
          'event-loop-block-running-002000ms-'
        );
      });
    });

    it('reports the largest heartbeat gap between the block end and the stop resolving', async () => {
      let reply = () => {};
      stopReply = new Promise((resolve) => {
        reply = resolve;
      });
      startProfiling();
      beat();
      stall(1_000);
      await settle();
      resume();
      // The main thread is busy with the stop: no heartbeat until it replies.
      stall(300);
      reply();
      await settle();
      expect(profileMeta()).toMatchObject({ stopReason: 'block_ended', stopHeartbeatGapMs: 325 });
    });

    it('ends a running capture when the worker stops', async () => {
      startProfiling();
      beat();
      stall(1_000);
      await settle();
      stop();
      expect(sessions[0].disconnect).toHaveBeenCalled();
    });
  });
});
