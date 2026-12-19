/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LogsExtractionClient } from './logs_extraction_client';
import { loggerMock } from '@kbn/logging-mocks';
import type { ElasticsearchClient } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { DataViewsService } from '@kbn/data-views-plugin/common';
import type { ESQLSearchResponse } from '@kbn/es-types';
import moment from 'moment';
import { executeEsqlQuery } from '../../infra/elasticsearch/esql';
import { ingestEntities } from '../../infra/elasticsearch/ingest';
import { ENGINE_METADATA_EXTRACTION_CONTENT_HASH_FIELD as CONTENT_HASH_FIELD } from '../../../common/domain/entity_content_hash';
import { HASHED_ID_FIELD } from './logs_extraction_query_builder';
import { ENGINE_METADATA_UNTYPED_ID_FIELD, TIMESTAMP_FIELD } from './query_builder_commons';
import {
  LOG_EXTRACTION_SAMPLE_PROBABILITY,
  LOG_PAGINATION_CURSOR_TOTAL_LOGS_FIELD,
} from './log_pagination_probe_query_builder';
import { EXTRACTION_MODE } from '../../../common/domain/definitions/entity_schema';
import type { ExtractionMode } from '../../../common/domain/definitions/entity_schema';

const LOG_PAGINATION_CURSOR_PROBE_COLUMNS: ESQLSearchResponse['columns'] = [
  { name: TIMESTAMP_FIELD, type: 'date' },
  { name: LOG_PAGINATION_CURSOR_TOTAL_LOGS_FIELD, type: 'long' },
];

/**
 * Default total_logs = maxLogsPerPage, which is always >= the scaled sample limit
 * (`scaledProbeLimit(maxLogsPerPage) = round(maxLogsPerPage * 0.1)`), so by default this mocks a
 * saturated (non-final) slice — more pages may follow. Pass a smaller `totalLogsInSlice` below
 * the effective page's scaled limit to mock a last/partial page instead.
 */
function mockLogPaginationCursorProbeRow(
  timestamp: string,
  totalLogsInSlice: number = LOG_EXTRACTION_MAX_LOGS_PER_PAGE_DEFAULT
): ESQLSearchResponse {
  return {
    columns: LOG_PAGINATION_CURSOR_PROBE_COLUMNS,
    values: [[timestamp, totalLogsInSlice]],
  };
}

function mockLogPaginationCursorProbeEmpty(): ESQLSearchResponse {
  return {
    columns: LOG_PAGINATION_CURSOR_PROBE_COLUMNS,
    values: [],
  };
}

/**
 * First slice + extraction + terminal empty log pagination cursor probe (end of window) +
 * the follow-up sweep extraction that the terminal empty probe now unconditionally triggers.
 * A sampled probe returning zero rows does not prove the real remainder is empty, so the loop
 * always re-scans `[logsPageCursorStart, toDateISO]` for real docs before exiting — see
 * `runMainExtractionLoop`'s unification of the `hasLogsToProcess: false` and `isLastLogsPage`
 * branches. That sweep is a 4th ESQL call (an extraction, here mocked empty).
 */
function mockExtractSuccessSequence(
  mainExtractionResponse: ESQLSearchResponse,
  totalLogsInSlice?: number
): void {
  mockExecuteEsqlQuery
    .mockResolvedValueOnce(
      mockLogPaginationCursorProbeRow(
        String(mainExtractionResponse.values.at(-1)?.[0] ?? '2024-01-02T12:00:00.000Z'),
        totalLogsInSlice
      )
    )
    .mockResolvedValueOnce(mainExtractionResponse)
    .mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty())
    .mockResolvedValueOnce({ columns: [], values: [] });
}
import {
  LogExtractionConfig,
  LOG_EXTRACTION_MAX_LOGS_PER_PAGE_DEFAULT,
  type EngineDescriptorClient,
  type EntityStoreGlobalState,
  type EntityStoreGlobalStateClient,
  type EntityStoreGlobalStateOverrides,
} from '../saved_objects';
import { ENGINE_STATUS } from '../constants';
import type { EntityType } from '../../../common/domain/definitions/entity_schema';
import { entityStoreMetrics } from '../../monitor/metrics';

jest.mock('../../infra/elasticsearch/esql');
jest.mock('../../infra/elasticsearch/ingest');

const mockExecuteEsqlQuery = executeEsqlQuery as jest.MockedFunction<typeof executeEsqlQuery>;
const mockIngestEntities = ingestEntities as jest.MockedFunction<typeof ingestEntities>;

const NO_INGEST_CHANGES = { created: 0, updated: 0, noop: 0 };

function createMockEngineDescriptor(
  type: EntityType = 'user',
  overrides?: Partial<{
    lookbackPeriod: string;
    delay: string;
    checkpointTimestamp: string;
    paginationId: string;
    lastExecutionTimestamp: string;
    sliceEndTimestamp: string;
    nonPriorityLogExtractionState: {
      checkpointTimestamp: string | null;
      paginationId: string | null;
      lastExecutionTimestamp: string | null;
      sliceEndTimestamp: string | null;
    } | null;
    nonPriorityStatus: string | null;
  }>
) {
  const logExtractionState = {
    checkpointTimestamp: overrides?.checkpointTimestamp ?? null,
    paginationId: overrides?.paginationId ?? null,
    lastExecutionTimestamp: overrides?.lastExecutionTimestamp ?? null,
    sliceEndTimestamp: overrides?.sliceEndTimestamp ?? null,
  };
  return {
    type,
    status: ENGINE_STATUS.STARTED,
    logExtractionState,
    nonPriorityLogExtractionState: overrides?.nonPriorityLogExtractionState ?? null,
    // Each process is gated on its own status, so a started engine sets both.
    nonPriorityStatus: overrides?.nonPriorityStatus ?? ENGINE_STATUS.STARTED,
    nonPriorityError: null,
    versionState: { version: 2, state: 'running' as const, isMigratedFromV1: false },
  };
}

type GlobalStateLogExtractionOverrides = Partial<{
  lookbackPeriod: string;
  delay: string;
  maxTimeWindowSize: string;
  maxLogsPerWindow: number;
  excludedIndexPatterns: string[];
  additionalIndexPatterns: string[];
  docsLimit: number;
}>;

function createMockGlobalStateClient(
  logExtractionOverrides?: GlobalStateLogExtractionOverrides
): jest.Mocked<
  Pick<
    EntityStoreGlobalStateClient,
    | 'find'
    | 'findOrThrow'
    | 'findLogExtractionOverrides'
    | 'update'
    | 'findDataViewIndexPatterns'
    | 'saveDataViewIndexPatternsIfMissing'
  >
> {
  const logsExtraction = LogExtractionConfig.parse({
    docsLimit: logExtractionOverrides?.docsLimit ?? 10000,
    additionalIndexPatterns: logExtractionOverrides?.additionalIndexPatterns ?? [],
    excludedIndexPatterns: logExtractionOverrides?.excludedIndexPatterns ?? [],
    lookbackPeriod: logExtractionOverrides?.lookbackPeriod ?? '3h',
    delay: logExtractionOverrides?.delay ?? '1m',
    // Default to a very large cap so existing tests run as a single sub-window. The dedicated
    // sub-window cap describe block overrides this to exercise capping behavior.
    maxTimeWindowSize: logExtractionOverrides?.maxTimeWindowSize ?? '999d',
    // Default to 0 (disabled) so volume-cap logic doesn't interfere with unrelated tests.
    // The dedicated volume-cap describe block overrides this via setupVolCapTest.
    maxLogsPerWindow: logExtractionOverrides?.maxLogsPerWindow ?? 0,
  });
  const state = { logsExtraction } as EntityStoreGlobalState;
  return {
    find: jest.fn().mockResolvedValue(state),
    findOrThrow: jest.fn().mockResolvedValue(state),
    findLogExtractionOverrides: jest.fn().mockResolvedValue(logsExtraction),
    // No saved list by default, like an install that predates it: the run reads the data view.
    findDataViewIndexPatterns: jest.fn().mockResolvedValue(undefined),
    saveDataViewIndexPatternsIfMissing: jest.fn().mockResolvedValue(true),
    update: jest.fn().mockImplementation(async (partial: EntityStoreGlobalStateOverrides) => ({
      ...state,
      logsExtraction: LogExtractionConfig.parse({
        ...logsExtraction,
        ...partial.logsExtraction,
      }),
    })),
  };
}

/** Points every global-state read at the same fixture. The extraction path consumes `findLogExtractionOverrides`, not `findOrThrow`. */
function setGlobalState(
  mockGlobalStateClient: ReturnType<typeof createMockGlobalStateClient>,
  state: EntityStoreGlobalState
): void {
  mockGlobalStateClient.find.mockResolvedValue(state);
  mockGlobalStateClient.findOrThrow.mockResolvedValue(state);
  mockGlobalStateClient.findLogExtractionOverrides.mockResolvedValue(state.logsExtraction);
}

interface TestContext {
  client: LogsExtractionClient;
  mockLogger: ReturnType<typeof loggerMock.create>;
  mockEsClient: jest.Mocked<ElasticsearchClient>;
  mockRefresh: jest.Mock;
  mockDataViewsService: jest.Mocked<DataViewsService>;
  mockEngineDescriptorClient: jest.Mocked<Pick<EngineDescriptorClient, 'findOrThrow' | 'update'>>;
  mockGlobalStateClient: ReturnType<typeof createMockGlobalStateClient>;
}

/** Fresh mocks + client for one test. Shared by every top-level describe in this file. */
function createTestContext(globalStateOverrides?: GlobalStateLogExtractionOverrides): TestContext {
  jest.clearAllMocks();
  // clearAllMocks does NOT drain mockResolvedValueOnce queues — only mockReset does.
  // Cap tests consume fewer queued calls than were set up (cap fires early), leaving stale
  // Once values that would otherwise pollute the next test.
  mockExecuteEsqlQuery.mockReset();
  mockIngestEntities.mockReset();
  // mockReset drops the implementation, so without a default the mock resolves to undefined and
  // the client's `const { created, updated, noop } = await ingestEntities(...)` throws.
  mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);

  const mockLogger = loggerMock.create();
  const mockRefresh = jest
    .fn()
    .mockResolvedValue({ _shards: { total: 1, successful: 1, failed: 0 } });
  const mockEsClient = {
    indices: {
      resolveIndex: jest.fn().mockResolvedValue({ indices: [], aliases: [], data_streams: [] }),
      refresh: mockRefresh,
    },
  } as unknown as jest.Mocked<ElasticsearchClient>;
  const mockDataViewsService = {
    get: jest.fn(),
  } as unknown as jest.Mocked<DataViewsService>;
  const mockEngineDescriptorClient: TestContext['mockEngineDescriptorClient'] = {
    findOrThrow: jest.fn(),
    update: jest.fn().mockResolvedValue({}),
  };
  const mockGlobalStateClient = createMockGlobalStateClient(globalStateOverrides);

  const client = new LogsExtractionClient({
    logger: mockLogger,
    namespace: 'default',
    esClient: mockEsClient,
    dataViewsService: mockDataViewsService,
    engineDescriptorClient: mockEngineDescriptorClient as unknown as EngineDescriptorClient,
    globalStateClient: mockGlobalStateClient as unknown as EntityStoreGlobalStateClient,
    dataViewSourcesReader: mockGlobalStateClient,
  });

  return {
    client,
    mockLogger,
    mockEsClient,
    mockRefresh,
    mockDataViewsService,
    mockEngineDescriptorClient,
    mockGlobalStateClient,
  };
}

describe('LogsExtractionClient', () => {
  let client: LogsExtractionClient;
  let mockLogger: ReturnType<typeof loggerMock.create>;
  let mockEsClient: jest.Mocked<ElasticsearchClient>;
  let mockDataViewsService: jest.Mocked<DataViewsService>;
  let mockEngineDescriptorClient: jest.Mocked<
    Pick<EngineDescriptorClient, 'findOrThrow' | 'update'>
  >;
  let mockGlobalStateClient: ReturnType<typeof createMockGlobalStateClient>;

  beforeEach(() => {
    ({
      client,
      mockLogger,
      mockEsClient,
      mockDataViewsService,
      mockEngineDescriptorClient,
      mockGlobalStateClient,
    } = createTestContext());
  });

  describe('extractLogs', () => {
    it('should successfully extract logs and ingest entities', async () => {
      const lastTimestamp = '2024-01-02T12:00:00.000Z';
      const mockEsqlResponse: ESQLSearchResponse = {
        columns: [
          { name: '@timestamp', type: 'date' },
          { name: HASHED_ID_FIELD, type: 'keyword' },
          { name: 'user.name', type: 'keyword' },
          { name: 'host.name', type: 'keyword' },
        ],
        values: [
          ['2024-01-02T10:00:00.000Z', 'hash1', 'user1', 'host1'],
          [lastTimestamp, 'hash2', 'user2', 'host2'],
        ],
      };

      const mockDataView = {
        getIndexPattern: jest
          .fn()
          .mockReturnValue('logs-*,filebeat-*,.alerts-security.alerts-default'),
      };

      mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
        createMockEngineDescriptor('user') as Awaited<
          ReturnType<EngineDescriptorClient['findOrThrow']>
        >
      );
      mockDataViewsService.get.mockResolvedValue(mockDataView as any);
      mockExtractSuccessSequence(mockEsqlResponse);
      mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);

      const result = await client.extractLogs('user');

      expect(result.success).toBe(true);
      expect(result.success && result.count).toBe(2);
      expect(result.success && result.scannedIndices).toContain('logs-*');
      expect(result.success && result.scannedIndices).toContain('filebeat-*');
      expect(result.success && result.scannedIndices).not.toContain(
        '.alerts-security.alerts-default'
      );

      expect(mockEngineDescriptorClient.findOrThrow).toHaveBeenCalledWith('user');
      // probe, extraction, terminal empty probe, and the follow-up sweep extraction it triggers.
      expect(mockExecuteEsqlQuery).toHaveBeenCalledTimes(4);
      expect(mockExecuteEsqlQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          esClient: mockEsClient,
          query: expect.any(String),
        })
      );

      // The sweep extraction after the terminal empty probe ingests 0 rows but still calls
      // ingestEntities unconditionally (see ingestEntityPagesWithinCurrentLogPage).
      expect(mockIngestEntities).toHaveBeenCalledTimes(2);
      // Rows with no stored entity are written in full, each with its content hash.
      // Refresh is false: the latest index is refreshed once at the end of the slice.
      expect(mockIngestEntities).toHaveBeenCalledWith(
        expect.objectContaining({
          esClient: mockEsClient,
          esqlResponse: {
            columns: [...mockEsqlResponse.columns, { name: CONTENT_HASH_FIELD, type: 'keyword' }],
            values: mockEsqlResponse.values.map((row) => [...row, expect.any(String)]),
          },
          esIdField: HASHED_ID_FIELD,
          targetIndex: expect.stringContaining('.entities.v2.latest.default'),
          refresh: false,
        })
      );

      expect(mockEngineDescriptorClient.update).toHaveBeenCalledWith(
        'user',
        expect.objectContaining({
          logExtractionState: expect.objectContaining({
            checkpointTimestamp: null,
            paginationId: null,
            lastExecutionTimestamp: expect.any(String),
          }),
        })
      );
    });

    it('threads excludedIndexPatterns into the extraction ES query as -pattern entries', async () => {
      const mockDataView = {
        getIndexPattern: jest.fn().mockReturnValue('logs-*'),
      };

      mockGlobalStateClient = createMockGlobalStateClient({
        excludedIndexPatterns: ['logs-proxy-*'],
      });
      client = new LogsExtractionClient({
        logger: mockLogger,
        namespace: 'default',
        esClient: mockEsClient,
        dataViewsService: mockDataViewsService,
        engineDescriptorClient: mockEngineDescriptorClient as unknown as EngineDescriptorClient,
        globalStateClient: mockGlobalStateClient as unknown as EntityStoreGlobalStateClient,
        dataViewSourcesReader: mockGlobalStateClient,
      });

      mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
        createMockEngineDescriptor('user') as Awaited<
          ReturnType<EngineDescriptorClient['findOrThrow']>
        >
      );
      mockDataViewsService.get.mockResolvedValue(mockDataView as any);
      mockExecuteEsqlQuery.mockResolvedValue(mockLogPaginationCursorProbeEmpty());

      await client.extractLogs('user');

      const queries = mockExecuteEsqlQuery.mock.calls.map(([{ query }]) => query);
      expect(queries.some((q) => q.includes('-logs-proxy-*'))).toBe(true);
    });

    it('excludes internal ES|QL views on origin and every remote cluster without naming linked projects', async () => {
      const mockDataView = {
        getIndexPattern: jest.fn().mockReturnValue('logs-*,$.alert-actions'),
      };

      mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
        createMockEngineDescriptor('user') as Awaited<
          ReturnType<EngineDescriptorClient['findOrThrow']>
        >
      );
      mockDataViewsService.get.mockResolvedValue(mockDataView as any);
      mockExecuteEsqlQuery.mockResolvedValue(mockLogPaginationCursorProbeEmpty());

      await client.extractLogs('user');

      const queries = mockExecuteEsqlQuery.mock.calls.map(([{ query }]) => query);
      expect(queries.some((q) => q.includes('-$.*'))).toBe(true);
      expect(queries.some((q) => q.includes('*:-$.*'))).toBe(true);
      expect(queries.every((q) => !q.includes('kayak-f86d55'))).toBe(true);
    });

    it('retries the probe after a remote-view error and reuses those exclusions for extraction', async () => {
      const mockEsqlResponse: ESQLSearchResponse = {
        columns: [
          { name: '@timestamp', type: 'date' },
          { name: HASHED_ID_FIELD, type: 'keyword' },
        ],
        values: [['2024-01-02T10:00:00.000Z', 'hash1']],
      };
      const mockDataView = {
        getIndexPattern: jest.fn().mockReturnValue('logs-*'),
      };
      const remoteViewError = {
        message:
          'ES|QL queries with remote views are not supported. Matched [kayak-f86d55:logs-security-summary]. Remove them from the query pattern or exclude them with [kayak-f86d55:-logs-security-summary] if matched by a wildcard.',
        meta: {
          body: {
            error: {
              type: 'remote_resource_not_supported_exception',
              reason:
                'ES|QL queries with remote views are not supported. Matched [kayak-f86d55:logs-security-summary].',
              'es.esql.view.names': ['kayak-f86d55:logs-security-summary'],
            },
          },
        },
      };

      mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
        createMockEngineDescriptor('user') as Awaited<
          ReturnType<EngineDescriptorClient['findOrThrow']>
        >
      );
      mockDataViewsService.get.mockResolvedValue(mockDataView as any);
      mockExecuteEsqlQuery
        .mockRejectedValueOnce(remoteViewError)
        .mockResolvedValueOnce(mockLogPaginationCursorProbeRow('2024-01-02T10:00:00.000Z'))
        .mockResolvedValueOnce(mockEsqlResponse)
        .mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty())
        .mockResolvedValueOnce({ columns: [], values: [] });
      mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);

      const result = await client.extractLogs('user');

      expect(result.success).toBe(true);
      // probe fail, probe retry, extraction, terminal empty probe, sweep extraction
      expect(mockExecuteEsqlQuery).toHaveBeenCalledTimes(5);

      const probeRetryQuery = mockExecuteEsqlQuery.mock.calls[1][0].query;
      const extractionQuery = mockExecuteEsqlQuery.mock.calls[2][0].query;
      expect(probeRetryQuery).toContain('*:-logs-security-summary');
      expect(extractionQuery).toContain('*:-logs-security-summary');
      expect(extractionQuery).toContain('kayak-f86d55:-logs-security-summary');
    });

    it('propagates extraction error when the probe succeeded but extraction hits a remote view not seen by the probe', async () => {
      // The probe accumulates remote-resource exclusions into indexPatterns; by the time
      // extraction runs those exclusions are already present. A remote view error on extraction
      // therefore represents a view the probe did not encounter (race condition), and it
      // propagates as a failure rather than being silently retried.
      const mockDataView = {
        getIndexPattern: jest.fn().mockReturnValue('logs-*'),
      };
      const remoteViewError = {
        message: 'remote_resource_not_supported_exception',
        meta: {
          body: {
            error: {
              type: 'remote_resource_not_supported_exception',
              reason: 'ES|QL queries with remote views are not supported.',
              'es.esql.view.names': ['booking-aa11:custom-view'],
            },
          },
        },
      };

      mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
        createMockEngineDescriptor('user') as Awaited<
          ReturnType<EngineDescriptorClient['findOrThrow']>
        >
      );
      mockDataViewsService.get.mockResolvedValue(mockDataView as any);
      mockExecuteEsqlQuery
        .mockResolvedValueOnce(mockLogPaginationCursorProbeRow('2024-01-02T10:00:00.000Z'))
        .mockRejectedValueOnce(remoteViewError);

      const result = await client.extractLogs('user');

      expect(result.success).toBe(false);
    });

    it('should handle empty results from ESQL query', async () => {
      const mockDataView = {
        getIndexPattern: jest.fn().mockReturnValue('logs-*'),
      };

      mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
        createMockEngineDescriptor('user') as Awaited<
          ReturnType<EngineDescriptorClient['findOrThrow']>
        >
      );
      mockDataViewsService.get.mockResolvedValue(mockDataView as any);
      mockExecuteEsqlQuery.mockResolvedValue(mockLogPaginationCursorProbeEmpty());
      mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);

      const result = await client.extractLogs('user');

      expect(result.success).toBe(true);
      expect(result.success && result.count).toBe(0);

      // A terminal empty probe no longer breaks immediately: it is unified with the last-page
      // path and still runs a follow-up sweep extraction over the window before the loop exits,
      // since a sampled probe returning zero rows does not prove the real remainder is empty.
      expect(mockExecuteEsqlQuery).toHaveBeenCalledTimes(2);
      expect(mockIngestEntities).toHaveBeenCalledTimes(1);
      expect(mockEngineDescriptorClient.update).toHaveBeenCalledWith(
        'user',
        expect.objectContaining({
          logExtractionState: expect.objectContaining({
            checkpointTimestamp: null,
            paginationId: null,
            lastExecutionTimestamp: expect.any(String),
          }),
        })
      );
    });

    it('sweeps and ingests real docs when the sampled probe returns zero rows (does not silently drop them)', async () => {
      // Core correctness guarantee of the SAMPLE-based probe: sampling can return zero rows
      // (hasLogsToProcess: false) even though real, unsampled docs still exist in the window
      // (e.g. a couple of docs, ~90% chance neither gets sampled at the default p=0.1). The
      // follow-up sweep extraction always re-scans the real [logsPageCursorStart, toDateISO]
      // window and ingests idempotently, so nothing the sample missed is silently dropped.
      const realDocsResponse: ESQLSearchResponse = {
        columns: [
          { name: '@timestamp', type: 'date' },
          { name: HASHED_ID_FIELD, type: 'keyword' },
        ],
        values: [
          ['2024-01-02T10:00:00.000Z', 'hash1'],
          ['2024-01-02T10:00:01.000Z', 'hash2'],
        ],
      };

      const mockDataView = {
        getIndexPattern: jest.fn().mockReturnValue('logs-*'),
      };

      mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
        createMockEngineDescriptor('user') as Awaited<
          ReturnType<EngineDescriptorClient['findOrThrow']>
        >
      );
      mockDataViewsService.get.mockResolvedValue(mockDataView as any);
      // Probe samples zero rows, but the follow-up sweep extraction still finds real docs.
      mockExecuteEsqlQuery
        .mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty())
        .mockResolvedValueOnce(realDocsResponse);
      mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);

      const result = await client.extractLogs('user');

      expect(result.success).toBe(true);
      // Nothing is silently dropped: the sweep extraction's real docs are still ingested.
      expect(result.success && result.count).toBe(2);
      expect(mockExecuteEsqlQuery).toHaveBeenCalledTimes(2);
      expect(mockIngestEntities).toHaveBeenCalledTimes(1);
      expect(mockIngestEntities).toHaveBeenCalledWith(
        expect.objectContaining({
          esqlResponse: {
            columns: [...realDocsResponse.columns, { name: CONTENT_HASH_FIELD, type: 'keyword' }],
            values: realDocsResponse.values.map((row) => [...row, expect.any(String)]),
          },
        })
      );
    });

    it('does not run a sweep extraction when an exact (unsampled) probe finds nothing', async () => {
      // effectiveMaxLogsPerPage=1 (via maxLogsPerWindow=1) → pickSampleProbability(1)=1: too
      // small for sampling to help, so the probe is exact. An empty result from an exact probe
      // is definitive (no real docs can be missed the way a sampled probe can miss them), so
      // the loop should stop immediately instead of running a redundant sweep extraction.
      mockGlobalStateClient = createMockGlobalStateClient({ maxLogsPerWindow: 1 });
      client = new LogsExtractionClient({
        logger: mockLogger,
        namespace: 'default',
        esClient: mockEsClient,
        dataViewsService: mockDataViewsService,
        engineDescriptorClient: mockEngineDescriptorClient as unknown as EngineDescriptorClient,
        globalStateClient: mockGlobalStateClient as unknown as EntityStoreGlobalStateClient,
        dataViewSourcesReader: mockGlobalStateClient,
      });

      mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
        createMockEngineDescriptor('user') as Awaited<
          ReturnType<EngineDescriptorClient['findOrThrow']>
        >
      );
      mockDataViewsService.get.mockResolvedValue({
        getIndexPattern: jest.fn().mockReturnValue('logs-*'),
      } as any);
      mockExecuteEsqlQuery.mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty());

      const result = await client.extractLogs('user');

      expect(result.success).toBe(true);
      expect(result.success && result.count).toBe(0);
      expect(result.success && result.logsProcessed).toBe(0);
      expect(result.success && result.logsCapApplied).toBe(false);
      // Only the single (empty) probe call — no follow-up sweep extraction.
      expect(mockExecuteEsqlQuery).toHaveBeenCalledTimes(1);
      expect(mockIngestEntities).not.toHaveBeenCalled();
    });

    it('should compute extraction window from lookbackPeriod and delay when no custom range', async () => {
      const fixedNow = new Date('2025-01-15T12:00:00.000Z');
      jest.useFakeTimers({ now: fixedNow.getTime() });

      const mockDataView = {
        getIndexPattern: jest.fn().mockReturnValue('logs-*'),
      };

      const globalStateWithDelay5s = {
        logsExtraction: LogExtractionConfig.parse({
          lookbackPeriod: '3h',
          delay: '5s',
          maxTimeWindowSize: '999d',
        }),
      } as EntityStoreGlobalState;
      setGlobalState(mockGlobalStateClient, globalStateWithDelay5s);
      mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
        createMockEngineDescriptor('user') as Awaited<
          ReturnType<EngineDescriptorClient['findOrThrow']>
        >
      );
      mockDataViewsService.get.mockResolvedValue(mockDataView as any);
      mockExecuteEsqlQuery.mockResolvedValue(mockLogPaginationCursorProbeEmpty());
      mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);

      await client.extractLogs('user');

      const expectedFrom = moment.utc(fixedNow).subtract(3, 'hours').toISOString();
      const expectedTo = moment.utc(fixedNow).subtract(5, 'seconds').toISOString();

      expect(mockExecuteEsqlQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          esClient: mockEsClient,
          query: expect.stringContaining(expectedFrom),
        })
      );
      expect(mockExecuteEsqlQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          esClient: mockEsClient,
          query: expect.stringContaining(expectedTo),
        })
      );

      jest.useRealTimers();
    });

    it('uses lookback as extraction window from when no checkpoint set', async () => {
      const fixedNow = new Date('2025-01-15T12:00:00.000Z');
      jest.useFakeTimers({ now: fixedNow.getTime() });

      const mockDataView = {
        getIndexPattern: jest.fn().mockReturnValue('logs-*'),
      };

      const globalStateWithDelay5s = {
        logsExtraction: LogExtractionConfig.parse({
          lookbackPeriod: '3h',
          delay: '5s',
          maxTimeWindowSize: '999d',
        }),
      } as EntityStoreGlobalState;
      setGlobalState(mockGlobalStateClient, globalStateWithDelay5s);
      mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
        createMockEngineDescriptor('user') as Awaited<
          ReturnType<EngineDescriptorClient['findOrThrow']>
        >
      );
      mockDataViewsService.get.mockResolvedValue(mockDataView as any);
      mockExecuteEsqlQuery.mockResolvedValue(mockLogPaginationCursorProbeEmpty());
      mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);

      await client.extractLogs('user');

      const lookbackFrom = moment.utc(fixedNow).subtract(3, 'hours').toISOString();
      const firstEsql = mockExecuteEsqlQuery.mock.calls[0][0].query;
      expect(firstEsql).toContain(lookbackFrom);

      jest.useRealTimers();
    });

    it('uses lastExecutionTimestamp as extraction window from when no checkpoint set', async () => {
      const fixedNow = new Date('2025-01-15T12:00:00.000Z');
      jest.useFakeTimers({ now: fixedNow.getTime() });

      const lastExecutionTimestamp = '2025-01-15T11:00:00.000Z';
      const delayedLastExecution = moment.utc(fixedNow).subtract(5, 'seconds').toISOString();

      const mockDataView = {
        getIndexPattern: jest.fn().mockReturnValue('logs-*'),
      };

      const globalStateWithDelay5s = {
        logsExtraction: LogExtractionConfig.parse({
          lookbackPeriod: '3h',
          delay: '5s',
          maxTimeWindowSize: '999d',
        }),
      } as EntityStoreGlobalState;
      setGlobalState(mockGlobalStateClient, globalStateWithDelay5s);
      mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
        createMockEngineDescriptor('user', { lastExecutionTimestamp }) as Awaited<
          ReturnType<EngineDescriptorClient['findOrThrow']>
        >
      );
      mockDataViewsService.get.mockResolvedValue(mockDataView as any);
      mockExecuteEsqlQuery.mockResolvedValue(mockLogPaginationCursorProbeEmpty());
      mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);

      await client.extractLogs('user');

      const firstEsql = mockExecuteEsqlQuery.mock.calls[0][0].query;
      expect(firstEsql).toContain(delayedLastExecution);

      jest.useRealTimers();
    });

    it('should use checkpointTimestamp as from and subtract delay for to', async () => {
      const fixedNow = new Date('2025-01-15T12:00:00.000Z');
      jest.useFakeTimers({ now: fixedNow.getTime() });

      const checkpointTimestamp = '2025-01-15T10:30:00.000Z';

      const mockDataView = {
        getIndexPattern: jest.fn().mockReturnValue('logs-*'),
      };

      mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
        createMockEngineDescriptor('user', {
          lookbackPeriod: '3h',
          delay: '1m',
          checkpointTimestamp,
        }) as Awaited<ReturnType<EngineDescriptorClient['findOrThrow']>>
      );
      mockDataViewsService.get.mockResolvedValue(mockDataView as any);
      mockExecuteEsqlQuery.mockResolvedValue(mockLogPaginationCursorProbeEmpty());
      mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);

      await client.extractLogs('user');

      const expectedTo = moment.utc(fixedNow).subtract(1, 'minute').toISOString();

      expect(mockExecuteEsqlQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          esClient: mockEsClient,
          query: expect.stringContaining(checkpointTimestamp),
        })
      );
      expect(mockExecuteEsqlQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          esClient: mockEsClient,
          query: expect.stringContaining(expectedTo),
        })
      );

      jest.useRealTimers();
    });

    it('should return error when specificWindow has from date after to date', async () => {
      mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
        createMockEngineDescriptor('user') as Awaited<
          ReturnType<EngineDescriptorClient['findOrThrow']>
        >
      );
      mockDataViewsService.get.mockResolvedValue({
        getIndexPattern: jest.fn().mockReturnValue('logs-*'),
      } as any);

      const fromDate = '2024-01-02T12:00:00.000Z';
      const toDate = '2024-01-01T00:00:00.000Z';

      const result = await client.extractLogs('user', {
        specificWindow: { fromDateISO: fromDate, toDateISO: toDate },
      });

      expect(result.success).toBe(false);
      expect(!result.success && result.error.message).toBe(
        'From 2024-01-02T12:00:00.000Z date is after to 2024-01-01T00:00:00.000Z date'
      );
      expect(mockExecuteEsqlQuery).not.toHaveBeenCalled();
      expect(mockIngestEntities).not.toHaveBeenCalled();
      expect(mockEngineDescriptorClient.update).toHaveBeenCalledWith('user', {
        error: {
          message: 'From 2024-01-02T12:00:00.000Z date is after to 2024-01-01T00:00:00.000Z date',
          action: 'extractLogs',
        },
      });
    });

    it('should return error when computed extraction window has from date after to date', async () => {
      const fixedNow = new Date('2025-01-15T11:00:00.000Z');
      jest.useFakeTimers({ now: fixedNow.getTime() });

      const checkpointTimestamp = '2025-01-15T12:00:00.000Z'; // after fixedNow
      mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
        createMockEngineDescriptor('user', {
          lookbackPeriod: '3h',
          delay: '1m',
          checkpointTimestamp,
        }) as Awaited<ReturnType<EngineDescriptorClient['findOrThrow']>>
      );
      mockDataViewsService.get.mockResolvedValue({
        getIndexPattern: jest.fn().mockReturnValue('logs-*'),
      } as any);

      const result = await client.extractLogs('user');

      expect(result.success).toBe(false);
      expect(!result.success && result.error.message).toBe(
        'From 2025-01-15T12:00:00.000Z date is after to 2025-01-15T10:59:00.000Z date'
      );
      expect(mockExecuteEsqlQuery).not.toHaveBeenCalled();
      expect(mockIngestEntities).not.toHaveBeenCalled();
      expect(mockEngineDescriptorClient.update).toHaveBeenCalledWith('user', {
        error: {
          message: 'From 2025-01-15T12:00:00.000Z date is after to 2025-01-15T10:59:00.000Z date',
          action: 'extractLogs',
        },
      });

      jest.useRealTimers();
    });

    it('should use custom date range when provided', async () => {
      const mockDataView = {
        getIndexPattern: jest.fn().mockReturnValue('logs-*'),
      };

      mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
        createMockEngineDescriptor('user') as Awaited<
          ReturnType<EngineDescriptorClient['findOrThrow']>
        >
      );
      mockDataViewsService.get.mockResolvedValue(mockDataView as any);
      mockExecuteEsqlQuery.mockResolvedValue(mockLogPaginationCursorProbeEmpty());
      mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);

      const fromDate = '2024-01-01T00:00:00.000Z';
      const toDate = '2024-01-02T00:00:00.000Z';

      await client.extractLogs('user', {
        specificWindow: { fromDateISO: fromDate, toDateISO: toDate },
      });

      expect(mockExecuteEsqlQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          esClient: mockEsClient,
          query: expect.stringContaining(fromDate),
        })
      );
      expect(mockExecuteEsqlQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          esClient: mockEsClient,
          query: expect.stringContaining(toDate),
        })
      );
      expect(mockEngineDescriptorClient.update).not.toHaveBeenCalled();
    });

    it('should not update engine descriptor when specificWindow is provided', async () => {
      const mockEsqlResponse: ESQLSearchResponse = {
        columns: [
          { name: '@timestamp', type: 'date' },
          { name: HASHED_ID_FIELD, type: 'keyword' },
        ],
        values: [
          ['2024-01-02T10:00:00.000Z', 'hash1'],
          ['2024-01-02T12:00:00.000Z', 'hash2'],
        ],
      };

      const mockDataView = {
        getIndexPattern: jest.fn().mockReturnValue('logs-*'),
      };

      mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
        createMockEngineDescriptor('user') as Awaited<
          ReturnType<EngineDescriptorClient['findOrThrow']>
        >
      );
      mockDataViewsService.get.mockResolvedValue(mockDataView as any);
      mockExtractSuccessSequence(mockEsqlResponse);
      mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);

      const result = await client.extractLogs('user', {
        specificWindow: {
          fromDateISO: '2024-01-01T00:00:00.000Z',
          toDateISO: '2024-01-02T00:00:00.000Z',
        },
      });

      expect(result.success).toBe(true);
      expect(result.success && result.count).toBe(2);
      // probe, extraction, terminal empty probe, and its follow-up sweep extraction.
      expect(mockExecuteEsqlQuery).toHaveBeenCalledTimes(4);
      expect(mockIngestEntities).toHaveBeenCalledTimes(2);
      expect(mockEngineDescriptorClient.update).not.toHaveBeenCalled();
    });

    it('should handle errors from executeEsqlQuery', async () => {
      const mockDataView = {
        getIndexPattern: jest.fn().mockReturnValue('logs-*'),
      };

      mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
        createMockEngineDescriptor('user') as Awaited<
          ReturnType<EngineDescriptorClient['findOrThrow']>
        >
      );
      mockDataViewsService.get.mockResolvedValue(mockDataView as any);
      const testError = new Error('ESQL query failed');
      mockExecuteEsqlQuery.mockRejectedValue(testError);

      const result = await client.extractLogs('user');

      expect(result.success).toBe(false);
      expect(!result.success && result.error).toBe(testError);
      expect(mockIngestEntities).not.toHaveBeenCalled();
      expect(mockEngineDescriptorClient.update).toHaveBeenCalledWith('user', {
        error: { message: testError.message, action: 'extractLogs' },
      });
    });

    it('should handle errors from ingestEntities', async () => {
      const mockEsqlResponse: ESQLSearchResponse = {
        columns: [
          { name: '@timestamp', type: 'date' },
          { name: HASHED_ID_FIELD, type: 'keyword' },
        ],
        values: [['2024-01-02T10:00:00.000Z', 'hash1']],
      };

      const mockDataView = {
        getIndexPattern: jest.fn().mockReturnValue('logs-*'),
      };

      mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
        createMockEngineDescriptor('user') as Awaited<
          ReturnType<EngineDescriptorClient['findOrThrow']>
        >
      );
      mockDataViewsService.get.mockResolvedValue(mockDataView as any);
      mockExecuteEsqlQuery
        .mockResolvedValueOnce(mockLogPaginationCursorProbeRow('2024-01-02T10:00:00.000Z'))
        .mockResolvedValueOnce(mockEsqlResponse);
      const testError = new Error('Ingestion failed');
      mockIngestEntities.mockRejectedValue(testError);

      const result = await client.extractLogs('user');

      expect(result.success).toBe(false);
      expect(!result.success && result.error).toBe(testError);
      expect(mockEngineDescriptorClient.update).toHaveBeenCalledWith('user', {
        error: { message: testError.message, action: 'extractLogs' },
      });
    });

    describe('making the writes of a slice searchable', () => {
      const DOCS_LIMIT = 2;
      const columns: ESQLSearchResponse['columns'] = [
        { name: '@timestamp', type: 'date' },
        { name: HASHED_ID_FIELD, type: 'keyword' },
        { name: ENGINE_METADATA_UNTYPED_ID_FIELD, type: 'keyword' },
      ];
      // A page with as many rows as docsLimit means another page may follow. A shorter one ends the slice.
      const fullPage: ESQLSearchResponse = {
        columns,
        values: [
          ['2024-01-02T10:00:00.000Z', 'hash1', 'entity1'],
          ['2024-01-02T10:00:01.000Z', 'hash2', 'entity2'],
        ],
      };
      const shortPage: ESQLSearchResponse = {
        columns,
        values: [['2024-01-02T10:00:02.000Z', 'hash3', 'entity3']],
      };
      // Fewer sampled rows than the limit: this slice is the last one of the window.
      const lastSliceProbe = () => mockLogPaginationCursorProbeRow('2024-01-02T10:00:02.000Z', 1);
      // More rows than the limit: more slices follow.
      const moreSlicesProbe = () => mockLogPaginationCursorProbeRow('2024-01-02T10:00:01.000Z');

      const setup = () => {
        const context = createTestContext({ docsLimit: DOCS_LIMIT });
        context.mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
          createMockEngineDescriptor('user') as Awaited<
            ReturnType<EngineDescriptorClient['findOrThrow']>
          >
        );
        context.mockDataViewsService.get.mockResolvedValue({
          getIndexPattern: jest.fn().mockReturnValue('logs-*'),
        } as any);
        mockIngestEntities.mockResolvedValue({ created: 1, updated: 0, noop: 0 });
        return context;
      };

      // A failed refresh is tried again twice, after 0.5 s and then 1 s. Fake timers skip the waits.
      beforeEach(() => {
        jest.useFakeTimers();
      });

      afterEach(() => {
        jest.useRealTimers();
      });

      const extractWithRetries = async (
        sliceClient: LogsExtractionClient,
        opts?: Parameters<LogsExtractionClient['extractLogs']>[1]
      ) => {
        const run = sliceClient.extractLogs('user', opts);
        await jest.advanceTimersByTimeAsync(2000);
        return run;
      };

      it('refreshes the latest index once at the end of a slice, not after every entity page', async () => {
        const { client: sliceClient, mockRefresh } = setup();
        mockExecuteEsqlQuery
          .mockResolvedValueOnce(lastSliceProbe())
          .mockResolvedValueOnce(fullPage)
          .mockResolvedValueOnce(shortPage);

        const result = await sliceClient.extractLogs('user');

        expect(result.success).toBe(true);
        expect(result.success && result.pages).toBe(2);
        expect(mockIngestEntities).toHaveBeenCalledTimes(2);
        expect(mockRefresh).toHaveBeenCalledTimes(1);
        expect(mockRefresh).toHaveBeenCalledWith(
          { index: expect.stringContaining('.entities.v2.latest.default') },
          expect.any(Object)
        );
        const lastIngest = mockIngestEntities.mock.invocationCallOrder.at(-1)!;
        expect(mockRefresh.mock.invocationCallOrder[0]).toBeGreaterThan(lastIngest);
      });

      it('makes slice 1 searchable before slice 2 reads the stored entities', async () => {
        const { client: sliceClient, mockRefresh } = setup();
        mockExecuteEsqlQuery
          .mockResolvedValueOnce(moreSlicesProbe())
          .mockResolvedValueOnce(shortPage)
          .mockResolvedValueOnce(lastSliceProbe())
          .mockResolvedValueOnce(shortPage);

        const result = await sliceClient.extractLogs('user');

        expect(result.success).toBe(true);
        expect(mockRefresh).toHaveBeenCalledTimes(2);
        const [, extractSlice1, , extractSlice2] = mockExecuteEsqlQuery.mock.invocationCallOrder;
        const [refreshSlice1, refreshSlice2] = mockRefresh.mock.invocationCallOrder;
        expect(refreshSlice1).toBeGreaterThan(extractSlice1);
        expect(refreshSlice1).toBeLessThan(extractSlice2);
        expect(refreshSlice2).toBeGreaterThan(extractSlice2);
      });

      it('refreshes even when write was a no-op, because an earlier failed run may have left writes unrefreshed', async () => {
        const { client: sliceClient, mockRefresh } = setup();
        mockIngestEntities.mockResolvedValue({ created: 0, updated: 0, noop: 1 });
        mockExecuteEsqlQuery
          .mockResolvedValueOnce(lastSliceProbe())
          .mockResolvedValueOnce(shortPage);

        const result = await sliceClient.extractLogs('user');

        expect(result.success).toBe(true);
        expect(mockRefresh).toHaveBeenCalledTimes(1);
      });

      it('does not refresh when the slice read no entity rows', async () => {
        const { client: sliceClient, mockRefresh } = setup();
        mockExecuteEsqlQuery
          .mockResolvedValueOnce(lastSliceProbe())
          .mockResolvedValueOnce({ columns, values: [] });

        const result = await sliceClient.extractLogs('user');

        expect(result.success).toBe(true);
        expect(mockRefresh).not.toHaveBeenCalled();
      });

      it('stops the run when the refresh still fails after its retries and does not move the checkpoint past the slice', async () => {
        const {
          client: sliceClient,
          mockRefresh,
          mockEngineDescriptorClient: descriptor,
        } = setup();
        const refreshError = new Error('refresh failed');
        mockRefresh.mockRejectedValue(refreshError);
        mockExecuteEsqlQuery
          .mockResolvedValueOnce(lastSliceProbe())
          .mockResolvedValueOnce(fullPage)
          .mockResolvedValueOnce(shortPage);

        const result = await extractWithRetries(sliceClient);

        expect(result.success).toBe(false);
        expect(!result.success && result.error).toBe(refreshError);
        // The first attempt and two retries.
        expect(mockRefresh).toHaveBeenCalledTimes(3);
        expect(descriptor.update).toHaveBeenCalledWith('user', {
          error: { message: refreshError.message, action: 'extractLogs' },
        });
        // Neither the end of the slice nor the end of the run cleared the saved entity cursor, so
        // the next run reads this slice again.
        expect(descriptor.update).not.toHaveBeenCalledWith(
          'user',
          expect.objectContaining({
            logExtractionState: expect.objectContaining({ paginationId: null }),
          })
        );
      });

      it('treats a refresh that answers with failed shards as a failed refresh', async () => {
        const {
          client: sliceClient,
          mockRefresh,
          mockEngineDescriptorClient: descriptor,
        } = setup();
        mockRefresh.mockResolvedValue({ _shards: { total: 2, successful: 1, failed: 1 } });
        mockExecuteEsqlQuery
          .mockResolvedValueOnce(lastSliceProbe())
          .mockResolvedValueOnce(fullPage)
          .mockResolvedValueOnce(shortPage);

        const result = await extractWithRetries(sliceClient);

        expect(result.success).toBe(false);
        expect(!result.success && result.error).toEqual(
          expect.objectContaining({ message: expect.stringContaining('failed on 1 of 2 shards') })
        );
        expect(mockRefresh).toHaveBeenCalledTimes(3);
        // Like any failed refresh: the saved entity cursor is not cleared, so the next run reads
        // this slice again.
        expect(descriptor.update).not.toHaveBeenCalledWith(
          'user',
          expect.objectContaining({
            logExtractionState: expect.objectContaining({ paginationId: null }),
          })
        );
      });

      it('tries a failed refresh again and carries on when a later attempt works', async () => {
        const {
          client: sliceClient,
          mockRefresh,
          mockEngineDescriptorClient: descriptor,
        } = setup();
        mockRefresh.mockRejectedValueOnce(new Error('refresh failed'));
        mockExecuteEsqlQuery
          .mockResolvedValueOnce(lastSliceProbe())
          .mockResolvedValueOnce(shortPage);

        const result = await extractWithRetries(sliceClient);

        expect(result.success).toBe(true);
        expect(mockRefresh).toHaveBeenCalledTimes(2);
        expect(descriptor.update).not.toHaveBeenCalledWith(
          'user',
          expect.objectContaining({ error: expect.anything() })
        );
      });

      it('also tries again when a refresh answers with failed shards, and carries on when it works', async () => {
        const { client: sliceClient, mockRefresh } = setup();
        mockRefresh.mockResolvedValueOnce({ _shards: { total: 2, successful: 1, failed: 1 } });
        mockExecuteEsqlQuery
          .mockResolvedValueOnce(lastSliceProbe())
          .mockResolvedValueOnce(shortPage);

        const result = await extractWithRetries(sliceClient);

        expect(result.success).toBe(true);
        expect(mockRefresh).toHaveBeenCalledTimes(2);
      });

      it('does not try the refresh again when the run is aborted', async () => {
        const { client: sliceClient, mockRefresh } = setup();
        const controller = new AbortController();
        mockRefresh.mockImplementation(async () => {
          controller.abort();
          throw new Error('aborted');
        });
        mockExecuteEsqlQuery
          .mockResolvedValueOnce(lastSliceProbe())
          .mockResolvedValueOnce(shortPage);

        const result = await extractWithRetries(sliceClient, { signal: controller.signal });

        expect(result.success).toBe(false);
        expect(mockRefresh).toHaveBeenCalledTimes(1);
      });
    });

    it('should include remote index patterns in the main extraction query', async () => {
      const mockEsqlResponse: ESQLSearchResponse = {
        columns: [
          { name: '@timestamp', type: 'date' },
          { name: HASHED_ID_FIELD, type: 'keyword' },
          { name: 'entity.id', type: 'keyword' },
        ],
        values: [['2024-01-02T10:00:00.000Z', 'hash1', 'user:u1']],
      };

      const mockDataView = {
        getIndexPattern: jest
          .fn()
          .mockReturnValue('logs-*,remote_cluster:logs-*,other:filebeat-*,metrics-*'),
      };

      mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
        createMockEngineDescriptor('user') as Awaited<
          ReturnType<EngineDescriptorClient['findOrThrow']>
        >
      );
      mockDataViewsService.get.mockResolvedValue(mockDataView as any);
      mockExtractSuccessSequence(mockEsqlResponse);
      mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);

      const result = await client.extractLogs('user');

      expect(result.success).toBe(true);
      // All patterns (local and remote) flow through the main LOOKUP JOIN path.
      expect(result.success && result.scannedIndices).toContain('logs-*');
      expect(result.success && result.scannedIndices).toContain('metrics-*');
      expect(result.success && result.scannedIndices).toContain('remote_cluster:logs-*');
      expect(result.success && result.scannedIndices).toContain('other:filebeat-*');
      // probe, extraction, terminal empty probe, and its follow-up sweep extraction.
      expect(mockExecuteEsqlQuery).toHaveBeenCalledTimes(4);
    });

    it('should clear a previous error after a successful extraction', async () => {
      const mockDataView = {
        getIndexPattern: jest.fn().mockReturnValue('logs-*'),
      };

      mockEngineDescriptorClient.findOrThrow.mockResolvedValue({
        ...createMockEngineDescriptor('user'),
        error: { message: 'previous error', action: 'extractLogs' as const },
      } as Awaited<ReturnType<EngineDescriptorClient['findOrThrow']>>);
      mockDataViewsService.get.mockResolvedValue(mockDataView as any);
      mockExecuteEsqlQuery.mockResolvedValue(mockLogPaginationCursorProbeEmpty());
      mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);

      await client.extractLogs('user');

      expect(mockEngineDescriptorClient.update).toHaveBeenCalledWith(
        'user',
        expect.objectContaining({ error: null })
      );
    });

    it('should fallback to logs-* when data view is not found', async () => {
      mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
        createMockEngineDescriptor('user') as Awaited<
          ReturnType<EngineDescriptorClient['findOrThrow']>
        >
      );
      const error = new Error('Data view not found');
      mockDataViewsService.get.mockRejectedValue(error);
      mockExecuteEsqlQuery.mockResolvedValue(mockLogPaginationCursorProbeEmpty());
      mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);

      const result = await client.extractLogs('user');

      expect(result.success).toBe(true);
      expect(result.success && result.scannedIndices).toContain('logs-*');
      expect(!result.success && result.error).toBeFalsy();
    });

    it('should work with different entity types', async () => {
      const lastTimestamp = '2024-01-02T11:00:00.000Z';
      const mockEsqlResponse: ESQLSearchResponse = {
        columns: [
          { name: '@timestamp', type: 'date' },
          { name: HASHED_ID_FIELD, type: 'keyword' },
        ],
        values: [[lastTimestamp, 'hash1']],
      };

      const mockDataView = {
        getIndexPattern: jest.fn().mockReturnValue('logs-*'),
      };

      mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
        createMockEngineDescriptor('host') as Awaited<
          ReturnType<EngineDescriptorClient['findOrThrow']>
        >
      );
      mockDataViewsService.get.mockResolvedValue(mockDataView as any);
      mockExtractSuccessSequence(mockEsqlResponse);
      mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);

      await client.extractLogs('host');

      expect(mockEngineDescriptorClient.findOrThrow).toHaveBeenCalledWith('host');
      // probe, extraction, terminal empty probe, and its follow-up sweep extraction.
      expect(mockExecuteEsqlQuery).toHaveBeenCalledTimes(4);
      expect(mockIngestEntities).toHaveBeenCalledWith(
        expect.objectContaining({
          targetIndex: expect.stringContaining('.entities.v2.latest.default'),
        })
      );
      expect(mockEngineDescriptorClient.update).toHaveBeenCalledWith(
        'host',
        expect.objectContaining({
          logExtractionState: expect.objectContaining({
            checkpointTimestamp: null,
            paginationId: null,
            lastExecutionTimestamp: expect.any(String),
          }),
        })
      );
    });

    it('should return success false when engine is not started', async () => {
      const descriptor = createMockEngineDescriptor('user');
      descriptor.status = 'stopped';

      mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
        descriptor as Awaited<ReturnType<EngineDescriptorClient['findOrThrow']>>
      );

      const result = await client.extractLogs('user');

      expect(result.success).toBe(false);
      expect(!result.success && result.error.message).toContain(
        'Entity store is not started for type user'
      );
      expect(mockExecuteEsqlQuery).not.toHaveBeenCalled();
      expect(mockIngestEntities).not.toHaveBeenCalled();
      expect(mockEngineDescriptorClient.update).not.toHaveBeenCalled();
    });

    describe('volume cap', () => {
      const fixedNow = new Date('2025-01-15T12:00:00.000Z');
      const effectiveWindowEnd = '2025-01-15T11:59:00.000Z'; // now - 1m delay

      const setupVolCapTest = (overrides: {
        maxLogsPerWindow: number;
        maxLogsPerWindowCapBehavior?: 'defer' | 'drop';
      }) => {
        jest.useFakeTimers({ now: fixedNow.getTime() });
        const globalState = {
          logsExtraction: LogExtractionConfig.parse({
            lookbackPeriod: '3h',
            delay: '1m',
            maxTimeWindowSize: '999d',
            maxLogsPerWindow: overrides.maxLogsPerWindow,
            maxLogsPerWindowCapBehavior: overrides.maxLogsPerWindowCapBehavior ?? 'drop',
          }),
        } as EntityStoreGlobalState;
        setGlobalState(mockGlobalStateClient, globalState);
        mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
          createMockEngineDescriptor('user') as Awaited<
            ReturnType<EngineDescriptorClient['findOrThrow']>
          >
        );
        mockDataViewsService.get.mockResolvedValue({
          getIndexPattern: jest.fn().mockReturnValue('logs-*'),
        } as any);
      };

      afterEach(() => {
        jest.useRealTimers();
      });

      it('defer — stops early, preserves cursor, skips final logExtractionState clear', async () => {
        const mainExtractionResponse: ESQLSearchResponse = {
          columns: [
            { name: '@timestamp', type: 'date' },
            { name: HASHED_ID_FIELD, type: 'keyword' },
            { name: ENGINE_METADATA_UNTYPED_ID_FIELD, type: 'keyword' },
          ],
          values: [
            ['2025-01-15T11:00:00.000Z', 'hash1', 'entity1'],
            ['2025-01-15T11:00:01.000Z', 'hash2', 'entity2'],
          ],
        };
        setupVolCapTest({ maxLogsPerWindow: 1, maxLogsPerWindowCapBehavior: 'defer' });
        mockExtractSuccessSequence(mainExtractionResponse, 1);
        mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);

        const result = await client.extractLogs('user');

        expect(result.success).toBe(true);
        if (!result.success) return;
        expect(result.count).toBe(2);
        expect(result.logsCapApplied).toBe(true);
        // effectiveMaxLogsPerPage=1 → pickSampleProbability(1)=1 (too small for sampling to help,
        // falls back to an exact probe) → scaledProbeLimit(1, 1)=1 → LIMIT 1 → total_logs=1
        // (saturated, not last) → sliceLogCount=round(1 / 1)=1 (exact, no estimation). This
        // already meets maxLogsPerWindow=1, so the cap fires after slice 1.
        expect(result.logsProcessed).toBe(1);

        // Final engineDescriptorClient.update must NOT include logExtractionState —
        // the cursor is already persisted by the inner loop.
        expect(mockEngineDescriptorClient.update).toHaveBeenCalled();
        const finalUpdate = mockEngineDescriptorClient.update.mock.calls.at(-1)!;
        expect(finalUpdate[1]).not.toHaveProperty('logExtractionState');

        expect(mockLogger.warn).toHaveBeenCalledWith(
          expect.stringContaining('Deferring remaining logs')
        );
      });

      it('drop — advances cursor to effectiveWindowEnd and clears all cursor fields', async () => {
        const mainExtractionResponse: ESQLSearchResponse = {
          columns: [
            { name: '@timestamp', type: 'date' },
            { name: HASHED_ID_FIELD, type: 'keyword' },
            { name: ENGINE_METADATA_UNTYPED_ID_FIELD, type: 'keyword' },
          ],
          values: [
            ['2025-01-15T11:00:00.000Z', 'hash1', 'entity1'],
            ['2025-01-15T11:00:01.000Z', 'hash2', 'entity2'],
          ],
        };
        setupVolCapTest({ maxLogsPerWindow: 1, maxLogsPerWindowCapBehavior: 'drop' });
        mockExtractSuccessSequence(mainExtractionResponse, 1);
        mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);

        const result = await client.extractLogs('user');

        expect(result.success).toBe(true);
        if (!result.success) return;
        expect(result.count).toBe(2);
        expect(result.logsCapApplied).toBe(true);
        // effectiveMaxLogsPerPage=1 → pickSampleProbability(1)=1 (exact probe) →
        // scaledProbeLimit(1, 1)=1 → total_logs=1 (saturated) → sliceLogCount=round(1 / 1)=1,
        // which already meets maxLogsPerWindow=1.
        expect(result.logsProcessed).toBe(1);
        expect(result.lastSearchTimestamp).toBe(effectiveWindowEnd);

        const finalUpdate = mockEngineDescriptorClient.update.mock.calls.at(-1)!;
        expect(finalUpdate[1]).toHaveProperty('logExtractionState');
        expect(finalUpdate[1].logExtractionState).toMatchObject({
          checkpointTimestamp: null,
          paginationId: null,
          lastExecutionTimestamp: effectiveWindowEnd,
        });

        expect(mockLogger.warn).toHaveBeenCalledWith(
          expect.stringContaining('Dropping remaining logs')
        );
      });

      it('maxLogsPerWindow=0 disables the cap and processes all logs', async () => {
        const mainExtractionResponse: ESQLSearchResponse = {
          columns: [
            { name: '@timestamp', type: 'date' },
            { name: HASHED_ID_FIELD, type: 'keyword' },
          ],
          values: [
            ['2025-01-15T11:00:00.000Z', 'hash1'],
            ['2025-01-15T11:00:01.000Z', 'hash2'],
          ],
        };
        setupVolCapTest({ maxLogsPerWindow: 0 });
        mockExtractSuccessSequence(mainExtractionResponse);
        mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);

        const result = await client.extractLogs('user');

        expect(result.success).toBe(true);
        if (!result.success) return;
        expect(result.count).toBe(2);
        expect(result.logsCapApplied).toBe(false);

        // Normal final update — no cap triggered, logExtractionState is cleared
        const finalUpdate = mockEngineDescriptorClient.update.mock.calls.at(-1)!;
        expect(finalUpdate[1]).toHaveProperty('logExtractionState');
        expect(finalUpdate[1].logExtractionState).toMatchObject({
          checkpointTimestamp: null,
          lastExecutionTimestamp: expect.any(String),
        });

        // No cap-related warnings
        const warnCalls = (mockLogger.warn as jest.Mock).mock.calls.map(([msg]) => msg);
        expect(warnCalls.some((m: string) => m.includes('volume cap'))).toBe(false);
      });

      it('specificWindow + defer — cap fires, lastSearchTimestamp is last page end, no engine update', async () => {
        const toDateISO = '2024-01-02T23:59:00.000Z';
        const lastPageTimestamp = '2024-01-02T11:00:00.000Z';
        const mainExtractionResponse: ESQLSearchResponse = {
          columns: [
            { name: '@timestamp', type: 'date' },
            { name: HASHED_ID_FIELD, type: 'keyword' },
            { name: ENGINE_METADATA_UNTYPED_ID_FIELD, type: 'keyword' },
          ],
          values: [
            ['2024-01-02T10:00:00.000Z', 'hash1', 'entity1'],
            [lastPageTimestamp, 'hash2', 'entity2'],
          ],
        };
        setupVolCapTest({ maxLogsPerWindow: 1, maxLogsPerWindowCapBehavior: 'defer' });
        // effectiveMaxLogsPerPage=1 → pickSampleProbability(1)=1 (exact probe) →
        // scaledProbeLimit(1, 1)=1 → LIMIT 1 → total_logs=1 (saturates the scaled limit, so not
        // the last page) → sliceLogCount=round(1 / 1)=1, which already meets
        // maxLogsPerWindow=1, so the cap fires after the first slice — the terminal empty probe
        // below is never reached.
        mockExecuteEsqlQuery
          .mockResolvedValueOnce(mockLogPaginationCursorProbeRow(lastPageTimestamp, 1))
          .mockResolvedValueOnce(mainExtractionResponse)
          .mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty());
        mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);

        const result = await client.extractLogs('user', {
          specificWindow: { fromDateISO: '2024-01-02T00:00:00.000Z', toDateISO },
        });

        expect(result.success).toBe(true);
        if (!result.success) return;
        expect(result.logsCapApplied).toBe(true);
        expect(result.logsProcessed).toBe(1);
        // defer: lastSearchTimestamp is where the loop stopped, NOT the window end
        expect(result.lastSearchTimestamp).toBe(lastPageTimestamp);
        expect(result.lastSearchTimestamp).not.toBe(toDateISO);
        // specificWindow never touches engineDescriptorClient
        expect(mockEngineDescriptorClient.update).not.toHaveBeenCalled();
      });

      it('specificWindow + drop — cap fires, lastSearchTimestamp equals toDateISO, no engine update', async () => {
        const toDateISO = '2024-01-02T23:59:00.000Z';
        const mainExtractionResponse: ESQLSearchResponse = {
          columns: [
            { name: '@timestamp', type: 'date' },
            { name: HASHED_ID_FIELD, type: 'keyword' },
            { name: ENGINE_METADATA_UNTYPED_ID_FIELD, type: 'keyword' },
          ],
          values: [
            ['2024-01-02T10:00:00.000Z', 'hash1', 'entity1'],
            ['2024-01-02T11:00:00.000Z', 'hash2', 'entity2'],
          ],
        };
        setupVolCapTest({ maxLogsPerWindow: 1, maxLogsPerWindowCapBehavior: 'drop' });
        mockExtractSuccessSequence(mainExtractionResponse, 1);
        mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);

        const result = await client.extractLogs('user', {
          specificWindow: { fromDateISO: '2024-01-02T00:00:00.000Z', toDateISO },
        });

        expect(result.success).toBe(true);
        if (!result.success) return;
        expect(result.logsCapApplied).toBe(true);
        // effectiveMaxLogsPerPage=1 → pickSampleProbability(1)=1 (exact probe) →
        // scaledProbeLimit(1, 1)=1 → total_logs=1 (saturated) → sliceLogCount=round(1 / 1)=1,
        // which already meets maxLogsPerWindow=1.
        expect(result.logsProcessed).toBe(1);
        // drop: lastSearchTimestamp is advanced to the window end
        expect(result.lastSearchTimestamp).toBe(toDateISO);
        expect(mockEngineDescriptorClient.update).not.toHaveBeenCalled();
      });
    });

    describe('stall detection', () => {
      // `isFirstRunInThisCycle=true` on the first outer-loop iteration always passes
      // `logsPageCursorStart=undefined` to the probe, so stall detection is inactive on iteration 1.
      // Stall can only fire from iteration 2 onward (once `isFirstRunInThisCycle` is cleared).
      // Tests therefore use two slice iterations: slice 1 advances `checkpointTimestamp`
      // via `advanceEngineStateAfterLogPageCompletes`, and slice 2 is the stall candidate.
      // After the stall, a terminal empty probe is reached (full-page count no longer signals
      // last page); a terminal empty probe is unified with the last-page path, so it still
      // triggers one more (swept) extraction call before the loop actually ends.

      const setupStallTest = () => {
        mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
          createMockEngineDescriptor('user') as Awaited<
            ReturnType<EngineDescriptorClient['findOrThrow']>
          >
        );
        mockDataViewsService.get.mockResolvedValue({
          getIndexPattern: jest.fn().mockReturnValue('logs-*'),
        } as any);
        mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);
      };

      it('logs warn and bumps cursor by 1ms when timestamp unchanged and page is full', async () => {
        const stalledTs = '2024-01-02T10:00:00.000Z';
        const bumpedTs = moment(stalledTs).add(1, 'ms').toISOString();
        setupStallTest();

        // Slice 1: ends at stalledTs (full page → not last, loop continues).
        // Slice 2: same stalledTs + full page → stall fires, extraction skipped, cursor bumped.
        // Probe 3 (with bumpedTs): empty → unified with the last-page path, so the loop still
        // runs one more (swept) extraction over [bumpedTs, toDateISO] before ending.
        mockExecuteEsqlQuery
          .mockResolvedValueOnce(mockLogPaginationCursorProbeRow(stalledTs)) // slice 1, not last
          .mockResolvedValueOnce({ columns: [], values: [] }) // entity extraction 1
          .mockResolvedValueOnce(
            mockLogPaginationCursorProbeRow(stalledTs, LOG_EXTRACTION_MAX_LOGS_PER_PAGE_DEFAULT) // slice 2: stall fires, extraction skipped
          )
          .mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty()) // probe 3 with bumpedTs → last page
          .mockResolvedValueOnce({ columns: [], values: [] }); // follow-up sweep extraction → loop ends

        const result = await client.extractLogs('user');

        expect(result.success).toBe(true);
        expect(mockLogger.warn).toHaveBeenCalledTimes(1);
        // The message names the concrete effective per-page limit, not the (unavailable in this
        // scope) raw config variable name.
        expect(mockLogger.warn).toHaveBeenCalledWith(
          expect.stringContaining(
            `Log-slice probe stalled at ${stalledTs} with a saturated page; advancing cursor by 1ms. Docs sharing this timestamp beyond the configured per-page limit (${LOG_EXTRACTION_MAX_LOGS_PER_PAGE_DEFAULT}) will be dropped.`
          )
        );
        // After the stall bump, a later update persists checkpointTimestamp = bumpedTs.
        const updateCalls = (mockEngineDescriptorClient.update as jest.Mock).mock.calls;
        const persistedCheckpoints = updateCalls
          .map(([, patch]) => patch?.logExtractionState?.checkpointTimestamp)
          .filter((ts) => ts != null);
        expect(persistedCheckpoints).toContain(bumpedTs);
      });

      it('does not warn when timestamp advances between slices', async () => {
        const ts1 = '2024-01-02T10:00:00.000Z';
        const ts2 = '2024-01-02T10:00:01.000Z'; // different timestamp → no stall
        setupStallTest();

        // Slice 1 ends at ts1; slice 2 ends at ts2 (advances) → no stall.
        // Full page (total=max) → isLastLogsPage=false → loop continues; terminal empty probe
        // still triggers one more (swept) extraction before the loop ends.
        mockExecuteEsqlQuery
          .mockResolvedValueOnce(mockLogPaginationCursorProbeRow(ts1)) // slice 1, not last
          .mockResolvedValueOnce({ columns: [], values: [] }) // entity extraction 1
          .mockResolvedValueOnce(
            mockLogPaginationCursorProbeRow(ts2, LOG_EXTRACTION_MAX_LOGS_PER_PAGE_DEFAULT) // full page, different ts → not last
          )
          .mockResolvedValueOnce({ columns: [], values: [] }) // entity extraction 2
          .mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty()) // terminal probe → last page
          .mockResolvedValueOnce({ columns: [], values: [] }); // follow-up sweep extraction → loop ends

        const result = await client.extractLogs('user');

        expect(result.success).toBe(true);
        expect(mockLogger.warn).not.toHaveBeenCalled();
      });

      it('does not warn when page is partial even if timestamp unchanged', async () => {
        const stalledTs = '2024-01-02T10:00:00.000Z';
        setupStallTest();

        // Slice 1 ends at stalledTs. Slice 2: same ts but only 5 docs (partial) → no stall.
        mockExecuteEsqlQuery
          .mockResolvedValueOnce(mockLogPaginationCursorProbeRow(stalledTs)) // slice 1, not last
          .mockResolvedValueOnce({ columns: [], values: [] })
          .mockResolvedValueOnce(mockLogPaginationCursorProbeRow(stalledTs, 5)) // same ts, partial → no stall
          .mockResolvedValueOnce({ columns: [], values: [] });

        const result = await client.extractLogs('user');

        expect(result.success).toBe(true);
        expect(mockLogger.warn).not.toHaveBeenCalled();
      });

      it('does not warn on first iteration (isFirstRunInThisCycle always starts true)', async () => {
        // On the first outer-loop iteration logsPageCursorStart is forced to undefined,
        // so the stall guard is always inactive regardless of page size.
        setupStallTest();

        const someTs = '2024-01-02T10:00:00.000Z';
        // Full page (total=max → isLastLogsPage=false): loop continues; terminal empty probe
        // still triggers one more (swept) extraction before the loop ends.
        mockExecuteEsqlQuery
          .mockResolvedValueOnce(
            mockLogPaginationCursorProbeRow(someTs, LOG_EXTRACTION_MAX_LOGS_PER_PAGE_DEFAULT)
          )
          .mockResolvedValueOnce({ columns: [], values: [] }) // entity extraction
          .mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty()) // terminal probe → last page
          .mockResolvedValueOnce({ columns: [], values: [] }); // follow-up sweep extraction → loop ends

        const result = await client.extractLogs('user');

        expect(result.success).toBe(true);
        expect(mockLogger.warn).not.toHaveBeenCalled();
      });
    });

    describe('sub-window cap', () => {
      // fixedNow = 12:00:00 ; delay = 1m → effectiveWindowEnd = 11:59:00.
      const fixedNow = new Date('2025-01-15T12:00:00.000Z');
      const effectiveWindowEnd = '2025-01-15T11:59:00.000Z';

      const setupCapTest = (overrides: {
        lastExecutionTimestamp: string;
        maxTimeWindowSize: string;
      }) => {
        jest.useFakeTimers({ now: fixedNow.getTime() });
        const globalState = {
          logsExtraction: LogExtractionConfig.parse({
            lookbackPeriod: '3h',
            delay: '1m',
            maxTimeWindowSize: overrides.maxTimeWindowSize,
          }),
        } as EntityStoreGlobalState;
        setGlobalState(mockGlobalStateClient, globalState);
        mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
          createMockEngineDescriptor('user', {
            lastExecutionTimestamp: overrides.lastExecutionTimestamp,
          }) as Awaited<ReturnType<EngineDescriptorClient['findOrThrow']>>
        );
        mockDataViewsService.get.mockResolvedValue({
          getIndexPattern: jest.fn().mockReturnValue('logs-*'),
        } as any);
        mockExecuteEsqlQuery.mockResolvedValue(mockLogPaginationCursorProbeEmpty());
      };

      afterEach(() => {
        jest.useRealTimers();
      });

      it('walks the time window in capped sub-windows when fromDateISO is far behind effectiveWindowEnd', async () => {
        // Window = effectiveWindowEnd - lastExec = 30m. cap=5m, grace=30s → 6 sub-windows
        // (final sub-window has width 5m which fits in cap+grace, so it is not capped).
        setupCapTest({
          lastExecutionTimestamp: '2025-01-15T11:29:00.000Z',
          maxTimeWindowSize: '5m',
        });

        const result = await client.extractLogs('user');

        expect(result.success).toBe(true);
        // 6 sub-windows × (1 probe + 1 follow-up sweep extraction) each. A terminal empty probe
        // is unified with the last-page path: it still runs `advanceEngineStateAfterLogPageCompletes`
        // and a swept extraction before that sub-window's inner loop ends, since a sampled probe
        // returning zero rows does not prove the real remainder is empty.
        expect(mockExecuteEsqlQuery).toHaveBeenCalledTimes(12);

        // 6 per-slice persistence calls (one per sub-window's inner loop) + 1 final cleanup call
        // at the end of extractLogs.
        expect(mockEngineDescriptorClient.update).toHaveBeenCalledTimes(7);
        expect(mockEngineDescriptorClient.update).toHaveBeenCalledWith(
          'user',
          expect.objectContaining({
            logExtractionState: {
              checkpointTimestamp: null,
              paginationId: null,
              lastExecutionTimestamp: effectiveWindowEnd,
              sliceEndTimestamp: null,
              sliceSamplingRate: null,
            },
          })
        );
      });

      it('does not cap when fromDateISO is within maxTimeWindowSize + grace', async () => {
        // Window = 5m10s, cap=5m, grace=30s → 5m10s <= 5m30s, no cap. Single sub-window.
        setupCapTest({
          lastExecutionTimestamp: '2025-01-15T11:53:50.000Z',
          maxTimeWindowSize: '5m',
        });

        await client.extractLogs('user');

        // 1 probe + 1 follow-up sweep extraction (terminal empty probe unified with last-page path).
        expect(mockExecuteEsqlQuery).toHaveBeenCalledTimes(2);
        // 1 per-slice persistence call (inner loop) + 1 final cleanup call.
        expect(mockEngineDescriptorClient.update).toHaveBeenCalledTimes(2);
        expect(mockEngineDescriptorClient.update).toHaveBeenCalledWith(
          'user',
          expect.objectContaining({
            logExtractionState: expect.objectContaining({
              lastExecutionTimestamp: effectiveWindowEnd,
            }),
          })
        );
      });

      it('bypasses the sub-window cap when specificWindow is provided', async () => {
        const fromDate = '2024-01-01T00:00:00.000Z';
        const toDate = '2024-01-01T23:59:00.000Z'; // 24h, far exceeds the 5m default cap

        const globalState = {
          logsExtraction: LogExtractionConfig.parse({
            lookbackPeriod: '3h',
            delay: '1m',
            maxTimeWindowSize: '5m',
          }),
        } as EntityStoreGlobalState;
        setGlobalState(mockGlobalStateClient, globalState);
        mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
          createMockEngineDescriptor('user') as Awaited<
            ReturnType<EngineDescriptorClient['findOrThrow']>
          >
        );
        mockDataViewsService.get.mockResolvedValue({
          getIndexPattern: jest.fn().mockReturnValue('logs-*'),
        } as any);
        mockExecuteEsqlQuery.mockResolvedValue(mockLogPaginationCursorProbeEmpty());

        await client.extractLogs('user', {
          specificWindow: { fromDateISO: fromDate, toDateISO: toDate },
        });

        // A single probe over the full user-supplied window (no sub-window splitting), plus its
        // follow-up sweep extraction; specificWindow mode never persists to the engine descriptor.
        expect(mockExecuteEsqlQuery).toHaveBeenCalledTimes(2);
        const probeQuery = mockExecuteEsqlQuery.mock.calls[0][0].query;
        expect(probeQuery).toContain(fromDate);
        expect(probeQuery).toContain(toDate);
        // specificWindow runs do not touch the engine descriptor.
        expect(mockEngineDescriptorClient.update).not.toHaveBeenCalled();
      });

      it('passes monotonically advancing fromDateISO/toDateISO across sub-windows', async () => {
        // Window=15m, cap=5m, grace=30s → 3 sub-windows.
        setupCapTest({
          lastExecutionTimestamp: '2025-01-15T11:44:00.000Z',
          maxTimeWindowSize: '5m',
        });

        await client.extractLogs('user');

        // Each sub-window's terminal empty probe now also triggers a follow-up sweep extraction
        // (same bounds as the probe), so calls interleave as [probe, sweep] per sub-window —
        // index 0/2/4 are the probes, index 1/3/5 the sweeps.
        expect(mockExecuteEsqlQuery).toHaveBeenCalledTimes(6);

        const subWindow1 = mockExecuteEsqlQuery.mock.calls[0][0].query;
        expect(subWindow1).toContain('2025-01-15T11:44:00.000Z');
        expect(subWindow1).toContain('2025-01-15T11:49:00.000Z');

        const subWindow2 = mockExecuteEsqlQuery.mock.calls[2][0].query;
        expect(subWindow2).toContain('2025-01-15T11:49:00.000Z');
        expect(subWindow2).toContain('2025-01-15T11:54:00.000Z');

        const subWindow3 = mockExecuteEsqlQuery.mock.calls[4][0].query;
        expect(subWindow3).toContain('2025-01-15T11:54:00.000Z');
        expect(subWindow3).toContain(effectiveWindowEnd);
      });
    });
  });

  describe('saved Security data view index patterns', () => {
    const dataViewReturning = (indexPattern: string) =>
      ({ getIndexPattern: jest.fn().mockReturnValue(indexPattern) }) as any;

    const queriesOfRun = () => mockExecuteEsqlQuery.mock.calls.map(([{ query }]) => query);

    beforeEach(() => {
      mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
        createMockEngineDescriptor('user') as Awaited<
          ReturnType<EngineDescriptorClient['findOrThrow']>
        >
      );
      mockExecuteEsqlQuery.mockResolvedValue(mockLogPaginationCursorProbeEmpty());
    });

    describe('when a list is saved', () => {
      beforeEach(() => {
        mockGlobalStateClient.findDataViewIndexPatterns.mockResolvedValue(['logs-*']);
      });

      it('extracts only from the saved list when the data view was edited to add more', async () => {
        mockDataViewsService.get.mockResolvedValue(dataViewReturning('logs-*,restricted-*'));

        await client.extractLogs('user');

        const queries = queriesOfRun();
        expect(queries.length).toBeGreaterThan(0);
        expect(queries.some((q) => q.includes('logs-*'))).toBe(true);
        expect(queries.every((q) => !q.includes('restricted-'))).toBe(true);
      });

      it('does not read the data view or save anything', async () => {
        mockDataViewsService.get.mockResolvedValue(dataViewReturning('logs-*,restricted-*'));

        await client.extractLogs('user');

        expect(mockDataViewsService.get).not.toHaveBeenCalled();
        expect(mockGlobalStateClient.saveDataViewIndexPatternsIfMissing).not.toHaveBeenCalled();
      });

      it('keeps cluster-prefixed patterns and splits them from local ones', async () => {
        mockGlobalStateClient.findDataViewIndexPatterns.mockResolvedValue([
          'logs-*',
          'remote_cluster:logs-*',
        ]);

        const { localIndexPatterns, remoteIndexPatterns } =
          await client.getLocalAndRemoteIndexPatterns();

        expect(localIndexPatterns).toContain('logs-*');
        expect(remoteIndexPatterns).toContain('remote_cluster:logs-*');
        expect(mockDataViewsService.get).not.toHaveBeenCalled();
      });

      it('lets additional index patterns add to the saved list', async () => {
        const { localIndexPatterns } = await client.getLocalAndRemoteIndexPatterns(['custom-*']);

        expect(localIndexPatterns).toEqual(expect.arrayContaining(['logs-*', 'custom-*']));
      });

      it('answers the privilege check from the saved list, not the data view', async () => {
        mockDataViewsService.get.mockResolvedValue(dataViewReturning('logs-*,restricted-*'));

        const indexPatterns = await client.getLocalIndexPatterns();

        expect(indexPatterns).toContain('logs-*');
        expect(indexPatterns).not.toContain('restricted-*');
      });
    });

    describe('when no list is saved yet (an install that predates it)', () => {
      it('saves the data view patterns once on the first run and uses them', async () => {
        mockDataViewsService.get.mockResolvedValue(dataViewReturning('logs-*,filebeat-*'));

        await client.extractLogs('user');

        expect(mockGlobalStateClient.saveDataViewIndexPatternsIfMissing).toHaveBeenCalledTimes(1);
        expect(mockGlobalStateClient.saveDataViewIndexPatternsIfMissing).toHaveBeenCalledWith([
          'logs-*',
          'filebeat-*',
        ]);
        expect(queriesOfRun().some((q) => q.includes('filebeat-*'))).toBe(true);
      });

      it('logs the saved patterns so an admin can review them', async () => {
        mockDataViewsService.get.mockResolvedValue(dataViewReturning('logs-*,filebeat-*'));

        await client.extractLogs('user');

        expect(mockLogger.info).toHaveBeenCalledWith(expect.stringContaining('logs-*, filebeat-*'));
      });

      it('does not log a save when another run saved its list first, and uses that list', async () => {
        mockGlobalStateClient.findDataViewIndexPatterns
          .mockResolvedValueOnce(undefined)
          .mockResolvedValueOnce(['metrics-*']);
        mockGlobalStateClient.saveDataViewIndexPatternsIfMissing.mockResolvedValue(false);
        mockDataViewsService.get.mockResolvedValue(dataViewReturning('logs-*'));

        await client.extractLogs('user');

        expect(mockLogger.info).not.toHaveBeenCalledWith(
          expect.stringContaining('Saved the Security data view')
        );
        const queries = queriesOfRun();
        expect(queries.some((q) => q.includes('metrics-*'))).toBe(true);
        expect(queries.every((q) => !q.includes('logs-*'))).toBe(true);
      });

      it('falls back to logs-* without saving when the data view does not exist', async () => {
        mockDataViewsService.get.mockRejectedValue(
          SavedObjectsErrorHelpers.createGenericNotFoundError('index-pattern', 'security-solution')
        );

        await client.extractLogs('user');

        expect(queriesOfRun().some((q) => q.includes('logs-*'))).toBe(true);
        expect(mockGlobalStateClient.saveDataViewIndexPatternsIfMissing).not.toHaveBeenCalled();
      });

      it('falls back to logs-* without saving when reading the data view fails', async () => {
        mockDataViewsService.get.mockRejectedValue(new Error('es unavailable'));

        await client.extractLogs('user');

        expect(queriesOfRun().some((q) => q.includes('logs-*'))).toBe(true);
        expect(mockGlobalStateClient.saveDataViewIndexPatternsIfMissing).not.toHaveBeenCalled();
      });
    });

    describe('readDataViewIndexPatterns', () => {
      it('returns the data view patterns', async () => {
        mockDataViewsService.get.mockResolvedValue(dataViewReturning('logs-*,filebeat-*'));

        await expect(client.readDataViewIndexPatterns()).resolves.toEqual(['logs-*', 'filebeat-*']);
      });

      it('returns undefined when the data view does not exist', async () => {
        mockDataViewsService.get.mockRejectedValue(
          SavedObjectsErrorHelpers.createGenericNotFoundError('index-pattern', 'security-solution')
        );

        await expect(client.readDataViewIndexPatterns()).resolves.toBeUndefined();
      });

      it('returns undefined when reading fails', async () => {
        mockDataViewsService.get.mockRejectedValue(new Error('es unavailable'));

        await expect(client.readDataViewIndexPatterns()).resolves.toBeUndefined();
      });
    });

    describe('an explicit list', () => {
      it('is used instead of both the saved list and the data view', async () => {
        mockGlobalStateClient.findDataViewIndexPatterns.mockResolvedValue(['saved-*']);
        mockDataViewsService.get.mockResolvedValue(dataViewReturning('live-*'));

        const indexPatterns = await client.getLocalIndexPatterns([], [], ['checked-*']);

        expect(indexPatterns).toContain('checked-*');
        expect(indexPatterns).not.toContain('saved-*');
        expect(indexPatterns).not.toContain('live-*');
        expect(mockDataViewsService.get).not.toHaveBeenCalled();
      });
    });

    describe('when the caller cannot read the global state saved object', () => {
      it('still answers the privilege check from the saved list through the system reader', async () => {
        mockGlobalStateClient.findDataViewIndexPatterns.mockRejectedValue(
          new Error('Unauthorized to get entity-store-global-state')
        );
        const dataViewSourcesReader = {
          findDataViewIndexPatterns: jest.fn().mockResolvedValue(['logs-*']),
        };
        mockDataViewsService.get.mockResolvedValue(dataViewReturning('logs-*,restricted-*'));
        const clientWithReader = new LogsExtractionClient({
          logger: mockLogger,
          namespace: 'default',
          esClient: mockEsClient,
          dataViewsService: mockDataViewsService,
          engineDescriptorClient: mockEngineDescriptorClient as unknown as EngineDescriptorClient,
          globalStateClient: mockGlobalStateClient as unknown as EntityStoreGlobalStateClient,
          dataViewSourcesReader,
        });

        const indexPatterns = await clientWithReader.getLocalIndexPatterns();

        expect(indexPatterns).toContain('logs-*');
        expect(indexPatterns).not.toContain('restricted-*');
      });
    });

    describe('updateConfig', () => {
      it('replaces the saved list when one is given', async () => {
        await client.updateConfig(undefined, undefined, ['metrics-*']);

        expect(mockGlobalStateClient.update).toHaveBeenCalledWith(
          expect.objectContaining({ dataViewIndexPatterns: ['metrics-*'] })
        );
      });

      it('leaves the saved list out of the update when none is given', async () => {
        await client.updateConfig({ docsLimit: 5 });

        expect(mockGlobalStateClient.update).toHaveBeenCalledWith(
          expect.not.objectContaining({ dataViewIndexPatterns: expect.anything() })
        );
      });
    });
  });

  describe('getLocalAndRemoteIndexPatterns', () => {
    it('should split local and cluster-prefixed remote index patterns', async () => {
      const mockDataView = {
        getIndexPattern: jest
          .fn()
          .mockReturnValue('logs-*,remote_cluster:logs-*,metrics-*,other:filebeat-*'),
      };
      mockDataViewsService.get.mockResolvedValue(mockDataView as any);

      const { localIndexPatterns, remoteIndexPatterns } =
        await client.getLocalAndRemoteIndexPatterns(['custom-index']);

      expect(localIndexPatterns).toContain('logs-*');
      expect(localIndexPatterns).toContain('metrics-*');
      expect(localIndexPatterns).toContain('custom-index');
      expect(localIndexPatterns).not.toContain('remote_cluster:logs-*');
      expect(localIndexPatterns).not.toContain('other:filebeat-*');

      expect(remoteIndexPatterns).toContain('remote_cluster:logs-*');
      expect(remoteIndexPatterns).toContain('other:filebeat-*');
      expect(remoteIndexPatterns).not.toContain('logs-*');
      expect(remoteIndexPatterns).not.toContain('metrics-*');
    });

    it('drops internal ES|QL view includes from local and remote pattern lists', async () => {
      const mockDataView = {
        getIndexPattern: jest
          .fn()
          .mockReturnValue(
            'logs-*,$.alert-actions,kayak-f86d55:$.rule-events,remote_cluster:logs-*'
          ),
      };
      mockDataViewsService.get.mockResolvedValue(mockDataView as any);

      const { localIndexPatterns, remoteIndexPatterns } =
        await client.getLocalAndRemoteIndexPatterns();

      expect(localIndexPatterns).toContain('logs-*');
      expect(localIndexPatterns).not.toContain('$.alert-actions');
      expect(remoteIndexPatterns).toContain('remote_cluster:logs-*');
      expect(remoteIndexPatterns).not.toContain('kayak-f86d55:$.rule-events');
    });

    it('should exclude alerts index from both local and remote', async () => {
      const mockDataView = {
        getIndexPattern: jest.fn().mockReturnValue('logs-*,.alerts-security.alerts-default'),
      };
      mockDataViewsService.get.mockResolvedValue(mockDataView as any);

      const { localIndexPatterns, remoteIndexPatterns } =
        await client.getLocalAndRemoteIndexPatterns();

      expect(localIndexPatterns).not.toContain('.alerts-security.alerts-default');
      expect(remoteIndexPatterns).not.toContain('.alerts-security.alerts-default');
    });

    it('adds an excluded pattern to localIndexPatterns', async () => {
      const mockDataView = {
        getIndexPattern: jest.fn().mockReturnValue('logs-*,metrics-*'),
      };
      mockDataViewsService.get.mockResolvedValue(mockDataView as any);

      const { localIndexPatterns, remoteIndexPatterns } =
        await client.getLocalAndRemoteIndexPatterns([], ['logs-proxy-*', 'metrics-debug']);

      expect(localIndexPatterns).toContain('-logs-proxy-*');
      expect(localIndexPatterns).toContain('-metrics-debug');
      expect(remoteIndexPatterns).not.toContain('-logs-proxy-*');
    });

    it('adds an excluded pattern to remoteIndexPatterns', async () => {
      const mockDataView = {
        getIndexPattern: jest.fn().mockReturnValue('remote_cluster:logs-*'),
      };
      mockDataViewsService.get.mockResolvedValue(mockDataView as any);

      const { localIndexPatterns, remoteIndexPatterns } =
        await client.getLocalAndRemoteIndexPatterns([], ['remote_cluster:logs-proxy-*']);

      expect(remoteIndexPatterns).toContain('-remote_cluster:logs-proxy-*');
      expect(localIndexPatterns).not.toContain('-remote_cluster:logs-proxy-*');
    });

    it('adds an excluded pattern after the included ones', async () => {
      const mockDataView = {
        getIndexPattern: jest.fn().mockReturnValue('logs-*'),
      };
      mockDataViewsService.get.mockResolvedValue(mockDataView as any);

      const { localIndexPatterns } = await client.getLocalAndRemoteIndexPatterns(
        [],
        ['logs-proxy-*']
      );

      const includeIdx = localIndexPatterns.indexOf('logs-*');
      const excludeIdx = localIndexPatterns.indexOf('-logs-proxy-*');
      expect(includeIdx).toBeGreaterThanOrEqual(0);
      expect(excludeIdx).toBeGreaterThan(includeIdx);
    });
  });

  describe('getLocalIndexPatterns', () => {
    it('forwards excludedIndexPatterns and includes local negations only', async () => {
      const mockDataView = {
        getIndexPattern: jest.fn().mockReturnValue('logs-*,remote_cluster:logs-*'),
      };
      mockDataViewsService.get.mockResolvedValue(mockDataView as any);

      const indexPatterns = await client.getLocalIndexPatterns(
        [],
        ['logs-proxy-*', 'remote_cluster:logs-debug-*']
      );

      expect(indexPatterns).toContain('-logs-proxy-*');
      // Cluster-prefixed excludes are routed to remote and not returned here
      expect(indexPatterns).not.toContain('-remote_cluster:logs-debug-*');
      // remote includes are also not returned
      expect(indexPatterns).not.toContain('remote_cluster:logs-*');
      // View exclusions are query-only (`*:-\$.*` is not a privilege target)
      expect(indexPatterns).not.toContain('*:-$.*');
    });
  });

  describe('updateConfig', () => {
    it('should merge provided params over current config and persist via globalStateClient', async () => {
      await client.updateConfig({ delay: '5m' });

      expect(mockGlobalStateClient.update).toHaveBeenCalledWith({
        logsExtraction: expect.objectContaining({ delay: '5m' }),
      });
    });

    it('should return the merged config', async () => {
      const result = await client.updateConfig({ delay: '5m', frequency: '2m' });

      expect(result.delay).toBe('5m');
      expect(result.frequency).toBe('2m');
    });

    it('should preserve existing config values not present in params', async () => {
      // createMockGlobalStateClient sets lookbackPeriod to '3h'
      const result = await client.updateConfig({ delay: '5m' });

      expect(result.lookbackPeriod).toBe('3h');
    });

    it('should apply defaults for any config fields absent from both params and current state', async () => {
      // logsExtraction from mock has all fields set via LogExtractionConfig.parse
      // providing no params should keep the full config intact
      const result = await client.updateConfig({});

      expect(result.delay).toBe('1m');
      expect(result.lookbackPeriod).toBe('3h');
      expect(result.docsLimit).toBe(10000);
    });

    it('should update multiple fields at once', async () => {
      const result = await client.updateConfig({
        additionalIndexPatterns: ['custom-logs-*'],
        lookbackPeriod: '6h',
        delay: '30s',
        frequency: '1m',
        docsLimit: 5000,
        fieldHistoryLength: 5,
      });

      expect(result.additionalIndexPatterns).toEqual(['custom-logs-*']);
      expect(result.lookbackPeriod).toBe('6h');
      expect(result.delay).toBe('30s');
      expect(result.frequency).toBe('1m');
      expect(result.docsLimit).toBe(5000);
      expect(result.fieldHistoryLength).toBe(5);
    });

    it('should throw when global state is not found', async () => {
      const notFoundError = new Error('No global state found for this namespace');
      mockGlobalStateClient.update.mockRejectedValue(notFoundError);

      await expect(client.updateConfig({ delay: '5m' })).rejects.toThrow(
        'No global state found for this namespace'
      );
    });
  });

  describe('updateTypeConfig', () => {
    beforeEach(() => {
      mockEngineDescriptorClient.findOrThrow.mockResolvedValue({
        logExtractionConfig: { frequency: '10m' },
        nonPriorityLogExtractionConfig: { frequency: '5m', samplingRate: null },
      } as unknown as Awaited<ReturnType<EngineDescriptorClient['findOrThrow']>>);
    });

    // The descriptor update deep-merges nested objects, so the block goes to the saved object
    // untouched. Rebuilding it from a prior read would drop a concurrent writer's fields.
    it('should pass each block through without reading the descriptor first', async () => {
      await client.updateTypeConfig('user', {
        nonPriorityOverride: { samplingRate: null },
      });

      expect(mockEngineDescriptorClient.update).toHaveBeenCalledWith('user', {
        nonPriorityLogExtractionConfig: { samplingRate: null },
      });
    });

    it('should only write the blocks present in the request', async () => {
      await client.updateTypeConfig('user', { logExtraction: { frequency: '30m' } });

      expect(mockEngineDescriptorClient.update).toHaveBeenCalledWith('user', {
        logExtractionConfig: { frequency: '30m' },
      });
    });

    // `{}` does not recurse in mergeForUpdate, so writing it would replace the stored object.
    it('should skip an empty block instead of writing it', async () => {
      await client.updateTypeConfig('user', { nonPriorityOverride: {} });

      expect(mockEngineDescriptorClient.update).not.toHaveBeenCalled();
    });

    it('should return the stored config read back after the write', async () => {
      const result = await client.updateTypeConfig('user', {
        nonPriorityOverride: { samplingRate: null },
      });

      expect(result).toEqual({
        logExtractionConfig: { frequency: '10m' },
        nonPriorityLogExtractionConfig: { frequency: '5m', samplingRate: null },
      });
    });

    it('should propagate a not found error for an uninstalled engine', async () => {
      mockEngineDescriptorClient.update.mockRejectedValue(new Error('Engine descriptor not found'));

      await expect(
        client.updateTypeConfig('user', { logExtraction: { frequency: '5m' } })
      ).rejects.toThrow('Engine descriptor not found');
    });
  });
});

describe('LogsExtractionClient mid-slice resume', () => {
  const fixedNow = new Date('2025-01-15T12:00:00.000Z');
  const checkpointTimestamp = '2025-01-15T10:00:00.000Z';
  const sliceEndTimestamp = '2025-01-15T10:05:00.000Z';

  /** A probe query aggregates MAX(@timestamp); an extraction query joins the latest index. */
  const isProbeQuery = (query: string) => query.includes('MAX(@timestamp)');
  const isExtractionQuery = (query: string) => query.includes('LOOKUP JOIN');

  const extractionColumns: ESQLSearchResponse['columns'] = [
    { name: '@timestamp', type: 'date' },
    { name: HASHED_ID_FIELD, type: 'keyword' },
    { name: ENGINE_METADATA_UNTYPED_ID_FIELD, type: 'keyword' },
  ];

  let ctx: TestContext;

  const setup = (globalStateOverrides?: GlobalStateLogExtractionOverrides) => {
    ctx = createTestContext(globalStateOverrides);
    ctx.mockDataViewsService.get.mockResolvedValue({
      getIndexPattern: jest.fn().mockReturnValue('logs-*'),
    } as any);
    mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);
  };

  beforeEach(() => {
    jest.useFakeTimers({ now: fixedNow.getTime() });
    setup();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('resumes with the pinned slice end and id cursor, skipping the boundary probe', async () => {
    ctx.mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
      createMockEngineDescriptor('user', {
        checkpointTimestamp,
        paginationId: 'entity-cursor',
        sliceEndTimestamp,
      }) as Awaited<ReturnType<EngineDescriptorClient['findOrThrow']>>
    );
    mockExecuteEsqlQuery
      // resumed slice: extraction directly, no probe (1 row < docsLimit → slice done)
      .mockResolvedValueOnce({
        columns: extractionColumns,
        values: [['2025-01-15T10:02:00.000Z', 'hash3', 'entity3']],
      })
      // probe for the next slice: empty (sampled → follow-up sweep extraction)
      .mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty())
      .mockResolvedValueOnce({ columns: [], values: [] });

    const result = await ctx.client.extractLogs('user');

    expect(result.success).toBe(true);
    const queries = mockExecuteEsqlQuery.mock.calls.map(([{ query }]) => query);
    // First query re-enters the slice: an extraction bounded by the persisted slice end,
    // paginating past the persisted id cursor; the probe is not re-run for this slice.
    expect(isExtractionQuery(queries[0])).toBe(true);
    expect(queries[0]).toContain(`@timestamp <= TO_DATETIME("${sliceEndTimestamp}")`);
    expect(queries[0]).toContain('> "entity-cursor"');
    expect(isProbeQuery(queries[1])).toBe(true);
    expect(ctx.mockLogger.warn).toHaveBeenCalledWith(expect.stringContaining('Resuming mid-slice'));
  });

  it('discards an id cursor persisted without a pinned slice end and re-processes the slice', async () => {
    ctx.mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
      createMockEngineDescriptor('user', {
        checkpointTimestamp,
        paginationId: 'stale-cursor',
      }) as Awaited<ReturnType<EngineDescriptorClient['findOrThrow']>>
    );
    mockExtractSuccessSequence({ columns: extractionColumns, values: [] });

    const result = await ctx.client.extractLogs('user');

    expect(result.success).toBe(true);
    const queries = mockExecuteEsqlQuery.mock.calls.map(([{ query }]) => query);
    // Without a pinned slice end the cursor is discarded: probe-first flow from the checkpoint.
    expect(isProbeQuery(queries[0])).toBe(true);
    expect(queries[0]).toContain(checkpointTimestamp);
    expect(queries.every((q) => !q.includes('stale-cursor'))).toBe(true);
    expect(ctx.mockLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('without a pinned slice end')
    );
  });

  it('persists the id cursor and pinned slice end mid-slice, leaving the checkpoint at the slice start', async () => {
    // docsLimit=2 so a full 2-row page saturates the limit and produces an entity cursor.
    setup({ docsLimit: 2 });
    ctx.mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
      createMockEngineDescriptor('user', {
        checkpointTimestamp,
      }) as Awaited<ReturnType<EngineDescriptorClient['findOrThrow']>>
    );
    mockExecuteEsqlQuery
      // probe: saturated slice ending at sliceEndTimestamp (more slices may follow)
      .mockResolvedValueOnce(mockLogPaginationCursorProbeRow(sliceEndTimestamp))
      // entity page 1: 2 rows == docsLimit → pagination continues
      .mockResolvedValueOnce({
        columns: extractionColumns,
        values: [
          ['2025-01-15T10:01:00.000Z', 'hash1', 'entity1'],
          ['2025-01-15T10:02:00.000Z', 'hash2', 'entity2'],
        ],
      })
      // entity page 2: empty → slice done
      .mockResolvedValueOnce({ columns: extractionColumns, values: [] })
      // probe for next slice: empty → sweep extraction → done
      .mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty())
      .mockResolvedValueOnce({ columns: extractionColumns, values: [] });

    const result = await ctx.client.extractLogs('user');

    expect(result.success).toBe(true);
    const stateUpdates = ctx.mockEngineDescriptorClient.update.mock.calls
      .map(([, update]) => update.logExtractionState)
      .filter(Boolean);
    // Mid-slice persist: id cursor + pinned end, checkpoint untouched at the slice start.
    expect(stateUpdates[0]).toMatchObject({
      checkpointTimestamp,
      paginationId: 'entity2',
      sliceEndTimestamp,
    });
    // Slice completion: checkpoint advances to the slice end, both cursors cleared.
    expect(stateUpdates[1]).toMatchObject({
      checkpointTimestamp: sliceEndTimestamp,
      paginationId: null,
      sliceEndTimestamp: null,
    });
  });

  it('pins the window start as the checkpoint on a first-ever cycle so the resume lower bound cannot drift', async () => {
    setup({ docsLimit: 2 });
    // Fresh engine: no checkpoint and no lastExecutionTimestamp, so the window start falls back
    // to now - lookbackPeriod (09:00 at the frozen clock) - a value that moves between runs.
    ctx.mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
      createMockEngineDescriptor('user') as Awaited<
        ReturnType<EngineDescriptorClient['findOrThrow']>
      >
    );
    const lookbackStartAtRun1 = '2025-01-15T09:00:00.000Z';

    // Run 1: probe pins the slice end, page 1 persists the cursor, the run dies on page 2.
    mockExecuteEsqlQuery
      .mockResolvedValueOnce(mockLogPaginationCursorProbeRow(sliceEndTimestamp))
      .mockResolvedValueOnce({
        columns: extractionColumns,
        values: [
          ['2025-01-15T09:01:00.000Z', 'hash1', 'entity1'],
          ['2025-01-15T09:02:00.000Z', 'hash2', 'entity2'],
        ],
      })
      .mockRejectedValueOnce(new Error('crash mid-slice on first-ever cycle'));

    const run1 = await ctx.client.extractLogs('user');
    expect(run1.success).toBe(false);

    const persistedState = ctx.mockEngineDescriptorClient.update.mock.calls
      .map(([, update]) => update.logExtractionState)
      .filter((s) => s?.paginationId)
      .at(-1)!;
    // The slice start is pinned even though the engine state held no checkpoint.
    expect(persistedState.checkpointTimestamp).toBe(lookbackStartAtRun1);

    // Advance the clock: a re-derived now - lookbackPeriod would now be 09:02, not 09:00.
    jest.setSystemTime(new Date('2025-01-15T12:02:00.000Z'));

    // Run 2 resumes from the persisted state.
    ctx.mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
      createMockEngineDescriptor('user', {
        checkpointTimestamp: persistedState.checkpointTimestamp!,
        paginationId: persistedState.paginationId!,
        sliceEndTimestamp: persistedState.sliceEndTimestamp!,
      }) as Awaited<ReturnType<EngineDescriptorClient['findOrThrow']>>
    );
    mockExecuteEsqlQuery
      .mockResolvedValueOnce({ columns: extractionColumns, values: [] })
      .mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty())
      .mockResolvedValueOnce({ columns: extractionColumns, values: [] });

    const run2 = await ctx.client.extractLogs('user');
    expect(run2.success).toBe(true);

    // The resumed slice re-runs with run 1's exact bounds: the pinned start, not the drifted one.
    const run2FirstQuery = mockExecuteEsqlQuery.mock.calls.at(-3)![0].query;
    expect(isExtractionQuery(run2FirstQuery)).toBe(true);
    expect(run2FirstQuery).toContain(`@timestamp >= TO_DATETIME("${lookbackStartAtRun1}")`);
    expect(run2FirstQuery).toContain(`@timestamp <= TO_DATETIME("${sliceEndTimestamp}")`);
  });

  it.each(['user', 'host', 'service', 'generic'] as const)(
    'resume determinism for %s: no entity skipped or duplicated across an interrupted run and its resume',
    async (entityType) => {
      setup({ docsLimit: 2 });
      ctx.mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
        createMockEngineDescriptor(entityType, {
          checkpointTimestamp,
        }) as Awaited<ReturnType<EngineDescriptorClient['findOrThrow']>>
      );

      const ingestedIds: string[] = [];
      mockIngestEntities.mockImplementation(async ({ esqlResponse }) => {
        const idIdx = esqlResponse.columns.findIndex(
          ({ name }) => name === ENGINE_METADATA_UNTYPED_ID_FIELD
        );
        esqlResponse.values.forEach((row) => {
          if (row[idIdx]) {
            ingestedIds.push(String(row[idIdx]));
          }
        });
        return NO_INGEST_CHANGES;
      });

      // Run 1: probe pins the slice end, page 1 ingests entity1+entity2 and persists the
      // cursor, then the run dies mid-slice on the page-2 query.
      mockExecuteEsqlQuery
        .mockResolvedValueOnce(mockLogPaginationCursorProbeRow(sliceEndTimestamp))
        .mockResolvedValueOnce({
          columns: extractionColumns,
          values: [
            ['2025-01-15T10:01:00.000Z', 'hash1', 'entity1'],
            ['2025-01-15T10:02:00.000Z', 'hash2', 'entity2'],
          ],
        })
        .mockRejectedValueOnce(new Error('node restarted mid-slice'));

      const run1 = await ctx.client.extractLogs(entityType);
      expect(run1.success).toBe(false);

      // The state a real deployment would resume from: the last persisted mid-slice cursor.
      const persistedState = ctx.mockEngineDescriptorClient.update.mock.calls
        .map(([, update]) => update.logExtractionState)
        .filter((s) => s?.paginationId)
        .at(-1)!;
      expect(persistedState).toMatchObject({
        checkpointTimestamp,
        paginationId: 'entity2',
        sliceEndTimestamp,
      });

      // Run 2: resumes the same slice from the persisted cursor.
      ctx.mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
        createMockEngineDescriptor(entityType, {
          checkpointTimestamp: persistedState.checkpointTimestamp ?? undefined,
          paginationId: persistedState.paginationId!,
          sliceEndTimestamp: persistedState.sliceEndTimestamp!,
        }) as Awaited<ReturnType<EngineDescriptorClient['findOrThrow']>>
      );
      mockExecuteEsqlQuery
        // resumed slice: remaining page (1 row < docsLimit → slice done)
        .mockResolvedValueOnce({
          columns: extractionColumns,
          values: [['2025-01-15T10:03:00.000Z', 'hash3', 'entity3']],
        })
        .mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty())
        .mockResolvedValueOnce({ columns: extractionColumns, values: [] });

      const run2 = await ctx.client.extractLogs(entityType);
      expect(run2.success).toBe(true);

      // The resumed extraction reuses the pinned bounds and pages past the persisted cursor.
      const run2FirstQuery = mockExecuteEsqlQuery.mock.calls.at(-3)![0].query;
      expect(isExtractionQuery(run2FirstQuery)).toBe(true);
      expect(run2FirstQuery).toContain(`@timestamp <= TO_DATETIME("${sliceEndTimestamp}")`);
      expect(run2FirstQuery).toContain('> "entity2"');

      // The union across both runs covers every entity exactly once: no skips, no duplicates.
      expect(ingestedIds).toEqual(['entity1', 'entity2', 'entity3']);
    }
  );

  it('after a failed refresh, the next run resumes inside the slice and refreshes once it is done', async () => {
    setup({ docsLimit: 2 });
    ctx.mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
      createMockEngineDescriptor('user', { checkpointTimestamp }) as Awaited<
        ReturnType<EngineDescriptorClient['findOrThrow']>
      >
    );
    const ingestedIds: string[] = [];
    // In run 1 every row is new. In run 2 the rows that run 1 wrote are identical, so they are no-ops.
    let isRewrite = false;
    mockIngestEntities.mockImplementation(async ({ esqlResponse }) => {
      const idIdx = esqlResponse.columns.findIndex(
        ({ name }) => name === ENGINE_METADATA_UNTYPED_ID_FIELD
      );
      esqlResponse.values.forEach((row) => ingestedIds.push(String(row[idIdx])));
      const rows = esqlResponse.values.length;
      return isRewrite
        ? { created: 0, updated: 0, noop: rows }
        : { created: rows, updated: 0, noop: 0 };
    });
    ctx.mockRefresh.mockRejectedValue(new Error('refresh failed'));

    // Run 1: page 1 is full and persists the cursor. Page 2 is short and is written, so the slice
    // is done, and then the refresh at the end of the slice fails, also after its retries.
    mockExecuteEsqlQuery
      .mockResolvedValueOnce(mockLogPaginationCursorProbeRow(sliceEndTimestamp))
      .mockResolvedValueOnce({
        columns: extractionColumns,
        values: [
          ['2025-01-15T10:01:00.000Z', 'hash1', 'entity1'],
          ['2025-01-15T10:02:00.000Z', 'hash2', 'entity2'],
        ],
      })
      .mockResolvedValueOnce({
        columns: extractionColumns,
        values: [['2025-01-15T10:03:00.000Z', 'hash3', 'entity3']],
      });

    const run1Promise = ctx.client.extractLogs('user');
    // The refresh is tried 3 times, with 0.5 s and then 1 s between the attempts.
    await jest.advanceTimersByTimeAsync(2000);
    const run1 = await run1Promise;
    expect(run1.success).toBe(false);

    // The last state saved is still the cursor of page 1: the slice was not marked as done.
    const persistedState = ctx.mockEngineDescriptorClient.update.mock.calls
      .map(([, update]) => update.logExtractionState)
      .filter(Boolean)
      .at(-1)!;
    expect(persistedState).toMatchObject({
      checkpointTimestamp,
      paginationId: 'entity2',
      sliceEndTimestamp,
    });

    // Run 2 resumes from that state. It reads the last page again and this time the refresh works.
    isRewrite = true;
    ctx.mockRefresh.mockResolvedValue({ _shards: { total: 1, successful: 1, failed: 0 } });
    ctx.mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
      createMockEngineDescriptor('user', {
        checkpointTimestamp: persistedState.checkpointTimestamp ?? undefined,
        paginationId: persistedState.paginationId!,
        sliceEndTimestamp: persistedState.sliceEndTimestamp!,
      }) as Awaited<ReturnType<EngineDescriptorClient['findOrThrow']>>
    );
    mockExecuteEsqlQuery
      .mockResolvedValueOnce({
        columns: extractionColumns,
        values: [['2025-01-15T10:03:00.000Z', 'hash3', 'entity3']],
      })
      .mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty())
      .mockResolvedValueOnce({ columns: extractionColumns, values: [] });

    const run2 = await ctx.client.extractLogs('user');
    expect(run2.success).toBe(true);

    const resumedQuery = mockExecuteEsqlQuery.mock.calls.at(-3)![0].query;
    expect(resumedQuery).toContain('> "entity2"');
    expect(resumedQuery).toContain(`@timestamp <= TO_DATETIME("${sliceEndTimestamp}")`);
    // The last page of run 1 is written again. That is safe because the upserts are idempotent.
    expect(ingestedIds).toEqual(['entity1', 'entity2', 'entity3', 'entity3']);
    // Three failed attempts in run 1 and one successful refresh in run 2, although every write of
    // run 2 was a no-op.
    expect(ctx.mockRefresh).toHaveBeenCalledTimes(4);
  });

  it('refreshes a resumed slice even when no row is left to write', async () => {
    ctx.mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
      createMockEngineDescriptor('user', {
        checkpointTimestamp,
        paginationId: 'entity-cursor',
        sliceEndTimestamp,
      }) as Awaited<ReturnType<EngineDescriptorClient['findOrThrow']>>
    );
    mockExecuteEsqlQuery
      // The resumed slice has no row after the cursor. Run 1 wrote the last page before it failed.
      .mockResolvedValueOnce({ columns: extractionColumns, values: [] })
      .mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty())
      .mockResolvedValueOnce({ columns: extractionColumns, values: [] });

    const result = await ctx.client.extractLogs('user');

    expect(result.success).toBe(true);
    // Only the resumed slice refreshes. The empty slice that follows has nothing to make searchable.
    expect(ctx.mockRefresh).toHaveBeenCalledTimes(1);
  });
});

const fixedNow = new Date('2025-01-15T12:00:00.000Z');

const extractionColumns: ESQLSearchResponse['columns'] = [
  { name: '@timestamp', type: 'date' },
  { name: HASHED_ID_FIELD, type: 'keyword' },
  { name: ENGINE_METADATA_UNTYPED_ID_FIELD, type: 'keyword' },
];

function createContextWithMode(mode: ExtractionMode) {
  jest.clearAllMocks();
  mockExecuteEsqlQuery.mockReset();
  mockIngestEntities.mockReset();
  // mockReset drops the implementation, so without a default the mock resolves to undefined and
  // the client's `const { created, updated, noop } = await ingestEntities(...)` throws.
  mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);

  const mockLogger = loggerMock.create();
  const mockEsClient = {
    indices: {
      resolveIndex: jest.fn().mockResolvedValue({ indices: [], aliases: [], data_streams: [] }),
      refresh: jest.fn().mockResolvedValue({}),
    },
  } as unknown as jest.Mocked<ElasticsearchClient>;
  const mockDataViewsService = {
    get: jest.fn().mockResolvedValue({ getIndexPattern: jest.fn().mockReturnValue('logs-*') }),
  } as unknown as jest.Mocked<DataViewsService>;
  const mockEngineDescriptorClient: jest.Mocked<
    Pick<EngineDescriptorClient, 'findOrThrow' | 'update'>
  > = {
    findOrThrow: jest.fn(),
    update: jest.fn().mockResolvedValue({}),
  };
  const mockGlobalStateClient = createMockGlobalStateClient();

  const client = new LogsExtractionClient({
    logger: mockLogger,
    namespace: 'default',
    esClient: mockEsClient,
    dataViewsService: mockDataViewsService,
    engineDescriptorClient: mockEngineDescriptorClient as unknown as EngineDescriptorClient,
    globalStateClient: mockGlobalStateClient as unknown as EntityStoreGlobalStateClient,
    dataViewSourcesReader: mockGlobalStateClient,
    extractionMode: mode,
  });

  return { client, mockEngineDescriptorClient, mockDataViewsService, mockGlobalStateClient };
}

describe('LogsExtractionClient extraction mode cursor routing', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: fixedNow.getTime() });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('nonPriority mode writes nonPriorityLogExtractionState on mid-run and end-of-run persists', async () => {
    const { client, mockEngineDescriptorClient } = createContextWithMode(
      EXTRACTION_MODE.nonPriority
    );
    mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
      createMockEngineDescriptor('user') as Awaited<
        ReturnType<EngineDescriptorClient['findOrThrow']>
      >
    );
    mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);
    // probe → extraction (1 row, non-final) → empty probe (end of window) → sweep
    mockExecuteEsqlQuery
      .mockResolvedValueOnce(mockLogPaginationCursorProbeRow('2025-01-15T11:00:00.000Z'))
      .mockResolvedValueOnce({
        columns: extractionColumns,
        values: [['2025-01-15T10:30:00.000Z', 'hash1', 'entity1']],
      })
      .mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty())
      .mockResolvedValueOnce({ columns: extractionColumns, values: [] });

    await client.extractLogs('user');

    const updateCalls = mockEngineDescriptorClient.update.mock.calls.map(([, update]) => update);
    // Every update must use nonPriorityLogExtractionState, never logExtractionState.
    expect(updateCalls.every((u) => !('logExtractionState' in u))).toBe(true);
    expect(updateCalls.some((u) => 'nonPriorityLogExtractionState' in u)).toBe(true);
  });

  it('single mode writes logExtractionState — regression guard for the default path', async () => {
    const { client, mockEngineDescriptorClient } = createContextWithMode(EXTRACTION_MODE.single);
    mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
      createMockEngineDescriptor('user') as Awaited<
        ReturnType<EngineDescriptorClient['findOrThrow']>
      >
    );
    mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);
    mockExtractSuccessSequence({ columns: extractionColumns, values: [] });

    await client.extractLogs('user');

    const updateCalls = mockEngineDescriptorClient.update.mock.calls.map(([, update]) => update);
    expect(updateCalls.every((u) => !('nonPriorityLogExtractionState' in u))).toBe(true);
  });

  /**
   * Each process is gated on its own status field. Sharing one would mean stopping either process
   * stopped both, since extraction refuses to run when its status is not 'started'.
   */
  it.each([
    [EXTRACTION_MODE.single, 'status'],
    [EXTRACTION_MODE.priority, 'status'],
    [EXTRACTION_MODE.nonPriority, 'nonPriorityStatus'],
  ] as const)('%s mode is gated on %s alone', async (mode, ownStatusField) => {
    const { client, mockEngineDescriptorClient } = createContextWithMode(mode);
    // Stop the *other* process; this one must still run.
    const otherStopped =
      ownStatusField === 'status'
        ? { nonPriorityStatus: ENGINE_STATUS.STOPPED }
        : { status: ENGINE_STATUS.STOPPED };
    mockEngineDescriptorClient.findOrThrow.mockResolvedValue({
      ...createMockEngineDescriptor('user'),
      ...otherStopped,
    } as Awaited<ReturnType<EngineDescriptorClient['findOrThrow']>>);
    mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);
    mockExtractSuccessSequence({ columns: extractionColumns, values: [] });

    const result = await client.extractLogs('user');

    expect(result.success).toBe(true);
  });

  it('nonPriority mode does not run when only its own status is stopped', async () => {
    const { client, mockEngineDescriptorClient } = createContextWithMode(
      EXTRACTION_MODE.nonPriority
    );
    mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
      createMockEngineDescriptor('user', {
        nonPriorityStatus: ENGINE_STATUS.STOPPED,
      }) as Awaited<ReturnType<EngineDescriptorClient['findOrThrow']>>
    );

    const result = await client.extractLogs('user');

    expect(result.success).toBe(false);
    expect(mockEngineDescriptorClient.update).not.toHaveBeenCalled();
  });

  it('nonPriority failures write nonPriorityError and leave the priority error untouched', async () => {
    const { client, mockEngineDescriptorClient } = createContextWithMode(
      EXTRACTION_MODE.nonPriority
    );
    mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
      createMockEngineDescriptor('user') as Awaited<
        ReturnType<EngineDescriptorClient['findOrThrow']>
      >
    );
    mockExecuteEsqlQuery.mockRejectedValue(new Error('non-priority boom'));

    await client.extractLogs('user');

    const updateCalls = mockEngineDescriptorClient.update.mock.calls.map(([, update]) => update);
    expect(updateCalls.some((u) => 'nonPriorityError' in u)).toBe(true);
    expect(updateCalls.every((u) => !('error' in u))).toBe(true);
  });

  it('nonPriority success clears nonPriorityError without clearing the priority error', async () => {
    const { client, mockEngineDescriptorClient } = createContextWithMode(
      EXTRACTION_MODE.nonPriority
    );
    mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
      createMockEngineDescriptor('user') as Awaited<
        ReturnType<EngineDescriptorClient['findOrThrow']>
      >
    );
    mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);
    mockExtractSuccessSequence({ columns: extractionColumns, values: [] });

    await client.extractLogs('user');

    const updateCalls = mockEngineDescriptorClient.update.mock.calls.map(([, update]) => update);
    expect(updateCalls.some((u) => 'nonPriorityError' in u)).toBe(true);
    expect(updateCalls.every((u) => !('error' in u))).toBe(true);
  });

  it('priority mode writes logExtractionState and resumes from the existing checkpoint', async () => {
    const { client, mockEngineDescriptorClient } = createContextWithMode(EXTRACTION_MODE.priority);
    const existingCheckpoint = '2025-01-15T11:30:00.000Z';
    mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
      createMockEngineDescriptor('user', {
        checkpointTimestamp: existingCheckpoint,
        lastExecutionTimestamp: existingCheckpoint,
      }) as Awaited<ReturnType<EngineDescriptorClient['findOrThrow']>>
    );
    mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);
    mockExtractSuccessSequence({ columns: extractionColumns, values: [] });

    await client.extractLogs('user');

    const updateCalls = mockEngineDescriptorClient.update.mock.calls.map(([, update]) => update);
    // priority shares logExtractionState with single — never touches nonPriorityLogExtractionState.
    expect(updateCalls.every((u) => !('nonPriorityLogExtractionState' in u))).toBe(true);
    expect(updateCalls.some((u) => 'logExtractionState' in u)).toBe(true);
    // The first ES|QL query starts from the existing checkpoint, not from lookbackPeriod.
    const firstQuery = mockExecuteEsqlQuery.mock.calls[0][0].query;
    expect(firstQuery).toContain(existingCheckpoint);
  });

  it('nonPriority with a live logExtractionState checkpoint starts from lookbackPeriod, not from the priority cursor', async () => {
    // The priority process has a live checkpoint; the non-priority cursor is absent (null).
    // The non-priority client must not read the priority cursor — it starts fresh.
    const { client, mockEngineDescriptorClient } = createContextWithMode(
      EXTRACTION_MODE.nonPriority
    );
    const priorityCheckpoint = '2025-01-14T00:00:00.000Z'; // 36 hours ago — outside lookback
    mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
      createMockEngineDescriptor('user', {
        checkpointTimestamp: priorityCheckpoint,
        lastExecutionTimestamp: priorityCheckpoint,
        // nonPriorityLogExtractionState absent → null default → fresh start
      }) as Awaited<ReturnType<EngineDescriptorClient['findOrThrow']>>
    );
    mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);
    mockExtractSuccessSequence({ columns: extractionColumns, values: [] });

    await client.extractLogs('user');

    // The first query should probe from lookbackPeriod (3h back from fixedNow = 09:00),
    // not from the priority cursor 36 hours ago.
    const firstQuery = mockExecuteEsqlQuery.mock.calls[0][0].query;
    expect(firstQuery).not.toContain(priorityCheckpoint);
    expect(firstQuery).toContain('2025-01-15T09:00:00.000Z');
  });

  it('nonPriority resumes from its own cursor, not from lookbackPeriod', async () => {
    // After an interrupted run, nonPriorityLogExtractionState holds a live checkpoint.
    // The non-priority client must resume from that checkpoint, not restart from lookbackPeriod.
    const { client, mockEngineDescriptorClient } = createContextWithMode(
      EXTRACTION_MODE.nonPriority
    );
    const nonPriorityCheckpoint = '2025-01-15T11:00:00.000Z'; // 1 hour ago — within lookback
    mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
      createMockEngineDescriptor('user', {
        // Priority cursor is absent (null) — should be ignored entirely.
        nonPriorityLogExtractionState: {
          checkpointTimestamp: nonPriorityCheckpoint,
          paginationId: null,
          lastExecutionTimestamp: null,
          sliceEndTimestamp: null,
        },
      }) as Awaited<ReturnType<EngineDescriptorClient['findOrThrow']>>
    );
    mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);
    mockExtractSuccessSequence({ columns: extractionColumns, values: [] });

    await client.extractLogs('user');

    // The first query must use the non-priority checkpoint as the from boundary,
    // proving it read nonPriorityLogExtractionState rather than starting fresh.
    const firstQuery = mockExecuteEsqlQuery.mock.calls[0][0].query;
    expect(firstQuery).toContain(nonPriorityCheckpoint);
    // And it must not fall back to the lookbackPeriod start (fixedNow − 3h = 09:00).
    expect(firstQuery).not.toContain('2025-01-15T09:00:00.000Z');
  });
});

describe('LogsExtractionClient extraction metrics', () => {
  let lagRecord: jest.SpyInstance;
  let utilizationRecord: jest.SpyInstance;
  let logsProcessedRecord: jest.SpyInstance;
  let entitiesCreatedAdd: jest.SpyInstance;
  let entitiesUpdatedAdd: jest.SpyInstance;
  let entitiesNoopAdd: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers({ now: fixedNow.getTime() });
    lagRecord = jest.spyOn(entityStoreMetrics.extractionLagMs, 'record').mockImplementation();
    utilizationRecord = jest
      .spyOn(entityStoreMetrics.extractionLogsCapUtilization, 'record')
      .mockImplementation();
    logsProcessedRecord = jest
      .spyOn(entityStoreMetrics.extractionLogsProcessed, 'record')
      .mockImplementation();
    entitiesCreatedAdd = jest
      .spyOn(entityStoreMetrics.extractionEntitiesCreated, 'add')
      .mockImplementation();
    entitiesUpdatedAdd = jest
      .spyOn(entityStoreMetrics.extractionEntitiesUpdated, 'add')
      .mockImplementation();
    entitiesNoopAdd = jest
      .spyOn(entityStoreMetrics.extractionEntitiesNoop, 'add')
      .mockImplementation();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  const startedDescriptor = (overrides?: Parameters<typeof createMockEngineDescriptor>[1]) =>
    createMockEngineDescriptor('user', overrides) as Awaited<
      ReturnType<EngineDescriptorClient['findOrThrow']>
    >;

  it('records lag_ms on a run that processed no logs', async () => {
    const { client, mockEngineDescriptorClient } = createContextWithMode(EXTRACTION_MODE.single);
    mockEngineDescriptorClient.findOrThrow.mockResolvedValue(startedDescriptor());
    mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);
    mockExtractSuccessSequence({ columns: extractionColumns, values: [] });

    await client.extractLogs('user');

    // A stalled engine produces no logs and no error. Without this the failure is invisible.
    expect(lagRecord).toHaveBeenCalledTimes(1);
    const [lagMs] = lagRecord.mock.calls[0];
    expect(lagMs).toBeGreaterThanOrEqual(0);
  });

  it('records lag_ms from the pre-run resume point when the run throws', async () => {
    const { client, mockEngineDescriptorClient } = createContextWithMode(EXTRACTION_MODE.single);
    const checkpoint = '2025-01-15T11:00:00.000Z'; // 1 hour before fixedNow
    mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
      startedDescriptor({ checkpointTimestamp: checkpoint, lastExecutionTimestamp: checkpoint })
    );
    mockExecuteEsqlQuery.mockRejectedValue(new Error('es is down'));

    const result = await client.extractLogs('user');

    expect(result.success).toBe(false);
    // A repeatedly failing engine must show growing lag, not an absent series.
    expect(lagRecord).toHaveBeenCalledWith(
      60 * 60 * 1000,
      expect.objectContaining({ extraction_mode: EXTRACTION_MODE.single })
    );
  });

  it.each([true, false])('records no lag_ms for a force run (succeeded: %s)', async (succeeds) => {
    const { client, mockEngineDescriptorClient } = createContextWithMode(EXTRACTION_MODE.single);
    mockEngineDescriptorClient.findOrThrow.mockResolvedValue(startedDescriptor());
    mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);
    if (succeeds) {
      mockExtractSuccessSequence({ columns: extractionColumns, values: [] });
    } else {
      mockExecuteEsqlQuery.mockRejectedValue(new Error('es is down'));
    }

    await client.extractLogs('user', {
      specificWindow: {
        fromDateISO: '2025-01-15T10:00:00.000Z',
        toDateISO: '2025-01-15T11:00:00.000Z',
      },
    });

    // A manual window neither reads nor advances the scheduled cursor, so it says nothing
    // about how far behind the engine is — on either outcome.
    expect(lagRecord).not.toHaveBeenCalled();
  });

  it('records no lag_ms when the non-priority process is switched off', async () => {
    const { client, mockEngineDescriptorClient } = createContextWithMode(
      EXTRACTION_MODE.nonPriority
    );
    mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
      startedDescriptor({ nonPriorityStatus: ENGINE_STATUS.STOPPED })
    );

    const result = await client.extractLogs('user');

    expect(result.success).toBe(false);
    // Idle is not stalled. Reporting lag here would page someone for a process that was
    // deliberately turned off.
    expect(lagRecord).not.toHaveBeenCalled();
  });

  it.each([EXTRACTION_MODE.single, EXTRACTION_MODE.priority, EXTRACTION_MODE.nonPriority])(
    'labels every metric with extraction_mode %s',
    async (mode) => {
      const { client, mockEngineDescriptorClient } = createContextWithMode(mode);
      mockEngineDescriptorClient.findOrThrow.mockResolvedValue(startedDescriptor());
      mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);
      mockExtractSuccessSequence({ columns: extractionColumns, values: [] });

      await client.extractLogs('user');

      for (const call of [...lagRecord.mock.calls, ...logsProcessedRecord.mock.calls]) {
        expect(call[1]).toMatchObject({
          entity_type: 'user',
          namespace: 'default',
          extraction_mode: mode,
        });
      }
      expect(logsProcessedRecord).toHaveBeenCalled();
    }
  );

  it('labels metrics remote when the resolved index patterns cross clusters', async () => {
    const { client, mockEngineDescriptorClient, mockDataViewsService } = createContextWithMode(
      EXTRACTION_MODE.single
    );
    mockDataViewsService.get.mockResolvedValue({
      getIndexPattern: jest.fn().mockReturnValue('remote-cluster:logs-*'),
    } as unknown as Awaited<ReturnType<DataViewsService['get']>>);
    mockEngineDescriptorClient.findOrThrow.mockResolvedValue(startedDescriptor());
    mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);
    mockExtractSuccessSequence({ columns: extractionColumns, values: [] });

    await client.extractLogs('user');

    // Every in-client site used to hardcode remote:false, mislabelling all CCS/CPS traffic.
    expect(logsProcessedRecord).toHaveBeenCalledWith(
      expect.any(Number),
      expect.objectContaining({ remote: true })
    );
  });

  it('records logs_cap.utilization as a fraction within [0, 1]', async () => {
    const { client, mockEngineDescriptorClient, mockGlobalStateClient } = createContextWithMode(
      EXTRACTION_MODE.single
    );
    // The shared fixture disables the cap by default; this metric only exists when it is on.
    mockGlobalStateClient.findLogExtractionOverrides.mockResolvedValue(
      LogExtractionConfig.parse({ maxLogsPerWindow: 1000, maxTimeWindowSize: '999d' })
    );
    mockEngineDescriptorClient.findOrThrow.mockResolvedValue(startedDescriptor());
    mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);
    mockExtractSuccessSequence({ columns: extractionColumns, values: [] });

    await client.extractLogs('user');

    expect(utilizationRecord).toHaveBeenCalled();
    for (const [fraction] of utilizationRecord.mock.calls) {
      expect(fraction).toBeGreaterThanOrEqual(0);
      expect(fraction).toBeLessThanOrEqual(1);
    }
  });

  it('records no logs_cap.utilization when the volume cap is disabled', async () => {
    // The shared fixture already sets maxLogsPerWindow to 0, which means "no cap".
    const { client, mockEngineDescriptorClient } = createContextWithMode(EXTRACTION_MODE.single);
    mockEngineDescriptorClient.findOrThrow.mockResolvedValue(startedDescriptor());
    mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);
    mockExtractSuccessSequence({ columns: extractionColumns, values: [] });

    await client.extractLogs('user');

    // There is no fraction to report. A recorded 0 would read as an idle process.
    expect(utilizationRecord).not.toHaveBeenCalled();
  });

  it('forwards ingest outcomes to the entities.created/updated/noop counters', async () => {
    const { client, mockEngineDescriptorClient } = createContextWithMode(EXTRACTION_MODE.single);
    mockEngineDescriptorClient.findOrThrow.mockResolvedValue(startedDescriptor());
    mockIngestEntities.mockResolvedValue({
      ...NO_INGEST_CHANGES,
      created: 5,
      updated: 3,
      noop: 2,
    });
    mockExtractSuccessSequence({ columns: extractionColumns, values: [['user1']] });

    await client.extractLogs('user');

    expect(entitiesCreatedAdd).toHaveBeenCalledWith(
      5,
      expect.objectContaining({ extraction_mode: EXTRACTION_MODE.single })
    );
    expect(entitiesUpdatedAdd).toHaveBeenCalledWith(
      3,
      expect.objectContaining({ extraction_mode: EXTRACTION_MODE.single })
    );
    expect(entitiesNoopAdd).toHaveBeenCalledWith(
      2,
      expect.objectContaining({ extraction_mode: EXTRACTION_MODE.single })
    );
  });

  it('records logs_cap.utilization proportional to logsProcessed / maxLogsPerWindow', async () => {
    const { client, mockEngineDescriptorClient, mockGlobalStateClient } = createContextWithMode(
      EXTRACTION_MODE.single
    );
    mockGlobalStateClient.findLogExtractionOverrides.mockResolvedValue(
      LogExtractionConfig.parse({ maxLogsPerWindow: 1000, maxTimeWindowSize: '999d' })
    );
    mockEngineDescriptorClient.findOrThrow.mockResolvedValue(startedDescriptor());
    mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);
    // 50 logs in the slice → logsProcessed ≈ 50 → utilization ≈ 50/1000 = 0.05
    mockExtractSuccessSequence({ columns: extractionColumns, values: [] }, 50);

    await client.extractLogs('user');

    // Cross-check: logsProcessed (from the probe) and the utilization fraction must match.
    const [logsProcessed] = logsProcessedRecord.mock.calls[0];
    expect(logsProcessed).toBeGreaterThan(0);
    const [fraction] = utilizationRecord.mock.calls[0];
    expect(fraction).toBeCloseTo(Math.min(1, logsProcessed / 1000), 5);
  });

  it('records lag_ms from the last committed checkpoint after partial-progress failure', async () => {
    const { client, mockEngineDescriptorClient } = createContextWithMode(EXTRACTION_MODE.single);
    // Pre-run start: one hour before fixedNow.
    const runStart = '2025-01-15T11:00:00.000Z';
    mockEngineDescriptorClient.findOrThrow.mockResolvedValue(
      startedDescriptor({ checkpointTimestamp: runStart, lastExecutionTimestamp: runStart })
    );
    mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);

    const sliceOneEnd = '2025-01-15T11:30:00.000Z';
    mockExecuteEsqlQuery
      // Slice 1 probe: default (large) count → non-terminal, loop continues to slice 2.
      .mockResolvedValueOnce(mockLogPaginationCursorProbeRow(sliceOneEnd))
      // Slice 1 extraction: succeeds → checkpoint committed to sliceOneEnd.
      .mockResolvedValueOnce({ columns: extractionColumns, values: [] })
      // Slice 2 probe: succeeds.
      .mockResolvedValueOnce(mockLogPaginationCursorProbeRow('2025-01-15T11:45:00.000Z', 1))
      // Slice 2 extraction: throws.
      .mockRejectedValueOnce(new Error('es unavailable'));

    await client.extractLogs('user');

    // The first slice committed checkpoint = sliceOneEnd.
    // Lag must be measured from that, not from runStart (pre-run start).
    const [[lagMs]] = lagRecord.mock.calls;
    const lagFromCommitted = fixedNow.getTime() - new Date(sliceOneEnd).getTime();
    const lagFromRunStart = fixedNow.getTime() - new Date(runStart).getTime();
    expect(lagMs).toBeCloseTo(lagFromCommitted, -2); // within 100ms
    expect(lagMs).not.toBeCloseTo(lagFromRunStart, -2);
  });

  it('labels failure metrics remote:true when the query throws on a CCS/CPS run', async () => {
    const { client, mockEngineDescriptorClient, mockDataViewsService } = createContextWithMode(
      EXTRACTION_MODE.single
    );
    mockDataViewsService.get.mockResolvedValue({
      getIndexPattern: jest.fn().mockReturnValue('remote-cluster:logs-*'),
    } as unknown as Awaited<ReturnType<DataViewsService['get']>>);
    mockEngineDescriptorClient.findOrThrow.mockResolvedValue(startedDescriptor());
    // Probe succeeds (index patterns resolved, isRemote set), main query throws.
    mockExecuteEsqlQuery
      .mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty())
      .mockRejectedValueOnce(new Error('remote shard unavailable'));

    const result = await client.extractLogs('user');

    // isRemote was set by onRemoteResolved before the query threw, so the error metric carries
    // remote:true rather than the initialised-to-false default.
    expect(result.isRemote).toBe(true);
    expect(lagRecord).toHaveBeenCalledWith(
      expect.any(Number),
      expect.objectContaining({ remote: true })
    );
  });
});

describe('LogsExtractionClient sampling wiring', () => {
  // Window: lookbackPeriod 10m → 11:50, delay 1m → effectiveWindowEnd 11:59. Kept inside one
  // 15m sub-window by explicitly setting maxTimeWindowSize/maxLogsPerWindow to the real mode
  // defaults in createSamplingContext below - non-priority now inherits these fields from global
  // state like any other shared field (only maxLogsPerWindowCapBehavior stays exclusive), so the
  // fixture's own 999d/0 "disabled" sentinel defaults (createMockGlobalStateClient) would
  // otherwise reach it here and break every window/cap-dependent assertion in this block.

  const extractionRow: ESQLSearchResponse = {
    columns: extractionColumns,
    values: [['2025-01-15T11:52:00.000Z', 'hash1', 'entity1']],
  };

  function createSamplingContext(
    mode: ExtractionMode,
    descriptorExtras: Record<string, unknown> = {},
    lookbackPeriod = '10m'
  ) {
    jest.clearAllMocks();
    mockExecuteEsqlQuery.mockReset();
    mockIngestEntities.mockReset();

    const mockEsClient = {
      indices: {
        resolveIndex: jest.fn().mockResolvedValue({ indices: [], aliases: [], data_streams: [] }),
        refresh: jest.fn().mockResolvedValue({}),
      },
    } as unknown as jest.Mocked<ElasticsearchClient>;
    const mockDataViewsService = {
      get: jest.fn().mockResolvedValue({ getIndexPattern: jest.fn().mockReturnValue('logs-*') }),
    } as unknown as jest.Mocked<DataViewsService>;
    const mockEngineDescriptorClient: jest.Mocked<
      Pick<EngineDescriptorClient, 'findOrThrow' | 'update'>
    > = {
      findOrThrow: jest.fn().mockResolvedValue({
        ...createMockEngineDescriptor('user'),
        ...descriptorExtras,
      } as Awaited<ReturnType<EngineDescriptorClient['findOrThrow']>>),
      update: jest.fn().mockResolvedValue({}),
    };

    const samplingGlobalStateClient = createMockGlobalStateClient({
      lookbackPeriod,
      maxTimeWindowSize: '15m',
      maxLogsPerWindow: 100_000,
    });
    const client = new LogsExtractionClient({
      logger: loggerMock.create(),
      namespace: 'default',
      esClient: mockEsClient,
      dataViewsService: mockDataViewsService,
      engineDescriptorClient: mockEngineDescriptorClient as unknown as EngineDescriptorClient,
      globalStateClient: samplingGlobalStateClient as unknown as EntityStoreGlobalStateClient,
      dataViewSourcesReader: samplingGlobalStateClient,
      extractionMode: mode,
    });

    mockIngestEntities.mockResolvedValue(NO_INGEST_CHANGES);
    return { client, mockEngineDescriptorClient };
  }

  /** Queries sent as extraction (the probe has its own estimation SAMPLE and is excluded). */
  const extractionQueries = (): string[] =>
    mockExecuteEsqlQuery.mock.calls
      .filter(([args]) => args.telemetry?.name === 'extraction_query')
      .map(([args]) => args.query);

  /** Boundary-probe queries, in the order they were issued. */
  const probeQueries = (): string[] =>
    mockExecuteEsqlQuery.mock.calls
      .filter(([args]) => args.telemetry?.name === 'probe_query')
      .map(([args]) => args.query);

  /** The `LIMIT` each probe asked for, which is `maxLogsPerPage x sampleProbability`. */
  const probeLimits = (): number[] =>
    probeQueries().map((query) => Number(query.match(/\| LIMIT (\d+)/)?.[1]));

  /**
   * The window a query actually reads. Both the run's bounds and the slice cursors are emitted as
   * separate `@timestamp` comparisons, so the effective window is the tightest of each side. Taken
   * as max/min rather than by position, so clause order cannot change what this reports.
   */
  const boundsOf = (query: string): { from: string; to: string } => {
    const lowers = [...query.matchAll(/@timestamp >= TO_DATETIME\("([^"]+)"\)/g)].map((m) => m[1]);
    const uppers = [...query.matchAll(/@timestamp <= TO_DATETIME\("([^"]+)"\)/g)].map((m) => m[1]);
    return {
      from: lowers.sort().at(-1)!,
      to: uppers.sort().at(0)!,
    };
  };

  /** Distinct slice windows read by the extraction queries, in order. Entity pages of one slice
   * share its bounds, so repeats are collapsed. */
  const sliceWindows = (): Array<{ from: string; to: string }> =>
    extractionQueries()
      .map(boundsOf)
      .filter(
        (bounds, index, all) =>
          index === 0 || bounds.from !== all[index - 1].from || bounds.to !== all[index - 1].to
      );

  /** Every ES|QL call in order, reduced to the parts a boundary regression would move. */
  const querySequence = () =>
    mockExecuteEsqlQuery.mock.calls.map(([args]) => ({
      kind: args.telemetry?.name,
      ...boundsOf(args.query),
      sample: args.query.match(/\| SAMPLE ([\d.]+)/)?.[1] ?? null,
      limit: args.query.match(/\| LIMIT (\d+)/)?.[1] ?? null,
    }));

  /**
   * The real probe query has `LIMIT scaledProbeLimit` baked in, so no single probe response can
   * ever report more sampled docs than this - a mock feeding a higher value describes a result
   * the query could never produce.
   */
  const REALISTIC_MAX_SAMPLED_DOCS_PER_PROBE = Math.round(
    LOG_EXTRACTION_MAX_LOGS_PER_PAGE_DEFAULT * LOG_EXTRACTION_SAMPLE_PROBABILITY
  );

  /**
   * One probed slice ending at `sliceEndISO`, followed by an empty probe and the sweep it
   * triggers. sliceLogCount = sampledProbeDocs x 10 (probe sample probability 0.1); the window
   * projection extrapolates that density over the remaining time to 11:59.
   *
   * `sampledProbeDocs` must be >= the realistic per-probe ceiling for the mocked `sliceEndISO`
   * to actually take effect: below it, `isLastLogsPage` is true and the real code discards the
   * probe's cursor in favor of the window's natural end, collapsing the slice to zero remaining
   * time regardless of what boundary was mocked here.
   */
  const mockVolumeSequence = (
    sampledProbeDocs: number,
    sliceEndISO: string,
    { samples = false }: { samples?: boolean } = {}
  ) => {
    mockExecuteEsqlQuery.mockResolvedValueOnce(
      mockLogPaginationCursorProbeRow(sliceEndISO, sampledProbeDocs)
    );
    if (samples) {
      // A run that samples probes its first slice twice: once at the base page size to resolve
      // the rate, then again at the scaled size to redraw the boundary that rate implies.
      mockExecuteEsqlQuery.mockResolvedValueOnce(
        mockLogPaginationCursorProbeRow(sliceEndISO, sampledProbeDocs)
      );
    }
    mockExecuteEsqlQuery
      .mockResolvedValueOnce(extractionRow)
      .mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty())
      .mockResolvedValueOnce({ columns: [], values: [] });
  };

  /** A single slice at the realistic per-probe ceiling (50K raw) over a dense 3-min slice,
   * projecting to 150K for the whole window - above the 100K default cap without describing a
   * probe result the real query could never return. */
  const mockHighVolumeSequence = (options?: { samples?: boolean }) =>
    mockVolumeSequence(REALISTIC_MAX_SAMPLED_DOCS_PER_PROBE, '2025-01-15T11:53:00.000Z', options);

  /** ~3K raw in the window, far below the 100K default cap. */
  const mockLowVolumeSequence = (options?: { samples?: boolean }) =>
    mockVolumeSequence(100, '2025-01-15T11:53:00.000Z', options);

  beforeEach(() => {
    jest.useFakeTimers({ now: fixedNow.getTime() });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('nonPriority above the default cap samples the extraction query', async () => {
    const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority);
    mockHighVolumeSequence({ samples: true });

    const result = await client.extractLogs('user');

    expect(result.success).toBe(true);
    expect(extractionQueries()[0]).toContain('| SAMPLE 0.');
  });

  it('nonPriority below the default cap emits no SAMPLE stage', async () => {
    const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority);
    mockLowVolumeSequence();

    const result = await client.extractLogs('user');

    expect(result.success).toBe(true);
    for (const query of extractionQueries()) {
      expect(query).not.toContain('SAMPLE');
    }
  });

  it.each([EXTRACTION_MODE.single, EXTRACTION_MODE.priority])(
    '%s mode never samples, even far above the default cap',
    async (mode) => {
      const { client } = createSamplingContext(mode);
      mockHighVolumeSequence();

      const result = await client.extractLogs('user');

      expect(result.success).toBe(true);
      expect(extractionQueries().length).toBeGreaterThan(0);
      for (const query of extractionQueries()) {
        expect(query).not.toContain('SAMPLE');
      }
    }
  );

  it('a window projecting just above the 100K default samples', async () => {
    const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority);
    // Realistic ceiling (5000 sampled → 50K raw) over a 4-min slice, 5 min left in the window:
    // projection = 50K x (1 + 5/4) = 112.5K > 100K
    mockVolumeSequence(REALISTIC_MAX_SAMPLED_DOCS_PER_PROBE, '2025-01-15T11:54:00.000Z', {
      samples: true,
    });

    const result = await client.extractLogs('user');

    expect(result.success).toBe(true);
    expect(extractionQueries()[0]).toContain('| SAMPLE 0.');
  });

  it('a window projecting just below the 100K default does not sample', async () => {
    const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority);
    // Same realistic ceiling (5000 sampled → 50K raw), but over a wider 5-min slice with only
    // 4 min left: projection = 50K x (1 + 4/5) = 90K < 100K
    mockVolumeSequence(REALISTIC_MAX_SAMPLED_DOCS_PER_PROBE, '2025-01-15T11:55:00.000Z');

    const result = await client.extractLogs('user');

    expect(result.success).toBe(true);
    expect(extractionQueries().length).toBeGreaterThan(0);
    for (const query of extractionQueries()) {
      expect(query).not.toContain('SAMPLE');
    }
  });

  it('a descriptor samplingRate override samples even below the default cap', async () => {
    const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority, {
      nonPriorityLogExtractionConfig: { samplingRate: 0.5 },
    });
    // No base probe: an override is known up front, so the first slice is probed once.
    mockLowVolumeSequence();

    const result = await client.extractLogs('user');

    expect(result.success).toBe(true);
    expect(extractionQueries()[0]).toContain('| SAMPLE 0.5');
  });

  it('a descriptor samplingRate override replaces the dynamic rate above the cap', async () => {
    const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority, {
      nonPriorityLogExtractionConfig: { samplingRate: 0.5 },
    });
    mockHighVolumeSequence(); // dynamic rate would be ~0.667

    const result = await client.extractLogs('user');

    expect(result.success).toBe(true);
    expect(extractionQueries()[0]).toContain('| SAMPLE 0.5');
  });

  describe('mid-slice resume', () => {
    const resumeCheckpoint = '2025-01-15T11:50:00.000Z';
    const resumeSliceEnd = '2025-01-15T11:55:00.000Z';

    it('reuses the pinned sampling rate instead of recomputing an unsampled one', async () => {
      const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority, {
        nonPriorityLogExtractionState: {
          checkpointTimestamp: resumeCheckpoint,
          paginationId: 'entity-cursor',
          lastExecutionTimestamp: null,
          sliceEndTimestamp: resumeSliceEnd,
          sliceSamplingRate: 0.3,
        },
      });
      // Resumed slice: extraction directly (no probe), 1 row < docsLimit → slice completes.
      mockExecuteEsqlQuery
        .mockResolvedValueOnce(extractionRow)
        .mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty())
        .mockResolvedValueOnce({ columns: [], values: [] });

      const result = await client.extractLogs('user');

      expect(result.success).toBe(true);
      expect(extractionQueries()[0]).toContain('| SAMPLE 0.3');
    });

    it('clears the pinned sampling rate once the resumed slice completes', async () => {
      const { client, mockEngineDescriptorClient } = createSamplingContext(
        EXTRACTION_MODE.nonPriority,
        {
          nonPriorityLogExtractionState: {
            checkpointTimestamp: resumeCheckpoint,
            paginationId: 'entity-cursor',
            lastExecutionTimestamp: null,
            sliceEndTimestamp: resumeSliceEnd,
            sliceSamplingRate: 0.3,
          },
        }
      );
      mockExecuteEsqlQuery
        .mockResolvedValueOnce(extractionRow)
        .mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty())
        .mockResolvedValueOnce({ columns: [], values: [] });

      await client.extractLogs('user');

      const stateUpdates = mockEngineDescriptorClient.update.mock.calls
        .map(
          ([, update]) =>
            (update as { nonPriorityLogExtractionState?: unknown }).nonPriorityLogExtractionState
        )
        .filter(Boolean);
      expect(stateUpdates[0]).toMatchObject({
        paginationId: null,
        sliceEndTimestamp: null,
        sliceSamplingRate: null,
      });
    });
  });

  it('a raised effective cap gives more headroom before sampling engages', async () => {
    const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority, {
      nonPriorityLogExtractionConfig: { maxLogsPerWindow: 500_000 },
    });
    // 50K raw projects to 150K for the window - above the old 100K default, but well under the
    // raised 500K trigger, so this no longer samples.
    mockHighVolumeSequence();

    const result = await client.extractLogs('user');

    expect(result.success).toBe(true);
    for (const query of extractionQueries()) {
      expect(query).not.toContain('SAMPLE');
    }
  });

  it('a lowered effective cap engages sampling earlier than the default would', async () => {
    const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority, {
      nonPriorityLogExtractionConfig: { maxLogsPerWindow: 20_000 },
    });
    // 3000 sampled (< the realistic 5000 ceiling) → last page, so no extrapolation: projected
    // volume is just the raw 30K itself - under the old 100K default trigger, but over the
    // lowered 20K one, so this now samples (rate = 20K / 30K ≈ 0.667). Same rule as "the budget
    // counts processed volume" below: sampling shrinks the effective ingested volume enough that
    // the hard cap never fires - graceful degradation instead of a hard drop.
    mockVolumeSequence(3000, '2025-01-15T11:53:00.000Z', { samples: true });

    const result = await client.extractLogs('user');

    expect(result.success).toBe(true);
    expect(extractionQueries()[0]).toContain('| SAMPLE 0.');
    expect(result.success && result.logsCapApplied).toBe(false);
  });

  it("does not double-subtract an earlier sub-window's consumption from a later one", async () => {
    // A 19-minute window (lookbackPeriod 20m, 1m delay) is split by the 15m default
    // maxTimeWindowSize into two sub-windows: 11:40-11:55, then 11:55-11:59. runMainPath hands
    // each sub-window only its *remaining* budget (already reduced by what earlier sub-windows
    // consumed), but also passes that same prior consumption again separately. The rate
    // calculation must add it back before subtracting it a second time, or the second
    // sub-window ends up with far less budget than is actually left.
    const { client } = createSamplingContext(
      EXTRACTION_MODE.nonPriority,
      { nonPriorityLogExtractionConfig: { maxLogsPerWindow: 60_000 } },
      '20m'
    );

    // Sub-window 1 keeps its full 60K budget, so its per-probe "last page" threshold stays at
    // the default 5000 sampled docs. 3500 sits below that, so the probe reports nothing left:
    // the slice is deterministic, consuming exactly 3500 / 0.1 = 35K raw logs without sampling.
    mockExecuteEsqlQuery
      .mockResolvedValueOnce(mockLogPaginationCursorProbeRow('2025-01-15T11:41:00.000Z', 3500))
      .mockResolvedValueOnce(extractionRow)
      // Sub-window 2 only has 25K of budget left (60K - 35K), which shrinks its own "last page"
      // threshold to 2500 sampled docs. 4999 sits above that, so the probe reports more pages
      // remain, forcing the extrapolation path this test exists to check: raw count 4999 / 0.1
      // ≈ 50K, projected over the time left to ~200K, giving the correct rate 25K / 200K = 0.125.
      // The bug would instead compute 25K - 35K = -10K, clamped to the 0.1 floor - a clearly
      // different, wrong value. (A second, empty probe follows because this slice alone doesn't
      // reach the sub-window's end.)
      .mockResolvedValueOnce(mockLogPaginationCursorProbeRow('2025-01-15T11:56:00.000Z', 4999))
      // Sub-window 2 samples, so its first slice is re-probed at the scaled page size. The rate
      // is pinned from the probe above, so the boundary moves but the rate does not.
      .mockResolvedValueOnce(mockLogPaginationCursorProbeRow('2025-01-15T11:56:00.000Z', 4999))
      .mockResolvedValueOnce(extractionRow)
      .mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty())
      .mockResolvedValueOnce({ columns: [], values: [] });

    const result = await client.extractLogs('user');

    expect(result.success).toBe(true);
    const queries = extractionQueries();
    expect(queries[0]).not.toContain('SAMPLE');
    const rateOf = (query: string) => Number(query.match(/\| SAMPLE ([\d.]+)/)?.[1]);
    expect(rateOf(queries[1])).toBeCloseTo(0.125, 2);
  });

  it('the budget counts processed volume, so a sampled over-cap window does not fire the cap', async () => {
    const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority);
    // Slice 1 resolves rate 100K / 450K = 0.2222 and scales to 225K raw, whose probe limit is
    // 22,500 sampled docs. Saturating that returns 225K raw for 50K processed. Slice 2 returns
    // well under the limit, so it is the last page: 50K raw for ~11K processed.
    //
    // Cumulative raw reaches 275K, far past the 100K cap - raw accounting would have fired inside
    // slice 1. Cumulative processed volume, throttled by the rate, stays at ~61K, so the cap never
    // fires. Both slices must actually run for that to mean anything, which the slice-count
    // assertion below pins down.
    const SCALED_PROBE_LIMIT = 22_500;
    mockExecuteEsqlQuery
      .mockResolvedValueOnce(
        mockLogPaginationCursorProbeRow(
          '2025-01-15T11:51:00.000Z',
          REALISTIC_MAX_SAMPLED_DOCS_PER_PROBE
        )
      )
      .mockResolvedValueOnce(
        mockLogPaginationCursorProbeRow('2025-01-15T11:54:30.000Z', SCALED_PROBE_LIMIT)
      )
      .mockResolvedValueOnce(extractionRow)
      .mockResolvedValueOnce(
        mockLogPaginationCursorProbeRow(
          '2025-01-15T11:59:00.000Z',
          REALISTIC_MAX_SAMPLED_DOCS_PER_PROBE
        )
      )
      .mockResolvedValueOnce(extractionRow);

    const result = await client.extractLogs('user');

    expect(result.success).toBe(true);
    expect(sliceWindows()).toHaveLength(2);
    expect(result.success && result.logsCapApplied).toBe(false);
    expect(result.success && result.logsProcessed).toBeGreaterThan(0);
    expect(result.success && result.logsProcessed).toBeLessThan(100_000);
  });

  it('rounds a slice contribution up rather than to nearest, so a small nonzero amount is never lost to zero', async () => {
    const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority, {
      // maxLogsPerPage=5 escalates the probe to an exact (unsampled) count - see
      // pickSampleProbability - so sliceLogCount is exactly the mocked value, not extrapolated.
      // 4 * 0.1 = 0.4, which rounds to nearest as 0 but must round up to 1.
      nonPriorityLogExtractionConfig: { maxLogsPerPage: 5, samplingRate: 0.1 },
    });
    mockExecuteEsqlQuery
      .mockResolvedValueOnce(mockLogPaginationCursorProbeRow('2025-01-15T11:55:00.000Z', 4))
      .mockResolvedValueOnce(extractionRow)
      .mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty())
      .mockResolvedValueOnce({ columns: [], values: [] });

    const result = await client.extractLogs('user');

    expect(result.success).toBe(true);
    expect(result.success && result.logsProcessed).toBe(1);
  });

  it('pins the rate for the run and lets the slice size absorb what the rate used to', async () => {
    const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority);
    // Window 11:50-11:59. Slice 1 is probed at the base page size (5000 sampled -> 50K raw over
    // 1 min, 8 min left, projecting 450K) which resolves rate = 100K / 450K = 0.2222. That rate
    // then scales the page to 50K / 0.2222 = 225K raw, and the slice is re-probed at that size
    // (probe limit 22,500 sampled docs) to redraw the boundary it implies.
    //
    // Before slice scaling the rate had to climb across slices - a fixed 50K raw slice could
    // only spend more of the remaining budget by sampling less aggressively. Now the slice size
    // carries that instead: every slice retains about maxLogsPerPage rows, so the rate is pinned
    // and each slice contributes an equal share of the budget. Two slices spend all 100K, where
    // a recalculating run needed many more.
    const SCALED_PROBE_DOCS = 22_500;
    mockExecuteEsqlQuery
      .mockResolvedValueOnce(
        mockLogPaginationCursorProbeRow(
          '2025-01-15T11:51:00.000Z',
          REALISTIC_MAX_SAMPLED_DOCS_PER_PROBE
        )
      )
      .mockResolvedValueOnce(
        mockLogPaginationCursorProbeRow('2025-01-15T11:54:30.000Z', SCALED_PROBE_DOCS)
      )
      .mockResolvedValueOnce(extractionRow)
      .mockResolvedValueOnce(
        mockLogPaginationCursorProbeRow('2025-01-15T11:59:00.000Z', SCALED_PROBE_DOCS)
      )
      .mockResolvedValueOnce(extractionRow);

    const result = await client.extractLogs('user');

    expect(result.success).toBe(true);
    const [firstQuery, secondQuery] = extractionQueries();
    const rateOf = (query: string) => Number(query.match(/\| SAMPLE ([\d.]+)/)?.[1]);

    expect(rateOf(firstQuery)).toBeCloseTo(0.222, 2);
    // The rate is pinned, not recomputed: slice 2 samples at exactly what slice 1 resolved.
    expect(rateOf(secondQuery)).toBe(rateOf(firstQuery));
    // Each scaled slice retains about maxLogsPerPage (50K), so two of them spend the whole
    // 100K budget and the cap fires - the property the scaling exists to produce.
    expect(result.success && result.logsProcessed).toBe(100_000);
    expect(result.success && result.logsCapApplied).toBe(true);
  });

  describe('slice scaling', () => {
    // LOG_EXTRACTION_MAX_LOGS_PER_PAGE_DEFAULT (50K) x LOG_EXTRACTION_SAMPLE_PROBABILITY (0.1).
    const BASE_PROBE_LIMIT = REALISTIC_MAX_SAMPLED_DOCS_PER_PROBE;

    it('probes the first slice twice, at the base size and then at the scaled size', async () => {
      const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority);
      mockHighVolumeSequence({ samples: true });

      await client.extractLogs('user');

      const [first, second] = probeLimits();
      expect(first).toBe(BASE_PROBE_LIMIT);
      // Rate 100K / 150K = 0.667 scales the page to 50K / 0.667 = 75K, whose probe limit is
      // 75K x 0.1. The second probe asking for more is what redraws the wider boundary.
      expect(second).toBeGreaterThan(first);
    });

    it('probes later slices once, reusing the rate the first slice pinned', async () => {
      const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority);
      const SCALED_PROBE_DOCS = 22_500;
      mockExecuteEsqlQuery
        .mockResolvedValueOnce(
          mockLogPaginationCursorProbeRow(
            '2025-01-15T11:51:00.000Z',
            REALISTIC_MAX_SAMPLED_DOCS_PER_PROBE
          )
        )
        .mockResolvedValueOnce(
          mockLogPaginationCursorProbeRow('2025-01-15T11:54:30.000Z', SCALED_PROBE_DOCS)
        )
        .mockResolvedValueOnce(extractionRow)
        .mockResolvedValueOnce(
          mockLogPaginationCursorProbeRow('2025-01-15T11:59:00.000Z', SCALED_PROBE_DOCS)
        )
        .mockResolvedValueOnce(extractionRow);

      await client.extractLogs('user');

      // Three probes across two slices: the second slice does not re-resolve the rate, so it
      // needs no second probe of its own.
      expect(probeLimits()).toHaveLength(3);
      const [, firstScaled, secondScaled] = probeLimits();
      expect(secondScaled).toBe(firstScaled);
    });

    it.each([EXTRACTION_MODE.single, EXTRACTION_MODE.priority])(
      '%s mode probes once per slice, always at the base page size',
      async (mode) => {
        const { client } = createSamplingContext(mode);
        mockHighVolumeSequence();

        await client.extractLogs('user');

        // Two slices (the probed one and the empty probe that ends the loop), never re-probed,
        // and never at anything but the base size - these modes cannot reach the scaling branch.
        expect(probeLimits().length).toBeGreaterThan(0);
        for (const limit of probeLimits()) {
          expect(limit).toBe(BASE_PROBE_LIMIT);
        }
      }
    );

    it('an eligible but unsampled run is never re-probed', async () => {
      const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority);
      mockLowVolumeSequence();

      await client.extractLogs('user');

      for (const limit of probeLimits()) {
        expect(limit).toBe(BASE_PROBE_LIMIT);
      }
    });

    it('rebuilds the scaled page size from the rate persisted by an interrupted run', async () => {
      const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority, {
        nonPriorityLogExtractionState: {
          checkpointTimestamp: '2025-01-15T11:50:00.000Z',
          paginationId: 'entity-cursor',
          lastExecutionTimestamp: null,
          sliceEndTimestamp: '2025-01-15T11:54:30.000Z',
          sliceSamplingRate: 0.2,
        },
      });
      mockExecuteEsqlQuery
        // The resumed slice re-enters its persisted bounds, so it is not probed at all.
        .mockResolvedValueOnce(extractionRow)
        .mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty())
        .mockResolvedValueOnce({ columns: [], values: [] });

      await client.extractLogs('user');

      // The first probe of the resumed run belongs to the slice *after* the interrupted one, and
      // already asks for the scaled size (50K / 0.2 = 250K, probe limit 250K x 0.1) rather than
      // the base size - reconstructed from sliceSamplingRate, with no page size persisted.
      expect(probeLimits()[0]).toBe(25_000);
    });
  });

  describe('slice boundary parity', () => {
    // #288599 made the slice bounds owned entirely by the boundary probe, and the failure mode it
    // soaked for is silent: a regression skips or duplicates entities without raising anything.
    // Feeding the sampling rate back into those bounds is exactly that kind of change, so these
    // assert the bounds themselves rather than the entity counts a mock cannot produce.

    /** Two scaled slices tiling the 11:50-11:59 window, as in the pinned-rate case. */
    const mockTwoScaledSlices = () => {
      const SCALED_PROBE_DOCS = 22_500;
      mockExecuteEsqlQuery
        .mockResolvedValueOnce(
          mockLogPaginationCursorProbeRow(
            '2025-01-15T11:51:00.000Z',
            REALISTIC_MAX_SAMPLED_DOCS_PER_PROBE
          )
        )
        .mockResolvedValueOnce(
          mockLogPaginationCursorProbeRow('2025-01-15T11:54:30.000Z', SCALED_PROBE_DOCS)
        )
        .mockResolvedValueOnce(extractionRow)
        .mockResolvedValueOnce(
          mockLogPaginationCursorProbeRow('2025-01-15T11:59:00.000Z', SCALED_PROBE_DOCS)
        )
        .mockResolvedValueOnce(extractionRow);
    };

    it('tiles the window with contiguous slices, leaving no unread gap', async () => {
      const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority);
      mockTwoScaledSlices();

      await client.extractLogs('user');

      const slices = sliceWindows();
      expect(slices.length).toBeGreaterThan(1);
      expect(slices[0].from).toBe('2025-01-15T11:50:00.000Z');
      for (let i = 1; i < slices.length; i++) {
        // Each slice resumes from exactly where the previous one ended. Any other value is a gap
        // (entities never read) or a jump (entities read twice under different bounds).
        expect(slices[i].from).toBe(slices[i - 1].to);
      }
    });

    it('discards the probe boundary when the first probe of a slice is replaced', async () => {
      const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority);
      mockTwoScaledSlices();

      await client.extractLogs('user');

      // The base probe reported 11:51, the re-probe 11:54:30. Only the second may reach the
      // extraction query: extracting to 11:51 while the cursor advanced to 11:54:30 would strand
      // every log in between.
      expect(sliceWindows()[0].to).toBe('2025-01-15T11:54:30.000Z');
      expect(sliceWindows().map(({ to }) => to)).not.toContain('2025-01-15T11:51:00.000Z');
    });

    it.each([EXTRACTION_MODE.single, EXTRACTION_MODE.priority, EXTRACTION_MODE.nonPriority])(
      '%s mode reads an unsampled window with an unchanged query sequence',
      async (mode) => {
        const { client } = createSamplingContext(mode);
        mockLowVolumeSequence();

        await client.extractLogs('user');

        // Snapshotted so an accidental change to probe sizing, slice bounds or sampling on the
        // paths this work does not target shows up as a diff rather than passing silently.
        expect(querySequence()).toMatchSnapshot();
      }
    );

    it.each([EXTRACTION_MODE.single, EXTRACTION_MODE.priority])(
      '%s mode reads a high-volume window with an unchanged query sequence',
      async (mode) => {
        const { client } = createSamplingContext(mode);
        mockHighVolumeSequence();

        await client.extractLogs('user');

        expect(querySequence()).toMatchSnapshot();
      }
    );
  });

  describe('resume boundary parity', () => {
    const checkpoint = '2025-01-15T11:50:00.000Z';
    const pinnedSliceEnd = '2025-01-15T11:54:30.000Z';

    it('re-enters an interrupted slice on exactly its persisted bounds', async () => {
      const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority, {
        nonPriorityLogExtractionState: {
          checkpointTimestamp: checkpoint,
          paginationId: 'entity-cursor',
          lastExecutionTimestamp: null,
          sliceEndTimestamp: pinnedSliceEnd,
          sliceSamplingRate: 0.2,
        },
      });
      mockExecuteEsqlQuery
        .mockResolvedValueOnce(extractionRow)
        .mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty())
        .mockResolvedValueOnce({ columns: [], values: [] });

      await client.extractLogs('user');

      // Re-drawing the boundary would strand the logs of already-paged entities between the old
      // end and the new one, so the resumed slice must read the persisted bounds verbatim.
      expect(sliceWindows()[0]).toEqual({ from: checkpoint, to: pinnedSliceEnd });
    });

    it('continues from the pinned slice end once the resumed slice completes', async () => {
      const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority, {
        nonPriorityLogExtractionState: {
          checkpointTimestamp: checkpoint,
          paginationId: 'entity-cursor',
          lastExecutionTimestamp: null,
          sliceEndTimestamp: pinnedSliceEnd,
          sliceSamplingRate: 0.2,
        },
      });
      mockExecuteEsqlQuery
        .mockResolvedValueOnce(extractionRow)
        .mockResolvedValueOnce(mockLogPaginationCursorProbeRow('2025-01-15T11:59:00.000Z', 22_500))
        .mockResolvedValueOnce(extractionRow);

      await client.extractLogs('user');

      const slices = sliceWindows();
      expect(slices[0].to).toBe(pinnedSliceEnd);
      // The slice after the resumed one picks up where it ended, with no gap across the resume.
      expect(slices[1].from).toBe(pinnedSliceEnd);
    });

    it('re-reads the whole slice when the cursor has no pinned slice end', async () => {
      const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority, {
        nonPriorityLogExtractionState: {
          checkpointTimestamp: checkpoint,
          paginationId: 'entity-cursor',
          lastExecutionTimestamp: null,
          sliceEndTimestamp: null,
          sliceSamplingRate: null,
        },
      });
      mockLowVolumeSequence();

      await client.extractLogs('user');

      // Without the bounds the cursor was created under they cannot be reproduced, so the cursor
      // is dropped and the slice re-probed from the checkpoint. Upserts are idempotent, so
      // re-reading is safe where resuming against a re-drawn boundary would not be.
      expect(probeLimits()[0]).toBe(REALISTIC_MAX_SAMPLED_DOCS_PER_PROBE);
      expect(sliceWindows()[0].from).toBe(checkpoint);
    });

    it.each([EXTRACTION_MODE.single, EXTRACTION_MODE.priority])(
      '%s mode resumes with an unchanged query sequence',
      async (mode) => {
        const { client } = createSamplingContext(mode, {
          logExtractionState: {
            checkpointTimestamp: checkpoint,
            paginationId: 'entity-cursor',
            lastExecutionTimestamp: null,
            sliceEndTimestamp: pinnedSliceEnd,
            sliceSamplingRate: null,
          },
        });
        mockExecuteEsqlQuery
          .mockResolvedValueOnce(extractionRow)
          .mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty())
          .mockResolvedValueOnce({ columns: [], values: [] });

        await client.extractLogs('user');

        expect(querySequence()).toMatchSnapshot();
      }
    );
  });

  describe('preconfigured sampling rate', () => {
    const BASE_PROBE_LIMIT = REALISTIC_MAX_SAMPLED_DOCS_PER_PROBE;

    it('skips the base probe entirely, probing the first slice once at the scaled size', async () => {
      const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority, {
        nonPriorityLogExtractionConfig: { samplingRate: 0.2 },
      });
      mockLowVolumeSequence();

      await client.extractLogs('user');

      // 50K / 0.2 = 250K raw, probe limit 250K x 0.1. The base probe exists only to discover a
      // rate that the override already supplies, so it is never issued.
      expect(probeLimits()[0]).toBe(25_000);
      expect(probeLimits()).not.toContain(BASE_PROBE_LIMIT);
    });

    it('leaves an override of 1 unscaled and unsampled', async () => {
      const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority, {
        nonPriorityLogExtractionConfig: { samplingRate: 1 },
      });
      mockHighVolumeSequence();

      const result = await client.extractLogs('user');

      expect(result.success).toBe(true);
      for (const limit of probeLimits()) {
        expect(limit).toBe(BASE_PROBE_LIMIT);
      }
      for (const query of extractionQueries()) {
        expect(query).not.toContain('SAMPLE');
      }
    });

    it('keeps an interrupted slice on its persisted rate when the override has since changed', async () => {
      const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority, {
        nonPriorityLogExtractionConfig: { samplingRate: 0.5 },
        nonPriorityLogExtractionState: {
          checkpointTimestamp: '2025-01-15T11:50:00.000Z',
          paginationId: 'entity-cursor',
          lastExecutionTimestamp: null,
          sliceEndTimestamp: '2025-01-15T11:54:30.000Z',
          sliceSamplingRate: 0.2,
        },
      });
      mockExecuteEsqlQuery
        .mockResolvedValueOnce(extractionRow)
        .mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty())
        .mockResolvedValueOnce({ columns: [], values: [] });

      const result = await client.extractLogs('user');

      expect(result.success).toBe(true);
      // The slice was paged under 0.2 and must finish under it: re-sampling the remainder at the
      // new 0.5 would draw its later pages from a different population than its earlier ones.
      expect(extractionQueries()[0]).toContain('| SAMPLE 0.2');
      expect(probeLimits()[0]).toBe(25_000);
    });

    it('leaves an unsampled interrupted slice unsampled even when an override is now set', async () => {
      const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority, {
        nonPriorityLogExtractionConfig: { samplingRate: 0.5 },
        nonPriorityLogExtractionState: {
          checkpointTimestamp: '2025-01-15T11:50:00.000Z',
          paginationId: 'entity-cursor',
          lastExecutionTimestamp: null,
          sliceEndTimestamp: '2025-01-15T11:54:30.000Z',
          // The interrupted slice was unsampled, so it persisted no rate.
          sliceSamplingRate: null,
        },
      });
      mockExecuteEsqlQuery
        .mockResolvedValueOnce(extractionRow)
        .mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty())
        .mockResolvedValueOnce({ columns: [], values: [] });

      await client.extractLogs('user');

      // Its earlier entity pages were read unsampled. Sampling the remainder at the override
      // would draw the rest of the same slice from a different population.
      expect(extractionQueries()[0]).not.toContain('SAMPLE');
    });

    it.each([EXTRACTION_MODE.single, EXTRACTION_MODE.priority])(
      '%s mode ignores the override and never scales',
      async (mode) => {
        const { client } = createSamplingContext(mode, {
          nonPriorityLogExtractionConfig: { samplingRate: 0.2 },
        });
        mockHighVolumeSequence();

        await client.extractLogs('user');

        for (const limit of probeLimits()) {
          expect(limit).toBe(BASE_PROBE_LIMIT);
        }
        for (const query of extractionQueries()) {
          expect(query).not.toContain('SAMPLE');
        }
      }
    );
  });

  describe('force (manual window) runs', () => {
    const staleMidSliceState = {
      nonPriorityLogExtractionState: {
        checkpointTimestamp: '2025-01-15T11:50:00.000Z',
        paginationId: 'entity-cursor',
        lastExecutionTimestamp: null,
        sliceEndTimestamp: '2025-01-15T11:54:30.000Z',
        sliceSamplingRate: 0.2,
      },
    };
    const forceWindow = {
      specificWindow: {
        fromDateISO: '2024-06-01T00:00:00.000Z',
        toDateISO: '2024-06-01T01:00:00.000Z',
      },
    };

    it('ignores mid-slice state left by a scheduled run and probes its own window', async () => {
      const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority, staleMidSliceState);
      mockExecuteEsqlQuery
        .mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty())
        .mockResolvedValueOnce({ columns: [], values: [] });

      const result = await client.extractLogs('user', forceWindow);

      expect(result.success).toBe(true);
      // The persisted slice end (11:54:30 on a different day) must not become this run's
      // boundary, and the persisted rate must not size its pages: the first query is a probe at
      // the base size, not an extraction resumed into a foreign slice.
      expect(probeLimits()[0]).toBe(REALISTIC_MAX_SAMPLED_DOCS_PER_PROBE);
      for (const query of extractionQueries()) {
        expect(query).toContain('2024-06-01T00:00:00.000Z');
      }
    });

    it('resolves and scales its own rate rather than inheriting the persisted one', async () => {
      const { client, mockEngineDescriptorClient } = createSamplingContext(
        EXTRACTION_MODE.nonPriority,
        staleMidSliceState
      );
      // Dense enough to project above the 100K cap within the forced hour, so this run samples
      // on its own terms.
      mockExecuteEsqlQuery
        .mockResolvedValueOnce(
          mockLogPaginationCursorProbeRow(
            '2024-06-01T00:05:00.000Z',
            REALISTIC_MAX_SAMPLED_DOCS_PER_PROBE
          )
        )
        .mockResolvedValueOnce(
          mockLogPaginationCursorProbeRow(
            '2024-06-01T00:05:00.000Z',
            REALISTIC_MAX_SAMPLED_DOCS_PER_PROBE
          )
        )
        .mockResolvedValueOnce(extractionRow)
        .mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty())
        .mockResolvedValueOnce({ columns: [], values: [] });

      const result = await client.extractLogs('user', forceWindow);

      expect(result.success).toBe(true);
      const rateOf = (query: string) => Number(query.match(/\| SAMPLE ([\d.]+)/)?.[1]);
      expect(rateOf(extractionQueries()[0])).not.toBe(0.2);
      // A force run still never advances the scheduled cursor.
      expect(mockEngineDescriptorClient.update).not.toHaveBeenCalled();
    });
  });

  describe('sampling metrics', () => {
    // Spies must be created after createSamplingContext, whose clearAllMocks would wipe them.
    const spySampleMetrics = () => ({
      probabilityRecord: jest
        .spyOn(entityStoreMetrics.extractionSampleProbability, 'record')
        .mockImplementation(),
      eligibleRunsAdd: jest
        .spyOn(entityStoreMetrics.extractionSampleEligibleRuns, 'add')
        .mockImplementation(),
    });

    const spySliceMetrics = () => ({
      rawTargetRecord: jest
        .spyOn(entityStoreMetrics.extractionSliceRawTarget, 'record')
        .mockImplementation(),
      sliceCountAdd: jest
        .spyOn(entityStoreMetrics.extractionSliceCount, 'add')
        .mockImplementation(),
      droppedAdd: jest
        .spyOn(entityStoreMetrics.extractionLogsPerPageDropped, 'add')
        .mockImplementation(),
    });

    it('records the slice raw target once per slice, not once per probe', async () => {
      const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority);
      const { rawTargetRecord } = spySliceMetrics();
      mockHighVolumeSequence({ samples: true });

      await client.extractLogs('user');

      // The first slice is probed twice, but only the scaled probe's boundary becomes a slice.
      // Recording the discarded base size too would put a never-extracted slice in the histogram
      // and read as though half the slices were not scaled.
      const sizes = rawTargetRecord.mock.calls.map(([size]) => size);
      expect(sizes).not.toContain(REALISTIC_MAX_SAMPLED_DOCS_PER_PROBE * 10);
      expect(new Set(sizes).size).toBe(1);
      expect(rawTargetRecord).toHaveBeenCalledTimes(sliceWindows().length);
    });

    it('does not record a raw target for a probe that ends the run without extracting', async () => {
      const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority, {
        // maxLogsPerPage=5 escalates the probe to an exact, unsampled one, so an empty result is
        // definitive and the loop stops before any extraction runs.
        nonPriorityLogExtractionConfig: { maxLogsPerPage: 5 },
      });
      const { rawTargetRecord, sliceCountAdd } = spySliceMetrics();
      mockExecuteEsqlQuery.mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty());

      await client.extractLogs('user');

      expect(extractionQueries()).toHaveLength(0);
      expect(sliceCountAdd).not.toHaveBeenCalled();
      expect(rawTargetRecord).not.toHaveBeenCalled();
    });

    it('does not record a raw target for a stalled slice that is dropped', async () => {
      const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority);
      const { rawTargetRecord, sliceCountAdd, droppedAdd } = spySliceMetrics();
      const stalled = '2025-01-15T11:51:00.000Z';
      const SCALED_PROBE_LIMIT = 22_500;
      // Slice 1 runs normally and leaves the checkpoint at `stalled`. Slice 2 then probes from
      // `stalled` and saturates on that same timestamp, so successive slices would never advance:
      // the cursor is bumped and the slice dropped without extracting.
      mockExecuteEsqlQuery
        .mockResolvedValueOnce(
          mockLogPaginationCursorProbeRow(stalled, REALISTIC_MAX_SAMPLED_DOCS_PER_PROBE)
        )
        .mockResolvedValueOnce(mockLogPaginationCursorProbeRow(stalled, SCALED_PROBE_LIMIT))
        .mockResolvedValueOnce(extractionRow)
        .mockResolvedValueOnce(mockLogPaginationCursorProbeRow(stalled, SCALED_PROBE_LIMIT))
        .mockResolvedValueOnce(mockLogPaginationCursorProbeEmpty())
        .mockResolvedValueOnce({ columns: [], values: [] });

      await client.extractLogs('user');

      // Guards against this passing vacuously: the stall must actually have fired.
      expect(droppedAdd).toHaveBeenCalled();
      // Both metrics skip the dropped slice, so dividing one by the other stays a per-slice
      // scale factor rather than drifting apart.
      expect(rawTargetRecord).toHaveBeenCalledTimes(sliceCountAdd.mock.calls.length);
    });

    it('a sampled run records the applied rate and counts as sampled', async () => {
      const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority);
      const { probabilityRecord, eligibleRunsAdd } = spySampleMetrics();
      mockHighVolumeSequence({ samples: true });

      await client.extractLogs('user');

      expect(probabilityRecord).toHaveBeenCalledWith(
        expect.any(Number),
        expect.objectContaining({ extraction_mode: EXTRACTION_MODE.nonPriority })
      );
      const [rate] = probabilityRecord.mock.calls[0];
      expect(rate).toBeGreaterThanOrEqual(0.1);
      expect(rate).toBeLessThan(1);
      expect(eligibleRunsAdd).toHaveBeenCalledTimes(1);
      expect(eligibleRunsAdd).toHaveBeenCalledWith(
        1,
        expect.objectContaining({ sampled: true, extraction_mode: EXTRACTION_MODE.nonPriority })
      );
    });

    it('an eligible unsampled run records no rate and counts as not sampled', async () => {
      const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority);
      const { probabilityRecord, eligibleRunsAdd } = spySampleMetrics();
      mockLowVolumeSequence();

      await client.extractLogs('user');

      expect(probabilityRecord).not.toHaveBeenCalled();
      expect(eligibleRunsAdd).toHaveBeenCalledTimes(1);
      expect(eligibleRunsAdd).toHaveBeenCalledWith(1, expect.objectContaining({ sampled: false }));
    });

    it('a fixed override run records the override value', async () => {
      const { client } = createSamplingContext(EXTRACTION_MODE.nonPriority, {
        nonPriorityLogExtractionConfig: { samplingRate: 0.5 },
      });
      const { probabilityRecord } = spySampleMetrics();
      mockLowVolumeSequence();

      await client.extractLogs('user');

      expect(probabilityRecord).toHaveBeenCalledWith(0.5, expect.anything());
    });

    it.each([EXTRACTION_MODE.single, EXTRACTION_MODE.priority])(
      '%s mode records neither metric at any volume',
      async (mode) => {
        const { client } = createSamplingContext(mode);
        const { probabilityRecord, eligibleRunsAdd } = spySampleMetrics();
        mockHighVolumeSequence();

        await client.extractLogs('user');

        expect(probabilityRecord).not.toHaveBeenCalled();
        expect(eligibleRunsAdd).not.toHaveBeenCalled();
      }
    );
  });
});
