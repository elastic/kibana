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
  public readonly writtenRowsPerIngest: string[][] = [];
  public readonly timestampUpdatesPerCall: Array<Array<{ id: string; timestamp: string }>> = [];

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
      timestampUpdates = [],
    }: {
      esqlResponse: ESQLSearchResponse;
      timestampUpdates?: Array<{ id: string; timestamp: string }>;
    }) => {
      if (this.failIngestOnce) {
        this.failIngestOnce = false;
        throw new Error('bulk failed');
      }
      const { columns, values } = esqlResponse;
      const idx = (name: string) => columns.findIndex((c) => c.name === name);
      this.writtenRowsPerIngest.push(values.map((row) => row[idx('entity.hashedId')] as string));
      for (const row of values) {
        this.entities.set(row[idx('entity.hashedId')] as string, {
          name: row[idx('entity.name')] as string,
          hash: (row[idx(ENGINE_METADATA_EXTRACTION_CONTENT_HASH_FIELD)] as string | null) ?? null,
          timestamp: row[idx('@timestamp')] as string,
        });
      }
      if (timestampUpdates.length > 0) {
        this.timestampUpdatesPerCall.push(
          timestampUpdates.map(({ id, timestamp }) => ({ id, timestamp }))
        );
      }
      for (const { id, timestamp } of timestampUpdates) {
        const stored = this.entities.get(id);
        if (stored) stored.timestamp = timestamp;
      }
      return {
        created: 0,
        updated: values.length,
        noop: 0,
        timestampUpdated: timestampUpdates.length,
        timestampUpdateMissing: 0,
      };
    }) as never);
  }
}

const setup = (initiallyEnabled: boolean) => {
  const flag = { enabled: initiallyEnabled };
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
    isChangeDetectionEnabled: () => flag.enabled,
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

  return { index, flag, forceRun, scheduledRun, persistedStates };
};

describe('LogsExtractionClient change detection', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW.getTime() });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  describe('when change detection is disabled', () => {
    it('runs the unchanged query, writes every row and sends no timestamp updates', async () => {
      const { index, forceRun } = setup(false);
      index.logs = [{ id: 'a', name: 'web-1', timestamp: T1 }];

      await forceRun();
      await forceRun();

      const queries = mockExecuteEsqlQuery.mock.calls.map(([{ query }]) => query);
      expect(queries.some((query) => query.includes('stored_timestamp'))).toBe(false);
      expect(index.writtenRowsPerIngest.flat()).toEqual(['hashed-a', 'hashed-a']);
      expect(index.timestampUpdatesPerCall).toEqual([]);
    });
  });

  describe('switching the setting off after it was on', () => {
    it('clears the stored hash when it rewrites a row, so a hash never outlives its content', async () => {
      const { index, flag, forceRun } = setup(true);
      index.logs = [{ id: 'a', name: 'web-1', timestamp: T1 }];
      await forceRun();
      flag.enabled = false;
      index.logs = [{ id: 'a', name: 'web-1-renamed', timestamp: T2 }];

      await forceRun();

      const lastIngest = mockIngestEntities.mock.lastCall?.[0];
      expect(
        lastIngest?.transformDocument?.({
          'entity.name': 'x',
          [ENGINE_METADATA_EXTRACTION_CONTENT_HASH_FIELD]: 'old',
        })
      ).toEqual({
        'entity.name': 'x',
        [ENGINE_METADATA_EXTRACTION_CONTENT_HASH_FIELD]: null,
      });
    });
  });

  describe('when change detection is enabled', () => {
    it('writes new and changed entities, skips identical ones, and only updates the timestamps of newer ones', async () => {
      const { index, forceRun } = setup(true);
      index.logs = [
        { id: 'a', name: 'web-1', timestamp: T1 },
        { id: 'b', name: 'web-2', timestamp: T1 },
      ];

      // 1. nothing stored yet: both are written, with a hash
      await forceRun();
      expect([...index.entities.values()].every(({ hash }) => hash !== null)).toBe(true);

      // 2. the same logs again: nothing is written and nothing is deferred
      await forceRun();
      expect(index.writtenRowsPerIngest.at(-1)).toEqual([]);
      expect(index.timestampUpdatesPerCall).toEqual([]);

      // 3. newer logs, same content: only the timestamps move
      index.logs = index.logs.map((log) => ({ ...log, timestamp: T2 }));
      await forceRun();
      expect(index.writtenRowsPerIngest.at(-1)).toEqual([]);
      expect(index.timestampUpdatesPerCall).toHaveLength(1);
      expect(index.timestampUpdatesPerCall[0].map(({ id }) => id).sort()).toEqual([
        'hashed-a',
        'hashed-b',
      ]);
      expect([...index.entities.values()].map(({ timestamp }) => timestamp)).toEqual([T2, T2]);

      // 4. one entity changes content: it alone is written again
      index.logs = [
        { id: 'a', name: 'web-1-renamed', timestamp: T2 },
        { id: 'b', name: 'web-2', timestamp: T2 },
      ];
      await forceRun();
      expect(index.writtenRowsPerIngest.at(-1)).toEqual(['hashed-a']);
      expect(index.entities.get('hashed-a')?.name).toBe('web-1-renamed');
    });

    it('keeps the checkpoint when the bulk write fails, and the retry converges', async () => {
      const { index, forceRun, scheduledRun, persistedStates } = setup(true);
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
      expect(index.timestampUpdatesPerCall).toHaveLength(1);
      expect(index.timestampUpdatesPerCall[0].map(({ id }) => id).sort()).toEqual([
        'hashed-a',
        'hashed-b',
      ]);
    });
  });
});
