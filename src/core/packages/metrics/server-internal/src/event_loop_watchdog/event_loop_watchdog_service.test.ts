/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BehaviorSubject, Subject, defer, of } from 'rxjs';
import { configServiceMock } from '@kbn/config-mocks';
import { mockCoreContext } from '@kbn/core-base-server-mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { ServiceStatusLevels, type ServiceStatus } from '@kbn/core-status-common';
import { opsConfig, PROFILING_DIR_MAX_LENGTH } from '../ops_config';
import { EventLoopWatchdog } from './event_loop_watchdog';
import {
  EVENT_LOOP_WATCHDOG_CONTEXT_SAMPLING_FEATURE_FLAG,
  EVENT_LOOP_WATCHDOG_FEATURE_FLAG,
  EVENT_LOOP_WATCHDOG_PROFILING_FEATURE_FLAGS,
  EVENT_LOOP_WATCHDOG_START_AFTER_FEATURE_FLAGS,
  EventLoopWatchdogService,
} from './event_loop_watchdog_service';
import type { ReadExecutionContext } from './execution_context_reader';
import { FLAG_RETRY_MS, RUNNING_FALLBACK_MS, RUNNING_GRACE_MS } from './constants';
import { resolveDiagnosticDir } from './resolve_diagnostic_dir';

jest.mock('./event_loop_watchdog');
jest.mock('./resolve_diagnostic_dir');

const EventLoopWatchdogMock = jest.mocked(EventLoopWatchdog);
const resolveDiagnosticDirMock = jest.mocked(resolveDiagnosticDir);

const available: ServiceStatus = { level: ServiceStatusLevels.available, summary: '' };
const degraded: ServiceStatus = { level: ServiceStatusLevels.degraded, summary: '' };
const BG_PROFILING_FLAG = 'core.eventLoopWatchdog.profiling.backgroundTasks.enabled';
const UI_PROFILING_FLAG = 'core.eventLoopWatchdog.profiling.ui.enabled';
const STARTING_START_AFTER_FLAG = 'core.eventLoopWatchdog.profiling.starting.startAfterMs';
const RUNNING_START_AFTER_FLAG = 'core.eventLoopWatchdog.profiling.running.startAfterMs';
const SAMPLING_FLAG = 'core.eventLoopWatchdog.executionContextSampling.enabled';
const readExecutionContext: ReadExecutionContext = () => ({ type: 'task manager' });

describe('EventLoopWatchdogService', () => {
  let overall$: BehaviorSubject<ServiceStatus>;
  let flag$: Subject<boolean>;
  let profilingFlags: Record<string, Subject<boolean>>;
  let getBooleanValue$: jest.Mock;
  let numberFlags: Record<string, Subject<number>>;
  let getNumberValue$: jest.Mock;
  let logger: ReturnType<typeof loggingSystemMock.create>;

  const watchdog = () => EventLoopWatchdogMock.mock.instances[0] as jest.Mocked<EventLoopWatchdog>;
  const params = () => EventLoopWatchdogMock.mock.calls[0][0];

  const setup = async (
    eventLoopWatchdog: Record<string, unknown> = {},
    nodeRoles: readonly string[] = ['background_tasks']
  ) => {
    const ops = opsConfig.schema.validate({ cGroupOverrides: {}, eventLoopWatchdog });
    const configService = configServiceMock.create();
    configService.atPath.mockImplementation((path) =>
      of(path === 'ops' ? ops : { root: { appenders: ['default'], level: 'info' } })
    );
    const service = new EventLoopWatchdogService(mockCoreContext.create({ logger, configService }));
    await service.setup({
      status: { overall$ },
      nodeRoles,
      serviceVersion: '9.3.0',
      readExecutionContext,
    });
    return service;
  };
  const start = async (
    eventLoopWatchdog: Record<string, unknown> = {},
    nodeRoles?: readonly string[]
  ) => {
    const service = await setup(eventLoopWatchdog, nodeRoles);
    service.start({ featureFlags: { getBooleanValue$, getNumberValue$ } });
    return service;
  };

  beforeEach(() => {
    jest.useFakeTimers();
    EventLoopWatchdogMock.mockClear();
    resolveDiagnosticDirMock.mockReset().mockReturnValue('/diag');
    overall$ = new BehaviorSubject(degraded);
    flag$ = new Subject();
    profilingFlags = {};
    numberFlags = {};
    getNumberValue$ = jest.fn((name: string) => (numberFlags[name] ??= new Subject()));
    getBooleanValue$ = jest.fn((name: string) =>
      name === EVENT_LOOP_WATCHDOG_FEATURE_FLAG ? flag$ : (profilingFlags[name] ??= new Subject())
    );
    logger = loggingSystemMock.create();
  });
  afterEach(() => jest.useRealTimers());

  // Like the real service, each subscription to a flag gets its own source.
  const freshSourcePerSubscription = () => {
    getNumberValue$.mockImplementation((name: string) =>
      defer(() => (numberFlags[name] = new Subject()))
    );
    getBooleanValue$.mockImplementation((name: string) =>
      name === EVENT_LOOP_WATCHDOG_FEATURE_FLAG
        ? flag$
        : defer(() => (profilingFlags[name] = new Subject()))
    );
  };

  describe('#setup()', () => {
    it('creates the watchdog from the config', async () => {
      await setup();
      expect(params()).toEqual({
        logger: expect.anything(),
        thresholdsMs: { starting: 200, running: 200 },
        logging: {
          context: 'metrics.event_loop_watchdog',
          level: 'info',
          format: 'text',
          service: { node: { roles: ['background_tasks'] }, version: '9.3.0', type: 'kibana' },
        },
        profiling: {
          startAfterMs: { starting: 30_000, running: 30_000 },
          maxDurationMs: { starting: 10_000, running: 10_000 },
          cooldownMs: { starting: 60_000, running: 60_000 },
          diagnosticDir: '/diag',
        },
        readExecutionContext,
      });
    });

    it('uses blockThreshold for both phases when startup.blockThreshold is unset', async () => {
      await setup({ blockThreshold: '500ms' });
      expect(params().thresholdsMs).toEqual({ starting: 500, running: 500 });
    });

    it('uses startup.blockThreshold for the starting phase when set', async () => {
      await setup({ blockThreshold: '500ms', startup: { blockThreshold: '2s' } });
      expect(params().thresholdsMs).toEqual({ starting: 2000, running: 500 });
    });

    it('uses the profiling settings for both phases when startup.profiling is unset', async () => {
      await setup({ profiling: { startAfter: '1m', maxDuration: '5s', cooldown: '10m' } });
      expect(params().profiling).toMatchObject({
        startAfterMs: { starting: 60_000, running: 60_000 },
        maxDurationMs: { starting: 5_000, running: 5_000 },
        cooldownMs: { starting: 600_000, running: 600_000 },
      });
    });

    it('falls back to each running profiling setting on its own', async () => {
      await setup({
        profiling: { startAfter: '1m' },
        startup: { profiling: { cooldown: '30s' } },
      });
      expect(params().profiling).toMatchObject({
        startAfterMs: { starting: 60_000, running: 60_000 },
        maxDurationMs: { starting: 10_000, running: 10_000 },
        cooldownMs: { starting: 30_000, running: 60_000 },
      });
    });

    it('uses profiling.dir when set', async () => {
      await setup({ profiling: { dir: '/configured' } });
      expect(params().profiling.diagnosticDir).toBe('/configured');
      expect(resolveDiagnosticDirMock).not.toHaveBeenCalled();
    });

    it('uses diagnostic directory when profiling.dir is not set', async () => {
      await setup();
      expect(params().profiling.diagnosticDir).toBe('/diag');
    });

    it('uses a diagnostic directory longer than PROFILING_DIR_MAX_LENGTH', async () => {
      const long = `/${'a'.repeat(PROFILING_DIR_MAX_LENGTH)}`;
      resolveDiagnosticDirMock.mockReturnValue(long);
      await setup();
      expect(params().profiling.diagnosticDir).toBe(long);
    });

    it('leaves the directory unset when neither diagnostic dir nor profiling.dir set', async () => {
      resolveDiagnosticDirMock.mockReturnValue(undefined);
      await setup();
      expect(params().profiling.diagnosticDir).toBeUndefined();
    });
  });

  describe('#start()', () => {
    it('throws before setup', () => {
      const service = new EventLoopWatchdogService(mockCoreContext.create({ logger }));
      expect(() => service.start({ featureFlags: { getBooleanValue$, getNumberValue$ } })).toThrow(
        'EventLoopWatchdogService#setup() must be called before #start()'
      );
    });

    it.each([false, true])('uses enabled: %s as the flag fallback', async (enabled) => {
      await start({ enabled });
      expect(getBooleanValue$).toHaveBeenCalledWith(EVENT_LOOP_WATCHDOG_FEATURE_FLAG, enabled);
    });

    it('starts and stops the watchdog with the flag', async () => {
      await start();
      flag$.next(true);
      expect(watchdog().start).toHaveBeenCalledTimes(1);
      flag$.next(false);
      await Promise.resolve();
      expect(watchdog().stop).toHaveBeenCalledTimes(1);
    });

    it('does not start the watchdog while the flag is off', async () => {
      await start();
      flag$.next(false);
      await Promise.resolve();
      expect(watchdog().start).not.toHaveBeenCalled();
    });

    it('ignores repeated flag values', async () => {
      await start();
      flag$.next(true);
      flag$.next(true);
      expect(watchdog().start).toHaveBeenCalledTimes(1);
    });

    it('waits for a stop to finish before starting again', async () => {
      await start();
      let finishStop!: () => void;
      watchdog().stop.mockImplementation(() => new Promise((resolve) => (finishStop = resolve)));
      flag$.next(true);
      flag$.next(false);
      flag$.next(true);
      await Promise.resolve();
      expect(watchdog().start).toHaveBeenCalledTimes(1);
      finishStop();
      await new Promise(jest.requireActual('timers').setImmediate);
      expect(watchdog().start).toHaveBeenCalledTimes(2);
    });

    it('logs a failed toggle and keeps following the flag', async () => {
      await start();
      watchdog().start.mockImplementationOnce(() => {
        throw new Error('boom');
      });
      flag$.next(true);
      await Promise.resolve();
      expect(logger.get().warn).toHaveBeenCalledWith(
        'Failed to toggle the event loop watchdog: boom'
      );
      expect(logger.get().debug).toHaveBeenCalledWith(
        expect.stringMatching(/^Failed to toggle the event loop watchdog: Error: boom\n\s+at /)
      );
      flag$.next(false);
      flag$.next(true);
      await new Promise(jest.requireActual('timers').setImmediate);
      expect(watchdog().start).toHaveBeenCalledTimes(2);
    });

    it('logs a flag error and stops the watchdog, without throwing', async () => {
      await start();
      flag$.next(true);
      expect(() => flag$.error(new Error('provider broke'))).not.toThrow();
      jest.runOnlyPendingTimers();
      expect(logger.get().error).toHaveBeenCalledWith(
        'Stopping the event loop watchdog: its feature flag failed: provider broke'
      );
      expect(logger.get().debug).toHaveBeenCalledWith(
        expect.stringMatching(/its feature flag failed: Error: provider broke\n\s+at /)
      );
      expect(watchdog().stop).toHaveBeenCalledTimes(1);
    });

    it('logs a status error without throwing, and still marks running after the fallback', async () => {
      await start();
      expect(() => overall$.error(new Error('status broke'))).not.toThrow();
      expect(logger.get().error).toHaveBeenCalledWith(
        "Event loop watchdog can't follow Kibana's status: status broke"
      );
      expect(logger.get().debug).toHaveBeenCalledWith(
        expect.stringMatching(/follow Kibana's status: Error: status broke\n\s+at /)
      );
      jest.advanceTimersByTime(RUNNING_FALLBACK_MS - 1);
      expect(watchdog().markRunning).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      expect(watchdog().markRunning).toHaveBeenCalledTimes(1);
    });

    it('counts the fallback from start, not setup', async () => {
      const service = await setup();
      jest.advanceTimersByTime(RUNNING_FALLBACK_MS);
      service.start({ featureFlags: { getBooleanValue$, getNumberValue$ } });
      jest.advanceTimersByTime(RUNNING_FALLBACK_MS - 1);
      expect(watchdog().markRunning).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      expect(watchdog().markRunning).toHaveBeenCalledTimes(1);
    });

    it('marks running 30s after the overall status is first available', async () => {
      await start();
      overall$.next(available);
      jest.advanceTimersByTime(RUNNING_GRACE_MS - 1);
      expect(watchdog().markRunning).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      expect(watchdog().markRunning).toHaveBeenCalledTimes(1);
    });

    it('marks running after the fallback when Kibana never becomes available', async () => {
      await start();
      jest.advanceTimersByTime(RUNNING_FALLBACK_MS - 1);
      expect(watchdog().markRunning).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      expect(watchdog().markRunning).toHaveBeenCalledTimes(1);
    });

    it('marks running only once', async () => {
      await start();
      overall$.next(available);
      jest.advanceTimersByTime(RUNNING_FALLBACK_MS * 2);
      overall$.next(degraded);
      overall$.next(available);
      jest.advanceTimersByTime(RUNNING_FALLBACK_MS);
      expect(watchdog().markRunning).toHaveBeenCalledTimes(1);
    });
  });

  describe('profiling flags', () => {
    it('names one flag per profiled role', () => {
      expect(EVENT_LOOP_WATCHDOG_PROFILING_FEATURE_FLAGS).toEqual({
        background_tasks: BG_PROFILING_FLAG,
        ui: UI_PROFILING_FLAG,
      });
    });

    it.each([
      [['background_tasks'], [BG_PROFILING_FLAG]],
      [['ui'], [UI_PROFILING_FLAG]],
      [
        ['background_tasks', 'ui'],
        [BG_PROFILING_FLAG, UI_PROFILING_FLAG],
      ],
      [['migrator'], []],
    ])('with roles %j, reads %j with a false fallback', async (roles, flags) => {
      await start({ enabled: true }, roles);
      const read = getBooleanValue$.mock.calls.filter(([name]) =>
        String(name).startsWith('core.eventLoopWatchdog.profiling.')
      );
      expect(read).toEqual(flags.map((flag) => [flag, false]));
    });

    it.each([
      ['background_tasks', BG_PROFILING_FLAG],
      ['ui', UI_PROFILING_FLAG],
    ])('turns profiling on and off with the %s flag', async (role, flag) => {
      await start({}, [role]);
      profilingFlags[flag].next(false);
      profilingFlags[flag].next(true);
      expect(watchdog().setProfiling).toHaveBeenLastCalledWith(true);
      profilingFlags[flag].next(false);
      expect(watchdog().setProfiling).toHaveBeenLastCalledWith(false);
    });

    it('does nothing while the profiling flags have never been on', async () => {
      await start({}, ['background_tasks', 'ui']);
      profilingFlags[BG_PROFILING_FLAG].next(false);
      profilingFlags[UI_PROFILING_FLAG].next(false);
      profilingFlags[UI_PROFILING_FLAG].next(false);
      expect(watchdog().setProfiling).not.toHaveBeenCalled();
    });

    it("profiles when any of the node's role flags are on", async () => {
      await start({}, ['background_tasks', 'ui']);
      profilingFlags[BG_PROFILING_FLAG].next(false);
      profilingFlags[UI_PROFILING_FLAG].next(false);
      profilingFlags[UI_PROFILING_FLAG].next(true);
      expect(watchdog().setProfiling).toHaveBeenLastCalledWith(true);
      profilingFlags[BG_PROFILING_FLAG].next(true);
      profilingFlags[UI_PROFILING_FLAG].next(false);
      expect(watchdog().setProfiling).toHaveBeenLastCalledWith(true);
      profilingFlags[BG_PROFILING_FLAG].next(false);
      expect(watchdog().setProfiling).toHaveBeenLastCalledWith(false);
    });

    it("doesn't profile a node without a matching role flag", async () => {
      await start({}, ['migrator']);
      flag$.next(true);
      expect(watchdog().setProfiling).not.toHaveBeenCalled();
    });

    it('only updates profiling when the combined state changes', async () => {
      await start({}, ['background_tasks', 'ui']);
      profilingFlags[BG_PROFILING_FLAG].next(true);
      profilingFlags[UI_PROFILING_FLAG].next(false);
      profilingFlags[UI_PROFILING_FLAG].next(true);
      profilingFlags[BG_PROFILING_FLAG].next(false);
      expect(watchdog().setProfiling).toHaveBeenCalledTimes(1);
    });

    it.each(['before', 'after'])(
      'applies profiling when its flag arrives %s the watchdog flag',
      async (order) => {
        await start();
        const enableProfiling = () => profilingFlags[BG_PROFILING_FLAG].next(true);
        if (order === 'before') {
          enableProfiling();
        }
        flag$.next(true);
        if (order === 'after') {
          enableProfiling();
        }
        expect(watchdog().start).toHaveBeenCalledTimes(1);
        expect(watchdog().setProfiling).toHaveBeenLastCalledWith(true);
      }
    );

    it('toggles profiling without restarting the watchdog', async () => {
      await start();
      flag$.next(true);
      profilingFlags[BG_PROFILING_FLAG].next(true);
      profilingFlags[BG_PROFILING_FLAG].next(false);
      profilingFlags[BG_PROFILING_FLAG].next(true);
      await Promise.resolve();
      expect(watchdog().start).toHaveBeenCalledTimes(1);
      expect(watchdog().stop).not.toHaveBeenCalled();
    });

    it("treats a failed profiling flag as off and keeps following the node's other flag", async () => {
      await start({}, ['background_tasks', 'ui']);
      flag$.next(true);
      profilingFlags[BG_PROFILING_FLAG].next(true);
      profilingFlags[UI_PROFILING_FLAG].next(false);
      expect(() =>
        profilingFlags[BG_PROFILING_FLAG].error(new Error('provider failed'))
      ).not.toThrow();
      expect(logger.get().error).toHaveBeenCalledWith(
        `Profiling flag ${BG_PROFILING_FLAG} failed, treating it as off: provider failed`
      );
      expect(logger.get().debug).toHaveBeenCalledWith(
        expect.stringMatching(/treating it as off: Error: provider failed\n\s+at /)
      );
      expect(watchdog().setProfiling).toHaveBeenLastCalledWith(false);
      profilingFlags[UI_PROFILING_FLAG].next(true);
      expect(watchdog().setProfiling).toHaveBeenLastCalledWith(true);
      expect(watchdog().stop).not.toHaveBeenCalled();
    });

    it('follows a failed profiling flag again after a delay', async () => {
      freshSourcePerSubscription();
      await start();
      profilingFlags[BG_PROFILING_FLAG].next(true);
      profilingFlags[BG_PROFILING_FLAG].error(new Error('provider failed'));
      expect(watchdog().setProfiling).toHaveBeenLastCalledWith(false);

      jest.advanceTimersByTime(FLAG_RETRY_MS);
      profilingFlags[BG_PROFILING_FLAG].next(true);
      expect(watchdog().setProfiling).toHaveBeenLastCalledWith(true);
    });
  });

  describe('startAfter flags', () => {
    const setFlags = (starting: number, running: number) => {
      numberFlags[STARTING_START_AFTER_FLAG].next(starting);
      numberFlags[RUNNING_START_AFTER_FLAG].next(running);
    };
    const messages = (level: 'info' | 'warn' | 'error'): string[] =>
      loggingSystemMock.collect(logger)[level].map(([message]) => String(message));
    const infoLines = () => messages('info');

    it('names one flag per phase', () => {
      expect(EVENT_LOOP_WATCHDOG_START_AFTER_FEATURE_FLAGS).toEqual({
        starting: STARTING_START_AFTER_FLAG,
        running: RUNNING_START_AFTER_FLAG,
      });
    });

    it('reads both flags with -1 as the fallback', async () => {
      await start();
      expect(getNumberValue$.mock.calls).toEqual([
        [STARTING_START_AFTER_FLAG, -1],
        [RUNNING_START_AFTER_FLAG, -1],
      ]);
    });

    it.each([
      [
        'starting',
        STARTING_START_AFTER_FLAG,
        { starting: 5_000, running: 10_000 },
        'starting 5000ms (flag), running 10000ms (config)',
      ],
      [
        'running',
        RUNNING_START_AFTER_FLAG,
        { starting: 10_000, running: 5_000 },
        'starting 10000ms (config), running 5000ms (flag)',
      ],
    ])(
      'applies the %s flag before the other flag has a value (flag not loaded yet)',
      async (_, flag, applied, logged) => {
        await start({ profiling: { startAfter: '10s' } });
        numberFlags[flag].next(5_000);
        expect(watchdog().setStartAfter).toHaveBeenCalledWith(applied);
        expect(infoLines()).toContain(`Event loop watchdog profiling startAfter: ${logged}`);
      }
    );

    it('uses each flag value for its phase', async () => {
      await start({ profiling: { startAfter: '10s' } });
      setFlags(5_000, 1_000);
      expect(watchdog().setStartAfter).toHaveBeenCalledWith({ starting: 5_000, running: 1_000 });
      expect(infoLines()).toContain(
        'Event loop watchdog profiling startAfter: starting 5000ms (flag), running 1000ms (flag)'
      );
    });

    it('uses the config value for a phase whose flag is missing (-1)', async () => {
      await start({ profiling: { startAfter: '10s' } });
      setFlags(-1, 1_000);
      expect(watchdog().setStartAfter).toHaveBeenCalledWith({ starting: 10_000, running: 1_000 });
      expect(infoLines()).toContain(
        'Event loop watchdog profiling startAfter: starting 10000ms (config), running 1000ms (flag)'
      );
    });

    it('applies nothing while both flags are missing', async () => {
      await start({ profiling: { startAfter: '10s' } });
      setFlags(-1, -1);
      expect(watchdog().setStartAfter).not.toHaveBeenCalled();
    });

    it.each([
      [
        'an invalid value',
        'warn' as const,
        (flag: Subject<number>) => flag.next(1),
        `Ignoring invalid value 1 of feature flag ${STARTING_START_AFTER_FLAG}, using the config value 10000ms`,
      ],
      [
        'failed',
        'error' as const,
        (flag: Subject<number>) => flag.error(new Error('boom')),
        `startAfter flag ${STARTING_START_AFTER_FLAG} failed, using the config value: boom`,
      ],
    ])(
      'applies nothing when one flag has %s and the other has no value',
      async (_, level, act, message) => {
        await start({ profiling: { startAfter: '10s' } });
        act(numberFlags[STARTING_START_AFTER_FLAG]);
        expect(messages(level)).toContain(message);
        expect(watchdog().setStartAfter).not.toHaveBeenCalled();
      }
    );

    it.each([
      ['below the minimum', 499, '499'],
      ['above the maximum', 240_001, '240001'],
      ['not a whole number', 1_000.5, '1000.5'],
      ['zero', 0, '0'],
      ['negative', -5, '-5'],
      ['infinite', Infinity, 'Infinity'],
    ])('uses the config value and warns when the flag value is %s', async (_, value, shown) => {
      await start({ profiling: { startAfter: '10s' } });
      setFlags(value, 1_000);
      expect(watchdog().setStartAfter).toHaveBeenCalledWith({ starting: 10_000, running: 1_000 });
      expect(messages('warn')).toContain(
        `Ignoring invalid value ${shown} of feature flag ${STARTING_START_AFTER_FLAG}, using the config value 10000ms`
      );
    });

    it('accepts the bounds', async () => {
      await start();
      setFlags(500, 240_000);
      expect(watchdog().setStartAfter).toHaveBeenCalledWith({ starting: 500, running: 240_000 });
    });

    it('uses the config value for a phase whose flag fails', async () => {
      await start({ profiling: { startAfter: '10s' } });
      numberFlags[STARTING_START_AFTER_FLAG].error(new Error('boom'));
      numberFlags[RUNNING_START_AFTER_FLAG].next(1_000);
      expect(watchdog().setStartAfter).toHaveBeenCalledWith({ starting: 10_000, running: 1_000 });
      expect(messages('error')).toContain(
        `startAfter flag ${STARTING_START_AFTER_FLAG} failed, using the config value: boom`
      );
    });

    it('follows a failed flag again after a delay, each time it fails', async () => {
      freshSourcePerSubscription();
      await start({ profiling: { startAfter: '10s' } });
      numberFlags[STARTING_START_AFTER_FLAG].error(new Error('boom'));
      jest.advanceTimersByTime(FLAG_RETRY_MS - 1);
      numberFlags[STARTING_START_AFTER_FLAG].next(5_000);
      expect(watchdog().setStartAfter).not.toHaveBeenCalled();

      jest.advanceTimersByTime(1);
      numberFlags[STARTING_START_AFTER_FLAG].next(5_000);
      expect(watchdog().setStartAfter).toHaveBeenLastCalledWith({
        starting: 5_000,
        running: 10_000,
      });

      numberFlags[STARTING_START_AFTER_FLAG].error(new Error('boom again'));
      expect(watchdog().setStartAfter).toHaveBeenLastCalledWith({
        starting: 10_000,
        running: 10_000,
      });
      jest.advanceTimersByTime(FLAG_RETRY_MS);
      numberFlags[STARTING_START_AFTER_FLAG].next(3_000);
      expect(watchdog().setStartAfter).toHaveBeenLastCalledWith({
        starting: 3_000,
        running: 10_000,
      });
      expect(messages('error')).toContain(
        `startAfter flag ${STARTING_START_AFTER_FLAG} failed, using the config value: boom again`
      );
    });

    it("doesn't nest a retry inside the last one, however often the flag fails", async () => {
      // Each nested retry adds frames to the call stack that delivers a value.
      const { stackTraceLimit } = Error;
      Error.stackTraceLimit = Infinity;
      try {
        freshSourcePerSubscription();
        const depths: number[] = [];
        await start({ profiling: { startAfter: '10s' } });
        watchdog().setStartAfter.mockImplementation(() => {
          depths.push(String(new Error().stack).split('\n').length);
        });
        const failThenApply = (value: number) => {
          numberFlags[STARTING_START_AFTER_FLAG].error(new Error('boom'));
          jest.advanceTimersByTime(FLAG_RETRY_MS);
          numberFlags[STARTING_START_AFTER_FLAG].next(value);
        };

        failThenApply(5_000);
        const depthAfterOneFailure = depths[depths.length - 1];
        for (let failures = 2; failures <= 50; failures++) {
          failThenApply(failures % 2 ? 5_000 : 3_000);
        }

        expect(watchdog().setStartAfter).toHaveBeenLastCalledWith({
          starting: 3_000,
          running: 10_000,
        });
        expect(depths[depths.length - 1]).toBeLessThanOrEqual(depthAfterOneFailure);
      } finally {
        Error.stackTraceLimit = stackTraceLimit;
      }
    });

    it('updates the watchdog live when a flag changes, once per change', async () => {
      await start({ profiling: { startAfter: '10s' } });
      setFlags(5_000, 3_000);
      numberFlags[RUNNING_START_AFTER_FLAG].next(3_000);
      numberFlags[RUNNING_START_AFTER_FLAG].next(2_000);
      numberFlags[STARTING_START_AFTER_FLAG].next(-1);
      numberFlags[RUNNING_START_AFTER_FLAG].next(-1);
      expect(watchdog().setStartAfter.mock.calls).toEqual([
        [{ starting: 5_000, running: 10_000 }],
        [{ starting: 5_000, running: 3_000 }],
        [{ starting: 5_000, running: 2_000 }],
        [{ starting: 10_000, running: 2_000 }],
        [{ starting: 10_000, running: 10_000 }],
      ]);
      expect(
        infoLines().filter((line) => line.startsWith('Event loop watchdog profiling startAfter'))
      ).toHaveLength(5);
    });

    it('warns once for an invalid value evaluated again', async () => {
      await start();
      setFlags(1, 1_000);
      numberFlags[STARTING_START_AFTER_FLAG].next(1);
      expect(messages('warn')).toHaveLength(1);
    });

    it.each([['ui'], ['background_tasks']])('reads the flags on a %s node', async (role) => {
      await start({}, [role]);
      expect(getNumberValue$).toHaveBeenCalledTimes(2);
    });

    it("doesn't read the flags on a node without a profiling role", async () => {
      await start({}, ['migrator']);
      expect(getNumberValue$).not.toHaveBeenCalled();
    });

    it('stops following the flags on stop', async () => {
      const service = await start();
      await service.stop();
      expect(numberFlags[STARTING_START_AFTER_FLAG].observed).toBe(false);
      expect(numberFlags[RUNNING_START_AFTER_FLAG].observed).toBe(false);
    });
  });

  describe('execution context sampling flag', () => {
    const samplingFlag = () => profilingFlags[SAMPLING_FLAG];

    it('reads the flag with a false fallback', async () => {
      await start({ enabled: true });
      expect(EVENT_LOOP_WATCHDOG_CONTEXT_SAMPLING_FEATURE_FLAG).toBe(SAMPLING_FLAG);
      expect(getBooleanValue$).toHaveBeenCalledWith(SAMPLING_FLAG, false);
    });

    it('turns sampling on and off with the flag', async () => {
      await start();
      samplingFlag().next(false);
      expect(watchdog().setContextSampling).not.toHaveBeenCalled();
      samplingFlag().next(true);
      samplingFlag().next(true);
      expect(watchdog().setContextSampling.mock.calls).toEqual([[true]]);
      samplingFlag().next(false);
      expect(watchdog().setContextSampling).toHaveBeenLastCalledWith(false);
    });

    it.each([
      ['serves the UI as well', ['background_tasks', 'ui']],
      ['only serves the UI', ['ui']],
      ['only migrates', ['migrator']],
    ])("doesn't follow the flag on a node that %s", async (_, nodeRoles) => {
      await start({}, nodeRoles);
      expect(getBooleanValue$).not.toHaveBeenCalledWith(SAMPLING_FLAG, expect.anything());
      flag$.next(true);
      expect(watchdog().start).toHaveBeenCalledTimes(1);
      expect(watchdog().setContextSampling).not.toHaveBeenCalled();
    });

    it('is separate from the profiling flags', async () => {
      await start();
      profilingFlags[BG_PROFILING_FLAG].next(true);
      expect(watchdog().setContextSampling).not.toHaveBeenCalled();
      samplingFlag().next(true);
      expect(watchdog().setProfiling).toHaveBeenCalledTimes(1);
    });

    it.each(['before', 'after'])(
      'applies sampling when its flag arrives %s the watchdog flag',
      async (order) => {
        await start();
        if (order === 'before') {
          samplingFlag().next(true);
        }
        flag$.next(true);
        if (order === 'after') {
          samplingFlag().next(true);
        }
        expect(watchdog().start).toHaveBeenCalledTimes(1);
        expect(watchdog().setContextSampling).toHaveBeenLastCalledWith(true);
      }
    );

    it('toggles sampling without restarting the watchdog', async () => {
      await start();
      flag$.next(true);
      samplingFlag().next(true);
      samplingFlag().next(false);
      samplingFlag().next(true);
      await Promise.resolve();
      expect(watchdog().start).toHaveBeenCalledTimes(1);
      expect(watchdog().stop).not.toHaveBeenCalled();
    });

    it('treats a failed flag as off', async () => {
      await start();
      flag$.next(true);
      samplingFlag().next(true);
      expect(() => samplingFlag().error(new Error('provider failed'))).not.toThrow();
      expect(logger.get().error).toHaveBeenCalledWith(
        `Sampling flag ${SAMPLING_FLAG} failed, treating it as off: provider failed`
      );
      expect(watchdog().setContextSampling).toHaveBeenLastCalledWith(false);
      expect(watchdog().stop).not.toHaveBeenCalled();
    });

    it('follows a failed flag again after a delay', async () => {
      freshSourcePerSubscription();
      await start();
      samplingFlag().next(true);
      samplingFlag().error(new Error('provider failed'));
      expect(watchdog().setContextSampling).toHaveBeenLastCalledWith(false);

      jest.advanceTimersByTime(FLAG_RETRY_MS);
      samplingFlag().next(true);
      expect(watchdog().setContextSampling).toHaveBeenLastCalledWith(true);
    });
  });

  describe('#stop()', () => {
    it('stops following the flag and the status, and stops the watchdog', async () => {
      const service = await start();
      await service.stop();
      expect(watchdog().stop).toHaveBeenCalledTimes(1);
      flag$.next(true);
      profilingFlags[BG_PROFILING_FLAG].next(true);
      profilingFlags[SAMPLING_FLAG].next(true);
      expect(watchdog().setProfiling).not.toHaveBeenCalled();
      expect(watchdog().setContextSampling).not.toHaveBeenCalled();
      overall$.next(available);
      jest.advanceTimersByTime(RUNNING_FALLBACK_MS);
      expect(watchdog().start).not.toHaveBeenCalled();
      expect(watchdog().markRunning).not.toHaveBeenCalled();
    });

    it('resolves before setup', async () => {
      const service = new EventLoopWatchdogService(mockCoreContext.create({ logger }));
      await expect(service.stop()).resolves.toBeUndefined();
    });
  });
});
