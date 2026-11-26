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
import { EngineRunner } from '../../engine/run_engine';
import type { ManagedRuleReader } from '../../rules/managed_rule_reader';
import { runSummariesDataStream } from '../../runs/run_summaries_data_stream';
import { RunSummaryStore } from '../../runs/run_summary_store';
import { DetectionStateClient } from '../../state/detection_state_client';
import { StrategyCatalog } from '../../strategies/strategy_catalog';
import { InMemorySavedObjectsRepository } from '../../../test_utils/in_memory_saved_objects_repository';
import { InMemorySignalStore } from '../../../test_utils/in_memory_signal_store';
import { createTestStrategy, TEST_STRATEGY_ID } from '../../../test_utils/test_strategy';
import { activityDataStream } from '../activity_data_stream';
import { DataStreamActivityLog } from '../activity_log';
import { searchActivity } from '../search_activity';

const SPACE_ID = 'default';
const NOW = Date.UTC(2026, 10, 26, 12, 0);

// Runs a tick against Core's real data stream, so it proves the strict mapping takes every entry
// the run records (a refused entry is only logged) and that `/activity` reads a run back in order.
describe('Activity log of a tick', () => {
  jest.setTimeout(10 * 60 * 1000);

  let esServer: TestElasticsearchUtils;
  let root: ReturnType<typeof createRootWithCorePlugins>;
  let dataStreams: DataStreamsStart;
  let esClient: ElasticsearchClient;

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
  });

  afterAll(async () => {
    await root?.shutdown();
    await esServer?.stop();
  });

  const runTick = async (runId: string) => {
    const logger = loggingSystemMock.createLogger();
    const runner = new EngineRunner(
      { spaceId: SPACE_ID, runId, scheduledMinute: NOW },
      { getUnavailableReason: async () => undefined },
      new StrategyCatalog([createTestStrategy()]),
      new DetectionStateClient(new InMemorySavedObjectsRepository().asRepository()),
      { run: async ({ callback }) => ({ ran: true, result: await callback() }) },
      new InMemorySignalStore(),
      { list: async () => [] },
      esClient,
      { listQueries: async () => [], listFeatures: async () => [] },
      { listManaged: async () => [], readRows: async () => [] } as unknown as ManagedRuleReader,
      new DataStreamActivityLog({ spaceId: SPACE_ID, runId, dataStreams, logger }),
      new RunSummaryStore(dataStreams, esClient, logger),
      logger,
      undefined
    );
    await runner.run({ now: NOW });

    return logger;
  };

  it('stores every entry of a tick and reads the run back in order', async () => {
    const logger = await runTick('run-1');
    await runTick('run-2');
    await esClient.indices.refresh({ index: activityDataStream.name });

    const { entries } = await searchActivity({
      esClient,
      filters: { spaceId: SPACE_ID, runId: 'run-1', size: 100 },
    });

    expect(logger.warn).not.toHaveBeenCalled();
    // Newest first.
    expect(entries.map(({ step, action, sequence }) => [step, action, sequence])).toEqual([
      ['write', 'stored', 1],
      ['generate', 'covered', 0],
    ]);
    expect(entries[1]).toMatchObject({
      run_id: 'run-1',
      space_id: SPACE_ID,
      strategy: TEST_STRATEGY_ID,
      count: 2,
      window: { from: expect.any(Number), to: NOW },
    });
  });

  it('stores a summary per tick that the strict mapping accepts', async () => {
    const logger = await runTick('run-3');
    await esClient.indices.refresh({ index: runSummariesDataStream.name });

    const { lastHour } = await new RunSummaryStore(dataStreams, esClient, logger).readRecent({
      spaceId: SPACE_ID,
      now: Date.now(),
    });

    expect(logger.warn).not.toHaveBeenCalled();
    expect(lastHour.find(({ run_id: runId }) => runId === 'run-3')).toMatchObject({
      status: 'ok',
      strategies: [{ id: TEST_STRATEGY_ID, signals: 2, to: NOW }],
    });
  });

  it('pages through a run with the cursor it returns, and ends on a short page', async () => {
    const firstPage = await searchActivity({
      esClient,
      filters: { spaceId: SPACE_ID, runId: 'run-1', size: 1 },
    });
    const secondPage = await searchActivity({
      esClient,
      filters: { spaceId: SPACE_ID, runId: 'run-1', size: 1, searchAfter: firstPage.search_after },
    });
    const lastPage = await searchActivity({
      esClient,
      filters: { spaceId: SPACE_ID, runId: 'run-1', size: 1, searchAfter: secondPage.search_after },
    });

    expect([...firstPage.entries, ...secondPage.entries].map(({ sequence }) => sequence)).toEqual([
      1, 0,
    ]);
    expect(lastPage).toEqual({ entries: [] });
  });
});
