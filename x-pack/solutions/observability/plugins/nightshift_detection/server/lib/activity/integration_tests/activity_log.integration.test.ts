/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createRootWithCorePlugins,
  createTestServers,
  type TestElasticsearchUtils,
} from '@kbn/core-test-helpers-kbn-server';
import type { DataStreamsStart } from '@kbn/core-data-streams-server';
import type { ElasticsearchClient } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { ActivityEntry } from '../../../../common/activity';
import type { RunSummary } from '../../../../common/run_summary';
import { EngineRunner } from '../../engine/run_engine';
import type { ManagedRuleReader } from '../../rules/managed_rule_reader';
import type { RuleEventsWriter } from '../../rules/rule_events_writer';
import { runSummariesDataStream } from '../../runs/run_summaries_data_stream';
import { RunSummaryStore } from '../../runs/run_summary_store';
import { DetectionStateClient } from '../../state/detection_state_client';
import { StrategyCatalog } from '../../strategies/strategy_catalog';
import { InMemorySavedObjectsRepository } from '../../../test_utils/in_memory_saved_objects_repository';
import { createInMemoryTickTriage } from '../../../test_utils/in_memory_tick_triage';
import { InMemorySignalStore } from '../../../test_utils/in_memory_signal_store';
import { createTestStrategy, TEST_STRATEGY_ID } from '../../../test_utils/test_strategy';
import { activityDataStream } from '../activity_data_stream';
import { DataStreamActivityLog } from '../activity_log';

const SPACE_ID = 'default';
const OTHER_SPACE_ID = 'other';
const NOW = Date.UTC(2026, 10, 26, 12, 0);

// Runs a tick against Core's real data stream, so it proves the strict mapping takes every entry
// the run records (a refused entry is only logged) and that a run reads back in its recorded order.
describe('Activity log of a tick', () => {
  jest.setTimeout(10 * 60 * 1000);

  let esServer: TestElasticsearchUtils;
  let root: ReturnType<typeof createRootWithCorePlugins>;
  let dataStreams: DataStreamsStart;
  let esClient: ElasticsearchClient;
  let firstRunLogger: ReturnType<typeof loggingSystemMock.createLogger>;

  beforeAll(async () => {
    const { startES } = createTestServers({
      adjustTimeout: (timeout: number) => jest.setTimeout(timeout),
    });
    esServer = await startES();
    root = createRootWithCorePlugins({}, { oss: true });
    await root.preboot();
    const setup = await root.setup();
    setup.dataStreams.registerDataStream(activityDataStream);
    setup.dataStreams.registerDataStream(runSummariesDataStream);
    const start = await root.start();
    dataStreams = start.dataStreams;
    esClient = start.elasticsearch.client.asInternalUser;

    firstRunLogger = await runTick({ runId: 'run-1' });
    await runTick({ runId: 'other-run', spaceId: OTHER_SPACE_ID });
    await esClient.indices.refresh({ index: activityDataStream.name });
    await esClient.indices.refresh({ index: runSummariesDataStream.name });
  });

  afterAll(async () => {
    await root?.shutdown();
    await esServer?.stop();
  });

  const readRun = async (spaceId: string, runId: string): Promise<ActivityEntry[]> => {
    const { hits } = await esClient.search<ActivityEntry>({
      index: activityDataStream.name,
      query: { bool: { filter: [{ term: { space_id: spaceId } }, { term: { run_id: runId } }] } },
      sort: [{ sequence: 'asc' }],
    });
    return hits.hits.flatMap(({ _source: source }) => (source ? [source] : []));
  };

  async function runTick({ runId, spaceId = SPACE_ID }: { runId: string; spaceId?: string }) {
    const logger = loggingSystemMock.createLogger();
    const activity = new DataStreamActivityLog({ spaceId, runId, dataStreams, logger });
    const signals = new InMemorySignalStore();
    const runner = new EngineRunner(
      { spaceId, runId, scheduledMinute: NOW },
      { getUnavailableReason: async () => undefined },
      new StrategyCatalog([createTestStrategy()]),
      new DetectionStateClient(new InMemorySavedObjectsRepository().asRepository()),
      { run: async ({ callback }) => ({ ran: true, result: await callback() }) },
      signals,
      { list: async () => [] },
      esClient,
      { listQueries: async () => [], listFeatures: async () => [] },
      {
        listManaged: async () => [],
        queryRuleEvents: async () => [],
      } as unknown as ManagedRuleReader,
      { write: async () => {} } as unknown as RuleEventsWriter,
      activity,
      new RunSummaryStore(dataStreams, esClient, logger),
      createInMemoryTickTriage({ store: signals }),
      logger,
      undefined
    );
    await runner.run({ now: NOW });
    // AccountScope flushes once the work ends; this test builds the runner without one.
    await activity.flush();

    return logger;
  }

  it('stores every entry of a tick and its summary, and reads the run back in order', async () => {
    const entries = await readRun(SPACE_ID, 'run-1');

    expect(firstRunLogger.warn).not.toHaveBeenCalled();
    expect(entries.map(({ step, action, sequence }) => [step, action, sequence])).toEqual([
      ['generate', 'covered', 0],
      ['write', 'queued', 1],
    ]);
    expect(entries[0]).toMatchObject({
      run_id: 'run-1',
      space_id: SPACE_ID,
      strategy: TEST_STRATEGY_ID,
      count: 2,
      window: { from: expect.any(Number), to: NOW },
    });
    // The strict mapping accepts the summary.
    const {
      hits: { hits: summaries },
    } = await esClient.search<RunSummary>({
      index: runSummariesDataStream.name,
      query: { term: { run_id: 'run-1' } },
    });
    expect(summaries.map(({ _source: source }) => source)).toEqual([
      expect.objectContaining({
        status: 'ok',
        strategies: [
          expect.objectContaining({ id: TEST_STRATEGY_ID, signals: 2, breached: 1, to: NOW }),
        ],
      }),
    ]);
    // Health reads as kibana_system, so the space filter alone keeps other-run out; and only the
    // fields it computes from. Writes are best effort, so check other-run was stored first.
    const { count: otherRuns } = await esClient.count({
      index: runSummariesDataStream.name,
      query: { term: { run_id: 'other-run' } },
    });
    expect(otherRuns).toBe(1);
    const { lastHour } = await new RunSummaryStore(
      dataStreams,
      esClient,
      firstRunLogger
    ).readRecent({
      spaceId: SPACE_ID,
      now: Date.now(),
    });
    const strategies = [{ id: TEST_STRATEGY_ID, signals: 2, notes: [] }];
    expect(lastHour).toEqual([expect.objectContaining({ status: 'ok', strategies })]);
  });

  // A tick fills none of these fields, and the strict mapping refuses any it does not know.
  it('stores the fields a reconciliation and the triager record', async () => {
    const logger = loggingSystemMock.createLogger();
    const activity = new DataStreamActivityLog({
      spaceId: OTHER_SPACE_ID,
      runId: 'reconcile-run',
      dataStreams,
      logger,
    });
    activity.record({
      step: 'rules',
      action: 'created',
      rule_id: 'rule-1',
      strategy: TEST_STRATEGY_ID,
      message: "Created rule 'Timeouts' for source logs.",
    });
    activity.record({ step: 'rules', action: 'strategy_error', message: 'boom' });
    activity.record({
      step: 'triager',
      action: 'answered',
      message: 'The triager kept the event.',
      event_id: 'event-1',
      signal_group_hash: 'hash-1',
      notes: ['first note'],
      triager: {
        case_kind: 'new_event',
        instructions_version: 'v1',
        answer: { verdict: 'keep', nested: { confidence: 0.9 } },
        corrections: ['dropped an unknown field'],
      },
      cost: {
        model: 'some-model',
        prompt_tokens: 1200,
        cached_tokens: 300,
        completion_tokens: 80,
        usd: 0.0042,
      },
    });
    await activity.flush();
    await esClient.indices.refresh({ index: activityDataStream.name });

    const entries = await readRun(OTHER_SPACE_ID, 'reconcile-run');

    expect(logger.warn).not.toHaveBeenCalled();
    expect(entries.map(({ action }) => action)).toEqual(['created', 'strategy_error', 'answered']);
    expect(entries[2].triager?.answer).toEqual({ verdict: 'keep', nested: { confidence: 0.9 } });
  });
});
