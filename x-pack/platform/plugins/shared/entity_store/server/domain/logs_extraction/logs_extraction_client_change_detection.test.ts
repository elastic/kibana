/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { DataViewsService } from '@kbn/data-views-plugin/common';
import type { ESQLSearchResponse } from '@kbn/es-types';
import { ENGINE_METADATA_EXTRACTION_CONTENT_HASH_FIELD } from '../../../common/domain/entity_content_hash';
import { executeEsqlQuery } from '../../infra/elasticsearch/esql';
import { ingestEntities } from '../../infra/elasticsearch/ingest';
import { ENGINE_STATUS } from '../constants';
import { LogExtractionConfig } from '../saved_objects';
import type {
  EngineDescriptorClient,
  EntityStoreGlobalState,
  EntityStoreGlobalStateClient,
} from '../saved_objects';
import { LogsExtractionClient } from './logs_extraction_client';
import { LOG_PAGINATION_CURSOR_TOTAL_LOGS_FIELD } from './log_pagination_probe_query_builder';
import { ENGINE_METADATA_UNTYPED_ID_FIELD } from './query_builder_commons';

jest.mock('../../infra/elasticsearch/esql');
jest.mock('../../infra/elasticsearch/ingest');

const mockExecuteEsqlQuery = executeEsqlQuery as jest.MockedFunction<typeof executeEsqlQuery>;
const mockIngestEntities = ingestEntities as jest.MockedFunction<typeof ingestEntities>;

const NOW = new Date('2025-01-15T12:00:00.000Z');
const WINDOW = {
  fromDateISO: '2025-01-15T10:00:00.000Z',
  toDateISO: '2025-01-15T11:00:00.000Z',
};
const T1 = '2025-01-15T10:10:00.000Z';
const T2 = '2025-01-15T10:40:00.000Z';

interface StoredEntity {
  name: string;
  hash: string | null;
  timestamp: string;
}

interface LogEntity {
  id: string;
  name: string;
  timestamp: string;
}

const COLUMNS: ESQLSearchResponse['columns'] = [
  { name: '@timestamp', type: 'date' },
  { name: 'entity.id', type: 'keyword' },
  { name: 'entity.hashedId', type: 'keyword' },
  { name: ENGINE_METADATA_UNTYPED_ID_FIELD, type: 'keyword' },
  { name: 'entity.lifecycle.last_seen', type: 'date' },
  { name: 'entity.name', type: 'keyword' },
  { name: ENGINE_METADATA_EXTRACTION_CONTENT_HASH_FIELD, type: 'keyword' },
  { name: 'stored_timestamp', type: 'date' },
  { name: 'stored_last_seen', type: 'date' },
];

/**
 * A stand-in for the two Elasticsearch boundaries the client talks to: the extraction query
 * (merging the day's logs with what is stored) and the writes. The client, the classification and
 * the hash run for real; only the index is faked.
 */
class FakeLatestIndex {
  public readonly entities = new Map<string, StoredEntity>();
  public logs: LogEntity[] = [];
  public failIngestOnce = false;
  /** The rows sent to each bulk write: a row without a name only carries timestamps. */
  public readonly writesPerIngest: Array<Array<{ id: string; kind: 'full' | 'timestampOnly' }>> =
    [];

  public extractionResponse(): ESQLSearchResponse {
    return {
      columns: COLUMNS,
      values: this.logs.map(({ id, name, timestamp }) => {
        const stored = this.entities.get(`hashed-${id}`);
        return [
          timestamp,
          `host:${id}`,
          `hashed-${id}`,
          id,
          timestamp,
          name,
          stored?.hash ?? null,
          stored?.timestamp ?? null,
          stored?.timestamp ?? null,
        ];
      }),
    };
  }

  public install(): void {
    mockExecuteEsqlQuery.mockImplementation((async ({ query }: { query: string }) => {
      if (query.includes('LOOKUP JOIN')) return this.extractionResponse();
      return {
        columns: [
          { name: '@timestamp', type: 'date' },
          { name: LOG_PAGINATION_CURSOR_TOTAL_LOGS_FIELD, type: 'long' },
        ],
        values: [[WINDOW.toDateISO, 1]],
      };
    }) as never);

    mockIngestEntities.mockImplementation((async ({
      esqlResponse,
    }: {
      esqlResponse: ESQLSearchResponse;
    }) => {
      if (this.failIngestOnce) {
        this.failIngestOnce = false;
        throw new Error('bulk failed');
      }
      const { columns, values } = esqlResponse;
      const idx = (name: string) => columns.findIndex((c) => c.name === name);
      const writes: Array<{ id: string; kind: 'full' | 'timestampOnly' }> = [];
      // Like the real bulk write, null columns are skipped: the stored document keeps its values.
      for (const row of values) {
        const id = row[idx('entity.hashedId')] as string;
        const name = row[idx('entity.name')] as string | null;
        const hash = row[idx(ENGINE_METADATA_EXTRACTION_CONTENT_HASH_FIELD)] as string | null;
        const stored = this.entities.get(id);
        this.entities.set(id, {
          name: name ?? stored?.name ?? '',
          hash: hash ?? stored?.hash ?? null,
          timestamp: row[idx('@timestamp')] as string,
        });
        writes.push({ id, kind: name === null ? 'timestampOnly' : 'full' });
      }
      this.writesPerIngest.push(writes);
      return { created: 0, updated: values.length, noop: 0 };
    }) as never);
  }
}

const setup = () => {
  jest.clearAllMocks();
  mockExecuteEsqlQuery.mockReset();
  mockIngestEntities.mockReset();

  const index = new FakeLatestIndex();
  index.install();

  const logsExtraction = LogExtractionConfig.parse({
    docsLimit: 10000,
    lookbackPeriod: '3h',
    delay: '1m',
    maxTimeWindowSize: '999d',
    maxLogsPerWindow: 0,
  });
  const globalState = { logsExtraction } as EntityStoreGlobalState;
  const engineDescriptorClient = {
    findOrThrow: jest.fn().mockResolvedValue({
      type: 'host',
      status: ENGINE_STATUS.STARTED,
      logExtractionState: {
        checkpointTimestamp: WINDOW.fromDateISO,
        paginationId: null,
        lastExecutionTimestamp: null,
        sliceEndTimestamp: null,
      },
      nonPriorityStatus: ENGINE_STATUS.STARTED,
    }),
    update: jest.fn().mockResolvedValue({}),
  };
  const client = new LogsExtractionClient({
    logger: loggerMock.create(),
    namespace: 'default',
    esClient: {
      indices: {
        resolveIndex: jest.fn().mockResolvedValue({ indices: [], aliases: [], data_streams: [] }),
        refresh: jest.fn().mockResolvedValue({ _shards: { total: 1, successful: 1, failed: 0 } }),
      },
    } as unknown as ElasticsearchClient,
    dataViewsService: {
      get: jest.fn().mockResolvedValue({ getIndexPattern: () => 'logs-*' }),
    } as unknown as DataViewsService,
    engineDescriptorClient: engineDescriptorClient as unknown as EngineDescriptorClient,
    globalStateClient: {
      find: jest.fn().mockResolvedValue(globalState),
      findOrThrow: jest.fn().mockResolvedValue(globalState),
      findLogExtractionOverrides: jest.fn().mockResolvedValue(logsExtraction),
    } as unknown as EntityStoreGlobalStateClient,
  });

  const forceRun = () => client.extractLogs('host', { specificWindow: WINDOW });
  const scheduledRun = () => client.extractLogs('host');
  /** Slice checkpoints the run persisted on the engine descriptor. */
  const persistedStates = () =>
    engineDescriptorClient.update.mock.calls
      .map(
        ([, patch]) =>
          (patch as { logExtractionState?: Record<string, unknown> }).logExtractionState
      )
      .filter((state): state is Record<string, unknown> => state !== undefined);

  return { index, forceRun, scheduledRun, persistedStates };
};

describe('LogsExtractionClient change detection', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW.getTime() });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('writes new and changed entities, skips identical ones, and only updates the timestamps of newer ones', async () => {
    const { index, forceRun } = setup();
    index.logs = [
      { id: 'a', name: 'web-1', timestamp: T1 },
      { id: 'b', name: 'web-2', timestamp: T1 },
    ];

    // 1. nothing stored yet: both are written in full, with a hash
    await forceRun();
    expect(index.writesPerIngest.at(-1)).toEqual([
      { id: 'hashed-a', kind: 'full' },
      { id: 'hashed-b', kind: 'full' },
    ]);
    expect([...index.entities.values()].every(({ hash }) => hash !== null)).toBe(true);
    const hashes = [...index.entities.values()].map(({ hash }) => hash);

    // 2. the same logs again: nothing is written
    await forceRun();
    expect(index.writesPerIngest.at(-1)).toEqual([]);

    // 3. newer logs, same content: only the timestamps move, content and hash stay
    index.logs = index.logs.map((log) => ({ ...log, timestamp: T2 }));
    await forceRun();
    expect(index.writesPerIngest.at(-1)).toEqual([
      { id: 'hashed-a', kind: 'timestampOnly' },
      { id: 'hashed-b', kind: 'timestampOnly' },
    ]);
    expect([...index.entities.values()].map(({ timestamp }) => timestamp)).toEqual([T2, T2]);
    expect([...index.entities.values()].map(({ name }) => name)).toEqual(['web-1', 'web-2']);
    expect([...index.entities.values()].map(({ hash }) => hash)).toEqual(hashes);

    // 4. one entity changes content: it alone is written again, in full
    index.logs = [
      { id: 'a', name: 'web-1-renamed', timestamp: T2 },
      { id: 'b', name: 'web-2', timestamp: T2 },
    ];
    await forceRun();
    expect(index.writesPerIngest.at(-1)).toEqual([{ id: 'hashed-a', kind: 'full' }]);
    expect(index.entities.get('hashed-a')?.name).toBe('web-1-renamed');
  });

  it('keeps the checkpoint when the bulk write fails, and the retry converges', async () => {
    const { index, forceRun, scheduledRun, persistedStates } = setup();
    index.logs = [
      { id: 'a', name: 'web-1', timestamp: T1 },
      { id: 'b', name: 'web-2', timestamp: T1 },
    ];
    await forceRun();
    index.logs = index.logs.map((log) => ({ ...log, timestamp: T2 }));
    index.failIngestOnce = true;

    const failed = await scheduledRun();

    expect(failed.success).toBe(false);
    expect(persistedStates()).toEqual([]);
    expect([...index.entities.values()].map(({ timestamp }) => timestamp)).toEqual([T1, T1]);

    const retried = await scheduledRun();

    expect(retried.success).toBe(true);
    expect(persistedStates().length).toBeGreaterThan(0);
    expect([...index.entities.values()].map(({ timestamp }) => timestamp)).toEqual([T2, T2]);
    // the retry derived the same timestamp updates: the failed attempt left nothing behind to drift
    expect(index.writesPerIngest.at(-1)).toEqual([
      { id: 'hashed-a', kind: 'timestampOnly' },
      { id: 'hashed-b', kind: 'timestampOnly' },
    ]);
  });
});
