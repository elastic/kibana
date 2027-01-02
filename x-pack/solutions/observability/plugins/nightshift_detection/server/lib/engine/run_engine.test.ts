/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import type { AvailabilityUnavailableReason } from '../../../common/tick';
import { DetectionStateClient } from '../state/detection_state_client';
import { StrategyCatalog } from '../strategies/strategy_catalog';
import type { DetectionStrategy } from '../strategies/detection_strategy';
import { InMemoryActivityLog } from '../../test_utils/in_memory_activity_log';
import { createInMemoryTickTriage } from '../../test_utils/in_memory_tick_triage';
import type { ScheduledTriage } from '../triage/scheduled_triage';
import { InMemorySignalStore } from '../../test_utils/in_memory_signal_store';
import { InMemorySavedObjectsRepository } from '../../test_utils/in_memory_saved_objects_repository';
import { createTestStrategy, TEST_STRATEGY_ID } from '../../test_utils/test_strategy';
import type { RunSummary } from '../../../common/run_summary';
import type { ManagedRuleReader } from '../rules/managed_rule_reader';
import type { RuleEventsWriter } from '../rules/rule_events_writer';
import { EngineRunner, RUN_BUDGET_MS } from './run_engine';
import type { SpaceRunLock } from './space_run_lock';
import { MINUTE_MS } from '../../../common/time';

const SPACE_ID = 'default';
const NOW = Date.UTC(2026, 10, 13, 12, 0);

function createStateClient() {
  return new DetectionStateClient(new InMemorySavedObjectsRepository().asRepository());
}

/** A run lock that lets one run per space in, like the real one, without Elasticsearch. */
function createSpaceRunLock() {
  const held = new Set<string>();
  const lock: Pick<SpaceRunLock, 'run'> = {
    run: async ({ spaceId, callback }) => {
      if (held.has(spaceId)) {
        return { ran: false };
      }
      held.add(spaceId);
      try {
        return { ran: true, result: await callback() };
      } finally {
        held.delete(spaceId);
      }
    },
  };

  return { lock, held };
}

function createRunner({
  strategies = [createTestStrategy()],
  unavailableReason,
  availability = { getUnavailableReason: async () => unavailableReason },
  state = createStateClient(),
  signals = new InMemorySignalStore(),
  triage = createInMemoryTickTriage({ store: signals }),
  lock = createSpaceRunLock().lock,
  activity = new InMemoryActivityLog(),
  logger = loggingSystemMock.createLogger(),
}: {
  strategies?: DetectionStrategy[];
  unavailableReason?: AvailabilityUnavailableReason;
  availability?: ConstructorParameters<typeof EngineRunner>[1];
  state?: DetectionStateClient;
  signals?: InMemorySignalStore;
  triage?: Pick<ScheduledTriage, 'enqueue' | 'run'>;
  lock?: Pick<SpaceRunLock, 'run'>;
  activity?: InMemoryActivityLog;
  logger?: ReturnType<typeof loggingSystemMock.createLogger>;
} = {}) {
  const summaries: RunSummary[] = [];
  const runner = new EngineRunner(
    { spaceId: SPACE_ID, runId: 'run-1', scheduledMinute: NOW },
    availability,
    new StrategyCatalog(strategies),
    state,
    lock,
    signals,
    { list: async () => [] },
    elasticsearchServiceMock.createElasticsearchClient(),
    { listQueries: async () => [], listFeatures: async () => [] },
    {
      listManaged: async () => [],
      queryRuleEvents: async () => [],
    } as unknown as ManagedRuleReader,
    { write: async () => {} } as unknown as RuleEventsWriter,
    activity,
    { write: async (summary: RunSummary) => void summaries.push(summary) },
    triage,
    logger,
    undefined
  );

  return { runner, state, signals, activity, summaries };
}

function createFailingStrategy(): DetectionStrategy {
  const { descriptor } = createTestStrategy();

  return {
    descriptor: { ...descriptor, id: 'failing_strategy' },
    generator: {
      generate: async () => {
        throw new Error('the query failed');
      },
    },
  };
}

describe('EngineRunner', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('writes the signals of a due strategy and moves its generator state', async () => {
    const { runner, state, signals, activity, summaries } = createRunner();

    const result = await runner.run({ now: NOW });

    expect(activity.recorded).toEqual([
      expect.objectContaining({ step: 'generate', action: 'covered', count: 2 }),
      expect.objectContaining({ step: 'write', action: 'queued', count: 2 }),
    ]);

    expect(result).toMatchObject({
      status: 'completed',
      strategies: [{ id: TEST_STRATEGY_ID, signals: 2, breached: 1 }],
    });
    expect(summaries).toEqual([
      expect.objectContaining({
        run_id: 'run-1',
        status: 'ok',
        strategies: [expect.objectContaining({ id: TEST_STRATEGY_ID, signals: 2, breached: 1 })],
      }),
    ]);
    expect(signals.written).toHaveLength(2);
    expect(
      (
        await state.readEnqueueCheckpoints({ spaceId: SPACE_ID, strategyIds: [TEST_STRATEGY_ID] })
      ).get(TEST_STRATEGY_ID)
    ).toBe(NOW);
  });

  it('keeps the generator state of a failing generator and still runs the others', async () => {
    const { runner, state, signals } = createRunner({
      strategies: [createFailingStrategy(), createTestStrategy()],
    });

    const result = await runner.run({ now: NOW });

    expect(result).toMatchObject({
      status: 'completed',
      strategies: [
        { id: 'failing_strategy', signals: 0, error: 'the query failed' },
        { id: TEST_STRATEGY_ID, signals: 2 },
      ],
    });
    expect(signals.written).toHaveLength(2);
    const processedUntil = await state.readEnqueueCheckpoints({
      spaceId: SPACE_ID,
      strategyIds: ['failing_strategy', TEST_STRATEGY_ID],
    });
    expect([...processedUntil.keys()]).toEqual([TEST_STRATEGY_ID]);
  });

  it('keeps the generator state when the queue rejects a signal', async () => {
    const logger = loggingSystemMock.createLogger();
    const { runner, state, activity } = createRunner({
      triage: createInMemoryTickTriage({
        store: new InMemorySignalStore(),
        rejects: (signal) => signal.status === 'recovered',
      }),
      logger,
    });

    const result = await runner.run({ now: NOW });

    expect(activity.recorded.at(-1)).toMatchObject({ step: 'write', action: 'failed' });
    // The reason reaches the server log with the run id, not the notes readers see.
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringMatching(/run run-1: test-series-recovered: rejected by the test/)
    );
    expect(result.strategies[0].notes.join()).not.toContain('rejected by the test');

    expect(result).toMatchObject({
      strategies: [{ id: TEST_STRATEGY_ID, signals: 1, breached: 1, error: expect.any(String) }],
    });
    expect(
      await state.readEnqueueCheckpoints({ spaceId: SPACE_ID, strategyIds: [TEST_STRATEGY_ID] })
    ).toEqual(new Map());
  });

  it('records the minutes a skipped backlog jumps over and the readings that do not fit a signal', async () => {
    const state = createStateClient();
    await state.advanceGeneratorState({
      spaceId: SPACE_ID,
      strategyId: TEST_STRATEGY_ID,
      processedUntil: NOW - 30 * MINUTE_MS,
    });
    const { descriptor, generator } = createTestStrategy();
    const withMalformedReading: DetectionStrategy = {
      descriptor,
      generator: {
        generate: async (context) => {
          const { readings, ...rest } = await generator.generate(context);
          return {
            ...rest,
            readings: [readings[0], { ...readings[1], status: 'unknown' } as never],
          };
        },
      },
    };
    const { runner, activity } = createRunner({ strategies: [withMalformedReading], state });

    await runner.run({ now: NOW, skipBacklog: true });

    expect(activity.recorded).toEqual([
      expect.objectContaining({ step: 'generate', action: 'backlog_skipped', count: 29 }),
      expect.objectContaining({ step: 'generate', action: 'covered', count: 2 }),
      expect.objectContaining({ step: 'write', action: 'dropped', count: 1 }),
      expect.objectContaining({ step: 'write', action: 'queued', count: 1 }),
    ]);
  });

  it('records the stored signals, then a checkpoint failure, when the state cannot advance', async () => {
    const state = createStateClient();
    jest.spyOn(state, 'advanceEnqueueCheckpoint').mockRejectedValue(new Error('version conflict'));
    const { runner, activity } = createRunner({ state });

    await runner.run({ now: NOW });

    expect(activity.recorded.slice(-2)).toMatchObject([
      { step: 'write', action: 'queued', count: 2 },
      {
        step: 'write',
        action: 'failed',
        message: expect.stringContaining('could not save where the window ended: version conflict'),
      },
    ]);
  });

  it('keeps the generator state when the run ends while its signals are being stored', async () => {
    const signals = new InMemorySignalStore();
    const controller = new AbortController();
    const triage = createInMemoryTickTriage({
      store: signals,
      onEnqueue: () => controller.abort('the run ended'),
    });
    const { runner, state, activity, summaries } = createRunner({ signals, triage });

    const result = await runner.run({ now: NOW, abortSignal: controller.signal });

    expect(result).toMatchObject({
      strategies: [{ id: TEST_STRATEGY_ID, error: expect.stringContaining('run ended') }],
    });
    // The caller's cancellation stopped the strategy, so the run reads aborted, not failed.
    expect(summaries).toEqual([expect.objectContaining({ status: 'aborted' })]);
    // The signals went in, so the log must not call it a failed write.
    expect(activity.recorded.at(-1)).toMatchObject({
      action: 'failed',
      message: expect.stringContaining('Queued 2 signal(s)'),
    });
    expect(
      await state.readEnqueueCheckpoints({ spaceId: SPACE_ID, strategyIds: [TEST_STRATEGY_ID] })
    ).toEqual(new Map());
  });

  it('reports busy and writes nothing while another run holds the space', async () => {
    const { lock, held } = createSpaceRunLock();
    held.add(SPACE_ID);
    const { runner, signals, summaries } = createRunner({ lock });

    const result = await runner.run({ now: NOW + MINUTE_MS });

    expect(result).toMatchObject({ status: 'busy', strategies: [] });
    expect(signals.written).toHaveLength(0);
    // Summarized, so a skipped minute reads as busy rather than as a gap.
    expect(summaries).toEqual([expect.objectContaining({ status: 'busy', strategies: [] })]);
  });

  it('releases the space when the run is aborted', async () => {
    let generatorStarted: () => void = () => {};
    const started = new Promise<void>((resolve) => {
      generatorStarted = resolve;
    });
    const waitsForAbort: DetectionStrategy = {
      descriptor: { ...createTestStrategy().descriptor, id: 'waits_for_abort' },
      generator: {
        generate: ({ abortSignal }) =>
          new Promise((_resolve, reject) => {
            abortSignal.addEventListener('abort', () => reject(new Error('aborted')));
            generatorStarted();
          }),
      },
    };
    const { lock, held } = createSpaceRunLock();
    const { runner, activity, summaries } = createRunner({ strategies: [waitsForAbort], lock });
    const controller = new AbortController();

    const running = runner.run({ now: NOW, abortSignal: controller.signal });
    // Abort while the generator is running, as when the request goes away mid-tick.
    await started;
    controller.abort('the request went away');
    const result = await running;

    expect(result).toMatchObject({
      strategies: [{ id: 'waits_for_abort', error: 'aborted' }],
    });
    expect(held.has(SPACE_ID)).toBe(false);
    expect(activity.recorded).toEqual([
      expect.objectContaining({ step: 'generate', action: 'aborted', strategy: 'waits_for_abort' }),
    ]);
    expect(summaries).toEqual([expect.objectContaining({ status: 'aborted' })]);
  });

  it('keeps a run failed when the caller leaves and the checkpoint write then fails', async () => {
    const state = createStateClient();
    const controller = new AbortController();
    jest.spyOn(state, 'advanceEnqueueCheckpoint').mockImplementation(async () => {
      controller.abort('the request went away');
      throw new Error('version conflict');
    });
    const { runner, summaries } = createRunner({ state });

    await runner.run({ now: NOW, abortSignal: controller.signal });

    expect(summaries).toEqual([expect.objectContaining({ status: 'failed' })]);
  });

  it('writes a failed summary when the run throws', async () => {
    const state = createStateClient();
    jest.spyOn(state, 'readEnqueueCheckpoints').mockRejectedValue(new Error('state unreadable'));
    const { runner, summaries } = createRunner({ state });

    await expect(runner.run({ now: NOW })).rejects.toThrow('state unreadable');

    expect(summaries).toEqual([
      expect.objectContaining({ status: 'failed', error: 'state unreadable', strategies: [] }),
    ]);
  });

  it('writes a failed summary when the availability check throws', async () => {
    const { runner, summaries } = createRunner({
      availability: {
        getUnavailableReason: async () => {
          throw new Error('license unreadable');
        },
      },
    });

    await expect(runner.run({ now: NOW })).rejects.toThrow('license unreadable');

    expect(summaries).toEqual([
      expect.objectContaining({ status: 'failed', error: 'license unreadable', strategies: [] }),
    ]);
  });

  it('stores nothing from a run aborted before it starts, even from a generator that returns at once', async () => {
    const { runner, state, signals } = createRunner();
    const controller = new AbortController();
    controller.abort('the request went away');

    const result = await runner.run({ now: NOW, abortSignal: controller.signal });

    expect(result).toMatchObject({
      strategies: [{ id: TEST_STRATEGY_ID, signals: 0, error: 'the request went away' }],
    });
    expect(signals.written).toHaveLength(0);
    expect(
      await state.readEnqueueCheckpoints({ spaceId: SPACE_ID, strategyIds: [TEST_STRATEGY_ID] })
    ).toEqual(new Map());
  });

  it('stops a generator that ignores its signal once the run budget is spent', async () => {
    jest.useFakeTimers();
    let generatorStarted: () => void = () => {};
    const started = new Promise<void>((resolve) => {
      generatorStarted = resolve;
    });
    const ignoresAbort: DetectionStrategy = {
      descriptor: { ...createTestStrategy().descriptor, id: 'ignores_abort' },
      generator: {
        generate: () => {
          generatorStarted();
          return new Promise(() => {});
        },
      },
    };
    const { lock, held } = createSpaceRunLock();
    const { runner, state } = createRunner({ strategies: [ignoresAbort], lock });

    const running = runner.run({ now: NOW });
    await started;
    await jest.advanceTimersByTimeAsync(RUN_BUDGET_MS);
    const result = await running;

    expect(result).toMatchObject({
      status: 'completed',
      strategies: [{ id: 'ignores_abort', error: 'the run budget is spent' }],
    });
    expect(
      await state.readEnqueueCheckpoints({ spaceId: SPACE_ID, strategyIds: ['ignores_abort'] })
    ).toEqual(new Map());
    expect(held.has(SPACE_ID)).toBe(false);
  });

  it('takes no run lock while the engine is unavailable', async () => {
    const { lock } = createSpaceRunLock();
    const run = jest.spyOn(lock, 'run');
    const { runner, summaries } = createRunner({ unavailableReason: 'license', lock });

    const result = await runner.run({ now: NOW });

    expect(result).toMatchObject({ status: 'unavailable', reason: 'license', strategies: [] });
    expect(run).not.toHaveBeenCalled();
    // Nothing is written while the engine is off.
    expect(summaries).toEqual([]);
  });
});
