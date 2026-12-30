/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { DiagnosticResult } from '@elastic/elasticsearch';
import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { MAX_AI_INDEX_AUTOMATIONS, MAX_AI_INDICES } from '../../common/constants';
import {
  attachedDreamingWorkflowIdsFor,
  dreamingBatchWorkflowIdFor,
  dreamingWorkflowIdFor,
  relationshipsBatchWorkflowIdFor,
  relationshipsWorkflowIdFor,
  transcriptDreamingBatchWorkflowIdFor,
  transcriptDreamingWorkflowIdFor,
} from '../dreaming/schedule';
import { encodeAfter } from '../dreaming/session_transcripts';
import { createAiIndexIdentityDslFilter } from '../utils/ai_index_identity_filter';
import { createSpaceDslFilter } from '../utils/space_filter';
import { AiIndexService } from './service';
import {
  InvalidAiIndexDestError,
  AiIndexConflictError,
  AiIndexManagedError,
  AiIndexNotFoundError,
  AiIndexIdConflictError,
  AiIndexAlreadyExistsError,
} from './errors';
import type { AiIndexDocument, AiIndexStorageClient, StoredAiIndexDocument } from './storage';
import { buildManagedAiIndexDocId, createAiIndexStorageClient } from './storage';

jest.mock('./storage', () => ({
  ...jest.requireActual('./storage'),
  createAiIndexStorageClient: jest.fn(),
}));

const createAiIndexStorageClientMock = createAiIndexStorageClient as jest.Mock;

const createNotFoundError = () =>
  new errors.ResponseError({
    meta: {
      aborted: false,
      attempts: 1,
      connection: null,
      context: null,
      name: 'resource_not_found_exception',
      request: {} as unknown as DiagnosticResult['meta']['request'],
    },
    warnings: [],
    body: 'resource_not_found_exception',
    statusCode: 404,
  });

const createConflictError = () =>
  new errors.ResponseError({
    meta: {
      aborted: false,
      attempts: 1,
      connection: null,
      context: null,
      name: 'version_conflict_engine_exception',
      request: {} as unknown as DiagnosticResult['meta']['request'],
    },
    warnings: [],
    body: 'version_conflict_engine_exception',
    statusCode: 409,
  });

const DEFAULT_SPACE = 'default';
const AI_INDICES_INDEX = '.context-engine-ai-indices';

interface SearchHitInput {
  _id: string;
  _source: Partial<StoredAiIndexDocument>;
  _seq_no?: number;
  _primary_term?: number;
}

const searchResponse = (hits: SearchHitInput[] = []) => ({
  took: 1,
  timed_out: false,
  _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
  hits: {
    hits: hits.map((hit) => ({
      _index: AI_INDICES_INDEX,
      ...hit,
    })),
  },
});

const preferenceDreaming = { enabled: true, facts: [{ type: 'preference' }] };

const aiIndexDocument: AiIndexDocument = {
  id: 'customer_support',
  space: DEFAULT_SPACE,
  description: 'KIs representing previously answered, commonly asked questions',
  managed: false,
  dest: { type: 'data_stream', value: 'ai-index-ds-customer_support' },
  automations: [{ type: 'workflow', value: 'nightly-refresh' }],
  sources: [{ type: 'esql', value: 'FROM ai-index-customer_support | LIMIT 10' }],
  traces: [],
  date_created: '2026-07-08T12:10:30.000Z',
  date_modified: '2026-07-08T12:10:30.000Z',
};

const toHttpItem = (document: AiIndexDocument) => {
  const { space: _space, ...item } = document;
  return item;
};

const storedHit = (
  document: StoredAiIndexDocument,
  {
    id = document.id ?? 'missing',
    seqNo = 7,
    primaryTerm = 2,
  }: { id?: string; seqNo?: number; primaryTerm?: number } = {}
): SearchHitInput => ({
  _id: id,
  _source: document,
  _seq_no: seqNo,
  _primary_term: primaryTerm,
});

describe('AiIndexService', () => {
  let esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;
  let storageClient: jest.Mocked<Pick<AiIndexStorageClient, 'index' | 'search' | 'delete'>>;
  let service: AiIndexService;

  const mockSearchHits = (...hits: SearchHitInput[]) => {
    storageClient.search.mockResolvedValue(
      searchResponse(hits) as Awaited<ReturnType<AiIndexStorageClient['search']>>
    );
  };

  const mockSearchHitsOnce = (...hits: SearchHitInput[]) => {
    storageClient.search.mockResolvedValueOnce(
      searchResponse(hits) as Awaited<ReturnType<AiIndexStorageClient['search']>>
    );
  };

  beforeEach(() => {
    jest.clearAllMocks();
    esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.indices.resolveIndex.mockResponse({
      indices: [],
      aliases: [],
      data_streams: [
        {
          name: 'ai-index-ds-customer_support',
          backing_indices: [],
          timestamp_field: '@timestamp',
        },
      ],
    });

    storageClient = {
      index: jest.fn(),
      search: jest.fn(),
      delete: jest.fn(),
    };
    createAiIndexStorageClientMock.mockReturnValue(storageClient);
    mockSearchHits();

    service = new AiIndexService({
      esClient,
      logger: loggingSystemMock.createLogger(),
    });
  });

  const properties = {
    description: 'KIs representing previously answered, commonly asked questions',
    dest: { type: 'data_stream' as const, value: 'ai-index-ds-customer_support' },
    automations: [{ type: 'workflow' as const, value: 'nightly-refresh' }],
    sources: [{ type: 'esql' as const, value: 'FROM ai-index-customer_support | LIMIT 10' }],
    traces: [],
  };

  describe('create', () => {
    it('indexes a user-created AI index without an id so Elasticsearch assigns _id', async () => {
      await expect(
        service.create('customer_support', DEFAULT_SPACE, properties)
      ).resolves.toBeUndefined();

      expect(storageClient.search).toHaveBeenCalled();
      expect(storageClient.index).toHaveBeenCalledWith({
        refresh: 'wait_for',
        document: expect.objectContaining({
          ...properties,
          id: 'customer_support',
          space: DEFAULT_SPACE,
          date_created: expect.any(String),
          date_modified: expect.any(String),
        }),
      });
      expect(storageClient.index.mock.calls[0][0]).not.toHaveProperty('id');
      expect(storageClient.index.mock.calls[0][0]).not.toHaveProperty('op_type');
    });

    it('throws AiIndexAlreadyExistsError when the id already exists', async () => {
      mockSearchHits(storedHit(aiIndexDocument));

      await expect(
        service.create('customer_support', DEFAULT_SPACE, properties)
      ).rejects.toBeInstanceOf(AiIndexAlreadyExistsError);
      expect(storageClient.index).not.toHaveBeenCalled();
    });

    it('refuses to create a reserved managed id', async () => {
      service = new AiIndexService({
        esClient,
        logger: loggingSystemMock.createLogger(),
        managedBootstrap: {
          isManaged: (id) => id === 'elastic',
          getManagedIds: () => ['elastic'],
          getRegistration: () => undefined,
          ensure: jest.fn(),
        },
      });

      await expect(service.create('elastic', DEFAULT_SPACE, properties)).rejects.toBeInstanceOf(
        AiIndexManagedError
      );
      expect(storageClient.index).not.toHaveBeenCalled();
    });

    it('rejects an invalid dest before writing', async () => {
      await expect(
        service.create('customer_support', DEFAULT_SPACE, {
          ...properties,
          dest: { type: 'data_stream', value: 'customer_support' },
        })
      ).rejects.toBeInstanceOf(InvalidAiIndexDestError);
      expect(storageClient.index).not.toHaveBeenCalled();
    });

    it('rejects a dot-prefixed index dest on create', async () => {
      await expect(
        service.create('elastic', DEFAULT_SPACE, {
          ...properties,
          dest: { type: 'index', value: '.ai-index-idx-elastic-index' },
        })
      ).rejects.toBeInstanceOf(InvalidAiIndexDestError);
      expect(esClient.indices.resolveIndex).not.toHaveBeenCalled();
      expect(storageClient.index).not.toHaveBeenCalled();
    });
  });

  describe('put', () => {
    it('creates an AI index without an id when none exists', async () => {
      await expect(service.put('customer_support', DEFAULT_SPACE, properties)).resolves.toBe(
        'created'
      );

      expect(storageClient.index).toHaveBeenCalledWith({
        refresh: 'wait_for',
        document: expect.objectContaining({
          ...properties,
          id: 'customer_support',
          space: DEFAULT_SPACE,
          managed: false,
          date_created: expect.any(String),
          date_modified: expect.any(String),
        }),
      });
      expect(storageClient.index.mock.calls[0][0]).not.toHaveProperty('id');
      expect(storageClient.index.mock.calls[0][0]).not.toHaveProperty('op_type');
    });

    it('updates an existing AI index, preserving date_created and asserting seq_no', async () => {
      mockSearchHits(storedHit(aiIndexDocument, { id: 'auto-gen-1', seqNo: 7, primaryTerm: 2 }));

      await expect(service.put('customer_support', DEFAULT_SPACE, properties)).resolves.toBe(
        'updated'
      );

      expect(storageClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          size: 1,
          track_total_hits: false,
          seq_no_primary_term: true,
        })
      );

      const [indexArgs] = storageClient.index.mock.calls[0];
      expect(indexArgs.id).toBe('auto-gen-1');
      expect(indexArgs.if_seq_no).toBe(7);
      expect(indexArgs.if_primary_term).toBe(2);
      expect(indexArgs.document?.date_created).toBe(aiIndexDocument.date_created);
      expect(indexArgs.document?.date_modified).not.toBe(aiIndexDocument.date_modified);
    });

    it('persists feedback_analysis when updating an existing AI index', async () => {
      mockSearchHits(storedHit(aiIndexDocument));

      await expect(
        service.put('customer_support', DEFAULT_SPACE, {
          ...properties,
          feedback_analysis: { enabled: true, agent_id: 'my-analysis-agent' },
        })
      ).resolves.toBe('updated');

      const [indexArgs] = storageClient.index.mock.calls[0];
      expect(indexArgs.document?.feedback_analysis).toEqual({
        enabled: true,
        agent_id: 'my-analysis-agent',
      });
    });

    it('throws AiIndexConflictError when a concurrent create wins (409)', async () => {
      storageClient.index.mockRejectedValue(createConflictError());

      await expect(
        service.put('customer_support', DEFAULT_SPACE, properties)
      ).rejects.toBeInstanceOf(AiIndexConflictError);
    });

    it('throws AiIndexConflictError when a concurrent update wins (409)', async () => {
      mockSearchHits(storedHit(aiIndexDocument));
      storageClient.index.mockRejectedValue(createConflictError());

      await expect(
        service.put('customer_support', DEFAULT_SPACE, properties)
      ).rejects.toBeInstanceOf(AiIndexConflictError);
    });

    it('surfaces the conflict, without overwriting, when the entry changed beyond its cursors', async () => {
      mockSearchHitsOnce(
        storedHit(aiIndexDocument, { id: 'auto-gen-1', seqNo: 7, primaryTerm: 2 })
      );
      mockSearchHitsOnce(
        storedHit(
          {
            ...aiIndexDocument,
            automations: [
              ...aiIndexDocument.automations,
              { type: 'workflow', value: 'wf-concurrent' },
            ],
          },
          { id: 'auto-gen-1', seqNo: 8, primaryTerm: 2 }
        )
      );
      storageClient.index.mockRejectedValueOnce(createConflictError());

      await expect(
        service.put('customer_support', DEFAULT_SPACE, properties)
      ).rejects.toBeInstanceOf(AiIndexConflictError);
      expect(storageClient.index).toHaveBeenCalledTimes(1);
    });

    it('surfaces the conflict, without recreating the entry, when it was deleted meanwhile', async () => {
      mockSearchHitsOnce(
        storedHit(aiIndexDocument, { id: 'auto-gen-1', seqNo: 7, primaryTerm: 2 })
      );
      mockSearchHitsOnce();
      storageClient.index.mockRejectedValueOnce(createConflictError());

      await expect(
        service.put('customer_support', DEFAULT_SPACE, properties)
      ).rejects.toBeInstanceOf(AiIndexConflictError);
      expect(storageClient.index).toHaveBeenCalledTimes(1);
    });

    it('retries a conflicting update against the entry as it now is, keeping a cursor saved meanwhile', async () => {
      const cursor = { from: '2026-11-03T00:00:00.000Z', date_saved: '2026-11-03T00:00:01.000Z' };
      mockSearchHitsOnce(
        storedHit(aiIndexDocument, { id: 'auto-gen-1', seqNo: 7, primaryTerm: 2 })
      );
      mockSearchHitsOnce(
        storedHit(
          { ...aiIndexDocument, dreaming_cursors: { memories: cursor } },
          { id: 'auto-gen-1', seqNo: 8, primaryTerm: 2 }
        )
      );
      storageClient.index.mockRejectedValueOnce(createConflictError()).mockResolvedValueOnce({
        _id: 'auto-gen-1',
        _index: AI_INDICES_INDEX,
        _seq_no: 9,
        _primary_term: 2,
        _shards: { total: 1, successful: 1, failed: 0 },
        _version: 3,
        result: 'updated',
      } as Awaited<ReturnType<AiIndexStorageClient['index']>>);

      await expect(service.put('customer_support', DEFAULT_SPACE, properties)).resolves.toBe(
        'updated'
      );

      expect(storageClient.index).toHaveBeenCalledTimes(2);
      const [retryArgs] = storageClient.index.mock.calls[1];
      expect(retryArgs.if_seq_no).toBe(8);
      expect(retryArgs.document?.dreaming_cursors).toEqual({ memories: cursor });
    });

    it('retries against a history that a cursor save changed meanwhile, without losing an interval', async () => {
      const interval = {
        type: 'workflow' as const,
        value: 'nightly-refresh',
        attached_at: '2026-11-02T00:00:00.000Z',
      };
      mockSearchHitsOnce(
        storedHit(aiIndexDocument, { id: 'auto-gen-1', seqNo: 7, primaryTerm: 2 })
      );
      mockSearchHitsOnce(
        storedHit(
          { ...aiIndexDocument, automation_history: [interval] },
          { id: 'auto-gen-1', seqNo: 8, primaryTerm: 2 }
        )
      );
      storageClient.index.mockRejectedValueOnce(createConflictError()).mockResolvedValueOnce({
        _id: 'auto-gen-1',
        _index: AI_INDICES_INDEX,
        _seq_no: 9,
        _primary_term: 2,
        _shards: { total: 1, successful: 1, failed: 0 },
        _version: 3,
        result: 'updated',
      } as Awaited<ReturnType<AiIndexStorageClient['index']>>);

      await expect(service.put('customer_support', DEFAULT_SPACE, properties)).resolves.toBe(
        'updated'
      );

      expect(storageClient.index).toHaveBeenCalledTimes(2);
      const [retryArgs] = storageClient.index.mock.calls[1];
      expect(retryArgs.if_seq_no).toBe(8);
      expect(retryArgs.document?.automation_history).toEqual([interval]);
    });

    it('throws AiIndexManagedError when the entry is managed', async () => {
      mockSearchHits(
        storedHit({ ...aiIndexDocument, managed: true }, { seqNo: 1, primaryTerm: 1 })
      );

      await expect(
        service.put('customer_support', DEFAULT_SPACE, properties)
      ).rejects.toBeInstanceOf(AiIndexManagedError);
      expect(storageClient.index).not.toHaveBeenCalled();
    });

    it('refuses to put a reserved managed id that does not exist yet', async () => {
      service = new AiIndexService({
        esClient,
        logger: loggingSystemMock.createLogger(),
        managedBootstrap: {
          isManaged: (id) => id === 'elastic',
          getManagedIds: () => ['elastic'],
          getRegistration: () => undefined,
          ensure: jest.fn(),
        },
      });

      await expect(service.put('elastic', DEFAULT_SPACE, properties)).rejects.toBeInstanceOf(
        AiIndexManagedError
      );
      expect(storageClient.index).not.toHaveBeenCalled();
    });

    it('allows a data_stream dest with no matches yet (lazy creation)', async () => {
      esClient.indices.resolveIndex.mockResponse({ indices: [], aliases: [], data_streams: [] });

      await expect(service.put('customer_support', DEFAULT_SPACE, properties)).resolves.toBe(
        'created'
      );
      expect(storageClient.index).toHaveBeenCalled();
    });

    it('allows a data_stream dest when resolveIndex returns 404', async () => {
      esClient.indices.resolveIndex.mockRejectedValue(createNotFoundError());

      await expect(service.put('customer_support', DEFAULT_SPACE, properties)).resolves.toBe(
        'created'
      );
      expect(storageClient.index).toHaveBeenCalled();
    });

    it('rejects a data_stream dest when an alias exists at that name', async () => {
      esClient.indices.resolveIndex.mockResponse({
        indices: [],
        aliases: [{ name: 'ai-index-ds-customer_support', indices: ['ai-index-ds-a'] }],
        data_streams: [],
      });

      await expect(service.put('customer_support', DEFAULT_SPACE, properties)).rejects.toThrow(
        /'ai-index-ds-customer_support' is an alias/
      );
      expect(storageClient.index).not.toHaveBeenCalled();
    });

    it('rejects a data_stream dest when a plain index exists at that name', async () => {
      esClient.indices.resolveIndex.mockResponse({
        indices: [{ name: 'ai-index-ds-customer_support', attributes: ['open'] }],
        aliases: [],
        data_streams: [],
      });

      await expect(
        service.put('customer_support', DEFAULT_SPACE, properties)
      ).rejects.toBeInstanceOf(InvalidAiIndexDestError);
      expect(storageClient.index).not.toHaveBeenCalled();
    });

    it('rejects a data_stream dest value not prefixed with ai-index-ds- without resolving it', async () => {
      await expect(
        service.put('customer_support', DEFAULT_SPACE, {
          ...properties,
          dest: { type: 'data_stream', value: 'customer_support' },
        })
      ).rejects.toBeInstanceOf(InvalidAiIndexDestError);
      expect(esClient.indices.resolveIndex).not.toHaveBeenCalled();
      expect(storageClient.index).not.toHaveBeenCalled();
    });

    it('rejects a data_stream dest not prefixed with ai-index-ds-', async () => {
      esClient.indices.resolveIndex.mockResponse({
        indices: [],
        aliases: [],
        data_streams: [
          {
            name: 'ai-index-idx-customer_support',
            backing_indices: [],
            timestamp_field: '@timestamp',
          },
        ],
      });

      await expect(
        service.put('customer_support', DEFAULT_SPACE, properties)
      ).rejects.toBeInstanceOf(InvalidAiIndexDestError);
      expect(storageClient.index).not.toHaveBeenCalled();
    });

    const indexProperties = {
      ...properties,
      dest: { type: 'index' as const, value: 'ai-index-idx-logs' },
    };

    it('creates an index AI index when the value matches an index', async () => {
      esClient.indices.resolveIndex.mockResponse({
        indices: [{ name: 'ai-index-idx-logs-app', attributes: ['open'] }],
        aliases: [],
        data_streams: [],
      });

      await expect(service.put('logs', DEFAULT_SPACE, indexProperties)).resolves.toBe('created');
      expect(storageClient.index).toHaveBeenCalled();
    });

    it('allows an index dest that matches no index yet (lazy creation)', async () => {
      esClient.indices.resolveIndex.mockResponse({
        indices: [],
        aliases: [],
        data_streams: [],
      });

      await expect(service.put('logs', DEFAULT_SPACE, indexProperties)).resolves.toBe('created');
      expect(storageClient.index).toHaveBeenCalled();
    });

    it('rejects an index dest when an alias exists at that name', async () => {
      esClient.indices.resolveIndex.mockResponse({
        indices: [],
        aliases: [{ name: 'ai-index-idx-logs', indices: ['ai-index-idx-a', 'ai-index-idx-b'] }],
        data_streams: [],
      });

      await expect(service.put('logs', DEFAULT_SPACE, indexProperties)).rejects.toBeInstanceOf(
        InvalidAiIndexDestError
      );
      expect(storageClient.index).not.toHaveBeenCalled();
    });

    it('rejects an index dest when a data stream exists at that name', async () => {
      esClient.indices.resolveIndex.mockResponse({
        indices: [],
        aliases: [],
        data_streams: [
          { name: 'ai-index-idx-logs', backing_indices: [], timestamp_field: '@timestamp' },
        ],
      });

      await expect(service.put('logs', DEFAULT_SPACE, indexProperties)).rejects.toBeInstanceOf(
        InvalidAiIndexDestError
      );
      expect(storageClient.index).not.toHaveBeenCalled();
    });

    it('rejects a system index dest', async () => {
      esClient.indices.resolveIndex.mockResponse({
        indices: [{ name: 'ai-index-idx-security', attributes: ['open', 'hidden', 'system'] }],
        aliases: [],
        data_streams: [],
      });

      await expect(service.put('logs', DEFAULT_SPACE, indexProperties)).rejects.toBeInstanceOf(
        InvalidAiIndexDestError
      );
      expect(storageClient.index).not.toHaveBeenCalled();
    });

    it('allows a hidden but non-system index dest', async () => {
      esClient.indices.resolveIndex.mockResponse({
        indices: [{ name: 'ai-index-idx-sml-data', attributes: ['open', 'hidden'] }],
        aliases: [],
        data_streams: [],
      });

      await expect(service.put('logs', DEFAULT_SPACE, indexProperties)).resolves.toBe('created');
      // Hidden indices only resolve when expand_wildcards includes them.
      expect(esClient.indices.resolveIndex).toHaveBeenCalledWith({
        name: indexProperties.dest.value,
        expand_wildcards: ['open', 'hidden', 'closed'],
      });
      expect(storageClient.index).toHaveBeenCalled();
    });

    it('allows a closed hidden but non-system index dest', async () => {
      esClient.indices.resolveIndex.mockResponse({
        indices: [{ name: 'ai-index-idx-sml-data', attributes: ['closed', 'hidden'] }],
        aliases: [],
        data_streams: [],
      });

      await expect(service.put('logs', DEFAULT_SPACE, indexProperties)).resolves.toBe('created');
      // Closed indices only resolve when expand_wildcards includes 'closed'.
      expect(esClient.indices.resolveIndex).toHaveBeenCalledWith({
        name: indexProperties.dest.value,
        expand_wildcards: ['open', 'hidden', 'closed'],
      });
      expect(storageClient.index).toHaveBeenCalled();
    });

    it('rejects a wildcard index dest without resolving it', async () => {
      await expect(
        service.put('logs', DEFAULT_SPACE, {
          ...indexProperties,
          dest: { type: 'index', value: 'ai-index-idx-logs-*' },
        })
      ).rejects.toThrow(/must name a single index or data stream, not a pattern/);
      expect(esClient.indices.resolveIndex).not.toHaveBeenCalled();
      expect(storageClient.index).not.toHaveBeenCalled();
    });

    it('rejects a comma-separated index dest without resolving it', async () => {
      await expect(
        service.put('logs', DEFAULT_SPACE, {
          ...indexProperties,
          dest: { type: 'index', value: 'ai-index-idx-logs,ai-index-idx-kibana' },
        })
      ).rejects.toBeInstanceOf(InvalidAiIndexDestError);
      expect(esClient.indices.resolveIndex).not.toHaveBeenCalled();
      expect(storageClient.index).not.toHaveBeenCalled();
    });

    it('rejects an index dest whose id has invalid characters', async () => {
      await expect(
        service.put('logs', DEFAULT_SPACE, {
          ...indexProperties,
          dest: { type: 'index', value: 'ai-index-idx-logs?' },
        })
      ).rejects.toThrow(/the part after 'ai-index-idx-' must be a valid AI index id/);
      expect(esClient.indices.resolveIndex).not.toHaveBeenCalled();
      expect(storageClient.index).not.toHaveBeenCalled();
    });

    it('rejects an index dest value not prefixed with ai-index-idx- without resolving it', async () => {
      await expect(
        service.put('logs', DEFAULT_SPACE, {
          ...indexProperties,
          dest: { type: 'index', value: '.kibana' },
        })
      ).rejects.toBeInstanceOf(InvalidAiIndexDestError);
      expect(esClient.indices.resolveIndex).not.toHaveBeenCalled();
      expect(storageClient.index).not.toHaveBeenCalled();
    });

    it('rejects an index dest not prefixed with ai-index-idx-', async () => {
      esClient.indices.resolveIndex.mockResponse({
        indices: [{ name: 'ai-index-logs-app', attributes: ['open'] }],
        aliases: [],
        data_streams: [],
      });

      await expect(service.put('logs', DEFAULT_SPACE, indexProperties)).rejects.toBeInstanceOf(
        InvalidAiIndexDestError
      );
      expect(storageClient.index).not.toHaveBeenCalled();
    });

    it('rejects a dot-prefixed index dest on put', async () => {
      await expect(
        service.put('elastic', DEFAULT_SPACE, {
          ...indexProperties,
          dest: { type: 'index', value: '.ai-index-idx-elastic-index' },
        })
      ).rejects.toBeInstanceOf(InvalidAiIndexDestError);
      expect(esClient.indices.resolveIndex).not.toHaveBeenCalled();
      expect(storageClient.index).not.toHaveBeenCalled();
    });
  });

  describe('putManaged', () => {
    const managedProperties = {
      description: 'Elastic managed AI index',
      dest: { type: 'index' as const, value: 'ai-index-idx-sml-data' },
      automations: [],
      sources: [],
      traces: [],
    };

    const mockValidIndexDest = () =>
      esClient.indices.resolveIndex.mockResponse({
        indices: [{ name: 'ai-index-idx-sml-data', attributes: ['open'] }],
        aliases: [],
        data_streams: [],
      });

    it('indexes a managed AI index at ${space}:${id} with op_type create', async () => {
      mockValidIndexDest();

      await expect(service.putManaged('elastic', DEFAULT_SPACE, managedProperties)).resolves.toBe(
        'created'
      );

      expect(storageClient.index).toHaveBeenCalledWith({
        id: buildManagedAiIndexDocId(DEFAULT_SPACE, 'elastic'),
        op_type: 'create',
        refresh: 'wait_for',
        document: expect.objectContaining({
          id: 'elastic',
          space: DEFAULT_SPACE,
          managed: true,
        }),
      });
    });

    it('persists an explicit memory opt-in for a managed AI index', async () => {
      mockValidIndexDest();

      await service.putManaged('elastic', DEFAULT_SPACE, {
        ...managedProperties,
      });

      expect(storageClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            managed: true,
          }),
        })
      );
    });

    it('overwrites an existing managed entry (idempotent upsert)', async () => {
      mockValidIndexDest();
      mockSearchHits(
        storedHit(
          {
            ...aiIndexDocument,
            id: 'elastic',
            managed: true,
          },
          { id: buildManagedAiIndexDocId(DEFAULT_SPACE, 'elastic') }
        )
      );

      await expect(service.putManaged('elastic', DEFAULT_SPACE, managedProperties)).resolves.toBe(
        'updated'
      );

      const [indexArgs] = storageClient.index.mock.calls[0];
      expect(indexArgs.id).toBe(buildManagedAiIndexDocId(DEFAULT_SPACE, 'elastic'));
      expect(indexArgs.if_seq_no).toBe(7);
      expect(indexArgs.if_primary_term).toBe(2);
      expect(indexArgs.document?.managed).toBe(true);
    });

    it('throws AiIndexIdConflictError when the id is taken by an unmanaged entry', async () => {
      mockValidIndexDest();
      mockSearchHits(
        storedHit({
          ...aiIndexDocument,
          id: 'elastic',
          managed: false,
        })
      );

      await expect(
        service.putManaged('elastic', DEFAULT_SPACE, managedProperties)
      ).rejects.toBeInstanceOf(AiIndexIdConflictError);
      expect(storageClient.index).not.toHaveBeenCalled();
    });

    it('accepts a dot-prefixed managed index dest', async () => {
      esClient.indices.resolveIndex.mockResponse({
        indices: [{ name: '.ai-index-idx-elastic-index', attributes: ['open'] }],
        aliases: [],
        data_streams: [],
      });

      await expect(
        service.putManaged('elastic', DEFAULT_SPACE, {
          ...managedProperties,
          dest: { type: 'index', value: '.ai-index-idx-elastic-index' },
        })
      ).resolves.toBe('created');
      expect(storageClient.index).toHaveBeenCalled();
    });

    it('accepts a dot-prefixed managed data_stream dest', async () => {
      esClient.indices.resolveIndex.mockResponse({
        indices: [],
        aliases: [],
        data_streams: [
          {
            name: '.ai-index-ds-elastic-stream',
            backing_indices: [],
            timestamp_field: '@timestamp',
          },
        ],
      });

      await expect(
        service.putManaged('elastic', DEFAULT_SPACE, {
          ...managedProperties,
          dest: { type: 'data_stream', value: '.ai-index-ds-elastic-stream' },
        })
      ).resolves.toBe('created');
      expect(storageClient.index).toHaveBeenCalled();
    });
  });

  describe('listSpendTargets', () => {
    it('returns the attachment periods of every AI index in the space', async () => {
      mockSearchHits(
        storedHit(aiIndexDocument),
        storedHit({ ...aiIndexDocument, id: 'other', automations: [] }, { id: 'other' })
      );

      await expect(service.listSpendTargets(DEFAULT_SPACE)).resolves.toEqual([
        { id: 'customer_support', automations: [{ workflowId: 'nightly-refresh' }] },
        { id: 'other', automations: [] },
      ]);
    });

    it('counts the dreaming workflows of a managed AI index, which are not attached as automations', async () => {
      mockSearchHits(
        storedHit({
          ...aiIndexDocument,
          managed: true,
          automations: [],
          dreaming: preferenceDreaming,
        })
      );

      const [target] = await service.listSpendTargets(DEFAULT_SPACE);

      expect(target.automations).toEqual(
        expect.arrayContaining(
          attachedDreamingWorkflowIdsFor('customer_support', DEFAULT_SPACE).map((workflowId) => ({
            workflowId,
          }))
        )
      );
      expect(target.automations).toEqual(
        expect.arrayContaining([
          { workflowId: dreamingWorkflowIdFor('customer_support', DEFAULT_SPACE) },
        ])
      );
    });

    it('counts each batch workflow toward its parent, for managed and attached AI indices', async () => {
      const pairsFor = (id: string) => [
        {
          parentId: dreamingWorkflowIdFor(id, DEFAULT_SPACE),
          batchId: dreamingBatchWorkflowIdFor(id, DEFAULT_SPACE),
        },
        {
          parentId: relationshipsWorkflowIdFor(id, DEFAULT_SPACE),
          batchId: relationshipsBatchWorkflowIdFor(id, DEFAULT_SPACE),
        },
        {
          parentId: transcriptDreamingWorkflowIdFor(id, DEFAULT_SPACE),
          batchId: transcriptDreamingBatchWorkflowIdFor(id, DEFAULT_SPACE),
        },
      ];
      const attachedPairs = pairsFor('attached');
      mockSearchHits(
        storedHit({
          ...aiIndexDocument,
          managed: true,
          automations: [],
          dreaming: preferenceDreaming,
        }),
        storedHit(
          {
            ...aiIndexDocument,
            id: 'attached',
            automations: attachedPairs.map(({ parentId }) => ({
              type: 'workflow' as const,
              value: parentId,
            })),
            automation_history: attachedPairs.map(({ parentId }) => ({
              type: 'workflow' as const,
              value: parentId,
              attached_at: '2026-07-03T00:00:00.000Z',
            })),
          },
          { id: 'attached' }
        )
      );

      const [managed, attached] = await service.listSpendTargets(DEFAULT_SPACE);

      expect(managed.automations).toEqual(
        expect.arrayContaining(
          pairsFor('customer_support').map(({ parentId, batchId }) => ({
            workflowId: batchId,
            countsAs: parentId,
          }))
        )
      );
      expect(attached.automations).toEqual(
        expect.arrayContaining(
          attachedPairs.map(({ parentId, batchId }) => ({
            workflowId: batchId,
            countsAs: parentId,
            attachedAt: '2026-07-03T00:00:00.000Z',
          }))
        )
      );
    });

    it('adds no dreaming workflows to a managed AI index without a dreaming config, or to an unmanaged one', async () => {
      mockSearchHits(
        storedHit({ ...aiIndexDocument, managed: true, automations: [] }),
        storedHit(
          { ...aiIndexDocument, id: 'other', automations: [], dreaming: preferenceDreaming },
          { id: 'other' }
        )
      );

      await expect(service.listSpendTargets(DEFAULT_SPACE)).resolves.toEqual([
        { id: 'customer_support', automations: [] },
        { id: 'other', automations: [] },
      ]);
    });

    it('treats an open interval of a detached automation as closed when the document was last written', async () => {
      mockSearchHits(
        storedHit({
          ...aiIndexDocument,
          automations: [],
          date_modified: '2026-07-10T08:00:00.000Z',
          automation_history: [
            { type: 'workflow', value: 'stale', attached_at: '2026-07-03T00:00:00.000Z' },
          ],
        })
      );

      await expect(service.listSpendTargets(DEFAULT_SPACE)).resolves.toEqual([
        {
          id: 'customer_support',
          automations: [
            {
              workflowId: 'stale',
              attachedAt: '2026-07-03T00:00:00.000Z',
              removedAt: '2026-07-10T08:00:00.000Z',
            },
          ],
        },
      ]);
    });

    it('returns recorded periods, including removed ones, and an active legacy entry as open', async () => {
      mockSearchHits(
        storedHit({
          ...aiIndexDocument,
          automations: [
            { type: 'workflow', value: 'recorded' },
            { type: 'workflow', value: 'legacy' },
          ],
          automation_history: [
            { type: 'workflow', value: 'recorded', attached_at: '2026-07-02T00:00:00.000Z' },
            {
              type: 'workflow',
              value: 'gone',
              attached_at: '2026-07-01T00:00:00.000Z',
              removed_at: '2026-07-05T00:00:00.000Z',
            },
          ],
        })
      );

      await expect(service.listSpendTargets(DEFAULT_SPACE)).resolves.toEqual([
        {
          id: 'customer_support',
          automations: [
            { workflowId: 'recorded', attachedAt: '2026-07-02T00:00:00.000Z' },
            {
              workflowId: 'gone',
              attachedAt: '2026-07-01T00:00:00.000Z',
              removedAt: '2026-07-05T00:00:00.000Z',
            },
            { workflowId: 'legacy' },
          ],
        },
      ]);
    });
  });

  describe('automation history', () => {
    const NOW = new Date('2026-07-20T10:00:00.000Z');
    const wf = (value: string) => ({ type: 'workflow' as const, value });
    const writtenHistory = (call = 0) =>
      storageClient.index.mock.calls[call][0].document?.automation_history;

    beforeEach(() => {
      jest.useFakeTimers().setSystemTime(NOW);
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('opens an interval for every automation of a new AI index', async () => {
      await service.create('customer_support', DEFAULT_SPACE, properties);

      expect(writtenHistory()).toEqual([
        { ...wf('nightly-refresh'), attached_at: NOW.toISOString() },
      ]);
    });

    it('opens intervals when a PUT creates the AI index', async () => {
      await service.put('customer_support', DEFAULT_SPACE, {
        ...properties,
        automations: [wf('a'), wf('b')],
      });

      expect(writtenHistory()).toEqual([
        { ...wf('a'), attached_at: NOW.toISOString() },
        { ...wf('b'), attached_at: NOW.toISOString() },
      ]);
    });

    it('treats an automation a PUT drops as removed and one it adds as attached', async () => {
      mockSearchHits(
        storedHit({
          ...aiIndexDocument,
          automations: [wf('kept'), wf('dropped')],
          automation_history: [
            { ...wf('kept'), attached_at: '2026-07-02T00:00:00.000Z' },
            { ...wf('dropped'), attached_at: '2026-07-03T00:00:00.000Z' },
          ],
        })
      );

      await service.put('customer_support', DEFAULT_SPACE, {
        ...properties,
        automations: [wf('kept'), wf('added')],
      });

      expect(writtenHistory()).toEqual([
        { ...wf('kept'), attached_at: '2026-07-02T00:00:00.000Z' },
        {
          ...wf('dropped'),
          attached_at: '2026-07-03T00:00:00.000Z',
          removed_at: NOW.toISOString(),
        },
        { ...wf('added'), attached_at: NOW.toISOString() },
      ]);
    });

    it('records an open-start interval for a legacy automation on its first history write', async () => {
      mockSearchHits(storedHit({ ...aiIndexDocument, automations: [wf('legacy')] }));

      await service.addAutomation('customer_support', DEFAULT_SPACE, wf('new'));

      expect(writtenHistory()).toEqual([
        wf('legacy'),
        { ...wf('new'), attached_at: NOW.toISOString() },
      ]);
    });

    it('closes the open-start interval when a legacy automation is removed', async () => {
      mockSearchHits(storedHit({ ...aiIndexDocument, automations: [wf('legacy')] }));

      await service.removeAutomation('customer_support', DEFAULT_SPACE, wf('legacy'));

      expect(writtenHistory()).toEqual([{ ...wf('legacy'), removed_at: NOW.toISOString() }]);
    });

    it('keeps removed automations out of the item and the limit, and re-attaching opens a new interval', async () => {
      mockSearchHits(
        storedHit({
          ...aiIndexDocument,
          automations: [],
          automation_history: [
            {
              ...wf('nightly-refresh'),
              attached_at: '2026-07-02T00:00:00.000Z',
              removed_at: '2026-07-05T00:00:00.000Z',
            },
          ],
        })
      );

      await expect(service.get('customer_support', DEFAULT_SPACE)).resolves.toMatchObject({
        automations: [],
      });
      expect(Object.keys(await service.get('customer_support', DEFAULT_SPACE))).not.toContain(
        'automation_history'
      );

      await service.addAutomation('customer_support', DEFAULT_SPACE, wf('nightly-refresh'));

      expect(writtenHistory()).toEqual([
        {
          ...wf('nightly-refresh'),
          attached_at: '2026-07-02T00:00:00.000Z',
          removed_at: '2026-07-05T00:00:00.000Z',
        },
        { ...wf('nightly-refresh'), attached_at: NOW.toISOString() },
      ]);
    });

    it('prunes intervals that closed before the current window', async () => {
      mockSearchHits(
        storedHit({
          ...aiIndexDocument,
          automations: [],
          automation_history: [
            {
              ...wf('old'),
              attached_at: '2026-05-02T00:00:00.000Z',
              removed_at: '2026-06-30T23:59:59.000Z',
            },
            {
              ...wf('recent'),
              attached_at: '2026-06-02T00:00:00.000Z',
              removed_at: '2026-07-01T00:00:00.000Z',
            },
          ],
        })
      );

      await service.addAutomation('customer_support', DEFAULT_SPACE, wf('new'));

      expect(writtenHistory()?.map(({ value }) => value)).toEqual(['recent', 'new']);
    });

    it('closes an open interval whose automation a writer dropped without closing it', async () => {
      mockSearchHits(
        storedHit({
          ...aiIndexDocument,
          automations: [wf('kept')],
          date_modified: '2026-07-10T08:00:00.000Z',
          automation_history: [
            { ...wf('kept'), attached_at: '2026-07-02T00:00:00.000Z' },
            { ...wf('stale'), attached_at: '2026-07-03T00:00:00.000Z' },
          ],
        })
      );

      await service.setDreaming('customer_support', DEFAULT_SPACE, { enabled: false } as never);

      expect(writtenHistory()).toEqual([
        { ...wf('kept'), attached_at: '2026-07-02T00:00:00.000Z' },
        {
          ...wf('stale'),
          attached_at: '2026-07-03T00:00:00.000Z',
          removed_at: '2026-07-10T08:00:00.000Z',
        },
      ]);
    });

    it('closes the stale interval before opening a new one when an automation is re-attached', async () => {
      mockSearchHits(
        storedHit({
          ...aiIndexDocument,
          automations: [],
          date_modified: '2026-07-10T08:00:00.000Z',
          automation_history: [{ ...wf('back'), attached_at: '2026-07-03T00:00:00.000Z' }],
        })
      );

      await service.addAutomation('customer_support', DEFAULT_SPACE, wf('back'));

      expect(writtenHistory()).toEqual([
        {
          ...wf('back'),
          attached_at: '2026-07-03T00:00:00.000Z',
          removed_at: '2026-07-10T08:00:00.000Z',
        },
        { ...wf('back'), attached_at: NOW.toISOString() },
      ]);
    });

    it('keeps the history when the document is rewritten without changing automations', async () => {
      mockSearchHits(
        storedHit({
          ...aiIndexDocument,
          automation_history: [
            { ...wf('nightly-refresh'), attached_at: '2026-07-02T00:00:00.000Z' },
          ],
        })
      );

      await service.setDreaming('customer_support', DEFAULT_SPACE, { enabled: false } as never);

      expect(writtenHistory()).toEqual([
        { ...wf('nightly-refresh'), attached_at: '2026-07-02T00:00:00.000Z' },
      ]);
    });
  });

  describe('setFeedbackAnalysis', () => {
    const feedbackAnalysis = {
      enabled: true,
      agent_id: 'my-analysis-agent',
      schedule: { interval: '24h' },
      signal_time_range: { type: 'relative' as const, from: 'now-30d' },
    };

    const mockStored = (document: AiIndexDocument) => {
      mockSearchHits(storedHit(document));
    };

    it('writes the block and leaves the rest of the entry untouched', async () => {
      mockStored(aiIndexDocument);

      await expect(
        service.setFeedbackAnalysis('customer_support', DEFAULT_SPACE, feedbackAnalysis)
      ).resolves.toEqual(feedbackAnalysis);

      const [indexArgs] = storageClient.index.mock.calls[0];
      expect(indexArgs.document).toEqual(
        expect.objectContaining({
          feedback_analysis: feedbackAnalysis,
          description: aiIndexDocument.description,
          dest: aiIndexDocument.dest,
          automations: aiIndexDocument.automations,
          sources: aiIndexDocument.sources,
          date_created: aiIndexDocument.date_created,
        })
      );
    });

    it('guards the write with optimistic concurrency control', async () => {
      mockStored(aiIndexDocument);

      await service.setFeedbackAnalysis('customer_support', DEFAULT_SPACE, feedbackAnalysis);

      const [indexArgs] = storageClient.index.mock.calls[0];
      expect(indexArgs.if_seq_no).toBe(7);
      expect(indexArgs.if_primary_term).toBe(2);
    });

    it('is permitted on managed AI indices, and preserves the managed flag', async () => {
      mockStored({ ...aiIndexDocument, managed: true });

      await expect(
        service.setFeedbackAnalysis('customer_support', DEFAULT_SPACE, feedbackAnalysis)
      ).resolves.toEqual(feedbackAnalysis);

      const [indexArgs] = storageClient.index.mock.calls[0];
      expect(indexArgs.document?.managed).toBe(true);
    });

    it('replaces the previous block rather than merging into it', async () => {
      mockStored({
        ...aiIndexDocument,
        feedback_analysis: { enabled: true, agent_id: 'previous-agent' },
      });

      await service.setFeedbackAnalysis('customer_support', DEFAULT_SPACE, { enabled: false });

      const [indexArgs] = storageClient.index.mock.calls[0];
      expect(indexArgs.document?.feedback_analysis).toEqual({ enabled: false });
    });

    it('does not re-validate the dest, so a stale backing store can still be switched off', async () => {
      mockStored(aiIndexDocument);

      await service.setFeedbackAnalysis('customer_support', DEFAULT_SPACE, { enabled: false });

      expect(esClient.indices.resolveIndex).not.toHaveBeenCalled();
    });

    it('throws AiIndexNotFoundError when the AI index does not exist', async () => {
      await expect(
        service.setFeedbackAnalysis('missing', DEFAULT_SPACE, feedbackAnalysis)
      ).rejects.toBeInstanceOf(AiIndexNotFoundError);
      expect(storageClient.index).not.toHaveBeenCalled();
    });

    it('throws AiIndexConflictError when a concurrent write wins (409)', async () => {
      mockStored(aiIndexDocument);
      storageClient.index.mockRejectedValue(createConflictError());

      await expect(
        service.setFeedbackAnalysis('customer_support', DEFAULT_SPACE, feedbackAnalysis)
      ).rejects.toBeInstanceOf(AiIndexConflictError);
    });
  });

  describe('dreaming', () => {
    const dreaming = {
      enabled: true,
      instructions: 'Remember what customers prefer.',
      facts: [{ type: 'preference', description: 'Something a customer wants.' }],
    };

    it('keeps the stored config when the AI index is replaced', async () => {
      mockSearchHits(storedHit({ ...aiIndexDocument, dreaming }));

      await service.put('customer_support', DEFAULT_SPACE, properties);

      expect(storageClient.index.mock.calls[0][0].document?.dreaming).toEqual(dreaming);
    });

    it('keeps the stored config when a managed AI index is registered again', async () => {
      mockSearchHits(storedHit({ ...aiIndexDocument, managed: true, dreaming }));

      await service.putManaged('customer_support', DEFAULT_SPACE, properties);

      expect(storageClient.index.mock.calls[0][0].document?.dreaming).toEqual(dreaming);
    });

    it('returns the stored config on read', async () => {
      mockSearchHits(storedHit({ ...aiIndexDocument, dreaming }));

      await expect(service.get('customer_support', DEFAULT_SPACE)).resolves.toEqual(
        expect.objectContaining({ dreaming })
      );
    });

    it.each([[[{ type: 'buys', source: 'customer', target: 'product' }]], [null]])(
      'drops the relationship types configs carried before relationships left dreaming: %j',
      async (edges) => {
        const entities = { nodes: [{ type: 'customer' }, { type: 'product' }] };
        mockSearchHits(
          storedHit({
            ...aiIndexDocument,
            dreaming: { ...dreaming, entities: { ...entities, edges } },
          })
        );

        await expect(service.get('customer_support', DEFAULT_SPACE)).resolves.toEqual(
          expect.objectContaining({ dreaming: { ...dreaming, entities } })
        );
      }
    );

    describe('setDreaming', () => {
      it('writes the config and leaves the rest of the entry untouched', async () => {
        mockSearchHits(storedHit(aiIndexDocument));

        await expect(
          service.setDreaming('customer_support', DEFAULT_SPACE, dreaming)
        ).resolves.toEqual(dreaming);

        const [indexArgs] = storageClient.index.mock.calls[0];
        expect(indexArgs.document).toEqual(
          expect.objectContaining({
            dreaming,
            description: aiIndexDocument.description,
            dest: aiIndexDocument.dest,
            automations: aiIndexDocument.automations,
            date_created: aiIndexDocument.date_created,
          })
        );
        expect(indexArgs.if_seq_no).toBe(7);
        expect(indexArgs.if_primary_term).toBe(2);
      });

      it('replaces the previous config rather than merging into it', async () => {
        mockSearchHits(storedHit({ ...aiIndexDocument, dreaming }));

        await service.setDreaming('customer_support', DEFAULT_SPACE, { enabled: false });

        const [indexArgs] = storageClient.index.mock.calls[0];
        expect(indexArgs.document?.dreaming).toEqual({ enabled: false });
      });

      it('is permitted on managed AI indices, and keeps them managed', async () => {
        mockSearchHits(storedHit({ ...aiIndexDocument, managed: true }));

        await service.setDreaming('customer_support', DEFAULT_SPACE, dreaming);

        const [indexArgs] = storageClient.index.mock.calls[0];
        expect(indexArgs.document?.managed).toBe(true);
      });

      it('throws AiIndexNotFoundError when the AI index does not exist', async () => {
        await expect(
          service.setDreaming('missing', DEFAULT_SPACE, dreaming)
        ).rejects.toBeInstanceOf(AiIndexNotFoundError);
      });

      it('reads again and writes again when a concurrent write wins, and keeps what that write changed', async () => {
        mockSearchHitsOnce(storedHit(aiIndexDocument));
        mockSearchHitsOnce(
          storedHit(
            { ...aiIndexDocument, automations: [{ type: 'workflow', value: 'wf-1' }] },
            { seqNo: 8 }
          )
        );
        storageClient.index.mockRejectedValueOnce(createConflictError());
        storageClient.index.mockResolvedValueOnce({} as never);

        await expect(
          service.setDreaming('customer_support', DEFAULT_SPACE, dreaming)
        ).resolves.toEqual(dreaming);

        expect(storageClient.index).toHaveBeenCalledTimes(2);
        const [retryArgs] = storageClient.index.mock.calls[1];
        expect(retryArgs.if_seq_no).toBe(8);
        expect(retryArgs.document).toEqual(
          expect.objectContaining({ dreaming, automations: [{ type: 'workflow', value: 'wf-1' }] })
        );
      });

      it('throws AiIndexConflictError when concurrent writes keep winning, after a bounded number of tries', async () => {
        mockSearchHits(storedHit(aiIndexDocument));
        storageClient.index.mockRejectedValue(createConflictError());

        await expect(
          service.setDreaming('customer_support', DEFAULT_SPACE, dreaming)
        ).rejects.toBeInstanceOf(AiIndexConflictError);
        expect(storageClient.index).toHaveBeenCalledTimes(3);
      });
    });

    describe('dreaming cursors', () => {
      const cursor = {
        from: '2026-07-09T10:00:00.000Z',
        after: 'memory-9',
        date_saved: '2026-07-09T10:05:00.000Z',
      };

      it('reads the cursor of a source, and nothing before one is saved', async () => {
        mockSearchHits(
          storedHit({ ...aiIndexDocument, dreaming_cursors: { transcripts: cursor } })
        );

        await expect(
          service.getDreamingCursor('customer_support', DEFAULT_SPACE, 'transcripts')
        ).resolves.toEqual(cursor);
        await expect(
          service.getDreamingCursor('customer_support', DEFAULT_SPACE, 'memories')
        ).resolves.toBeUndefined();
      });

      it('saves a cursor beside the one of the other source, leaving the rest untouched', async () => {
        mockSearchHits(
          storedHit({ ...aiIndexDocument, dreaming_cursors: { transcripts: cursor } })
        );

        await service.setDreamingCursor('customer_support', DEFAULT_SPACE, 'memories', {
          from: '2026-07-10T00:00:00.000Z',
          after: 'memory-12',
        });

        const [indexArgs] = storageClient.index.mock.calls[0];
        expect(indexArgs.document).toEqual(
          expect.objectContaining({
            dreaming_cursors: {
              transcripts: cursor,
              memories: {
                from: '2026-07-10T00:00:00.000Z',
                after: 'memory-12',
                date_saved: expect.any(String),
              },
            },
            description: aiIndexDocument.description,
            dest: aiIndexDocument.dest,
            date_created: aiIndexDocument.date_created,
            date_modified: aiIndexDocument.date_modified,
          })
        );
        expect(indexArgs.if_seq_no).toBe(7);
      });

      it('keeps a cursor that is ahead of the one it is given, and returns it', async () => {
        mockSearchHits(storedHit({ ...aiIndexDocument, dreaming_cursors: { memories: cursor } }));

        await expect(
          service.setDreamingCursor('customer_support', DEFAULT_SPACE, 'memories', {
            from: '2026-07-09T09:00:00.000Z',
          })
        ).resolves.toEqual({ from: cursor.from, after: cursor.after });
        await expect(
          service.setDreamingCursor('customer_support', DEFAULT_SPACE, 'memories', {
            from: cursor.from,
            after: 'memory-1',
          })
        ).resolves.toEqual({ from: cursor.from, after: cursor.after });

        expect(storageClient.index).not.toHaveBeenCalled();
      });

      it('orders transcript tie-breakers by session id, seq, then event id, not by their JSON text', async () => {
        const saved = {
          from: cursor.from,
          after: encodeAfter({ sessionId: 's', seq: 9, eventId: 'e-5' }),
          date_saved: cursor.date_saved,
        };
        mockSearchHits(storedHit({ ...aiIndexDocument, dreaming_cursors: { transcripts: saved } }));

        // Session 's!' sorts after 's', though its JSON text sorts before.
        await service.setDreamingCursor('customer_support', DEFAULT_SPACE, 'transcripts', {
          from: cursor.from,
          after: encodeAfter({ sessionId: 's!', seq: 1, eventId: 'e-1' }),
        });
        expect(storageClient.index).toHaveBeenCalledTimes(1);

        // The same session orders by event id.
        await expect(
          service.setDreamingCursor('customer_support', DEFAULT_SPACE, 'transcripts', {
            from: cursor.from,
            after: encodeAfter({ sessionId: 's', seq: 9, eventId: 'e-1' }),
          })
        ).resolves.toEqual({ from: cursor.from, after: saved.after });
        expect(storageClient.index).toHaveBeenCalledTimes(1);

        await service.setDreamingCursor('customer_support', DEFAULT_SPACE, 'transcripts', {
          from: cursor.from,
          after: encodeAfter({ sessionId: 's', seq: 10, eventId: 'e-1' }),
        });
        expect(storageClient.index).toHaveBeenCalledTimes(2);
      });

      it('moves on from a transcript cursor saved without a seq', async () => {
        const saved = { from: cursor.from, after: '["s","e-5"]', date_saved: cursor.date_saved };
        mockSearchHits(storedHit({ ...aiIndexDocument, dreaming_cursors: { transcripts: saved } }));

        await service.setDreamingCursor('customer_support', DEFAULT_SPACE, 'transcripts', {
          from: cursor.from,
          after: encodeAfter({ sessionId: 's', seq: 0, eventId: 'e-1' }),
        });

        expect(storageClient.index).toHaveBeenCalledTimes(1);
      });

      it('counts a cursor with no tie-breaker as ahead of any at the same time', async () => {
        mockSearchHits(storedHit({ ...aiIndexDocument, dreaming_cursors: { memories: cursor } }));

        await service.setDreamingCursor('customer_support', DEFAULT_SPACE, 'memories', {
          from: cursor.from,
        });
        expect(storageClient.index).toHaveBeenCalledTimes(1);

        mockSearchHits(
          storedHit({
            ...aiIndexDocument,
            dreaming_cursors: { memories: { from: cursor.from, date_saved: cursor.date_saved } },
          })
        );
        await expect(
          service.setDreamingCursor('customer_support', DEFAULT_SPACE, 'memories', {
            from: cursor.from,
            after: 'memory-1',
          })
        ).resolves.toEqual({ from: cursor.from });
        expect(storageClient.index).toHaveBeenCalledTimes(1);
      });

      it('orders ids by their UTF-8 bytes, as Elasticsearch orders keywords', async () => {
        // U+FF5E sorts after U+1F600 in UTF-16 and before it in UTF-8.
        mockSearchHits(
          storedHit({
            ...aiIndexDocument,
            dreaming_cursors: { memories: { ...cursor, after: 'm-\u{1F600}' } },
          })
        );

        await expect(
          service.setDreamingCursor('customer_support', DEFAULT_SPACE, 'memories', {
            from: cursor.from,
            after: 'm-\uFF5E',
          })
        ).resolves.toEqual({ from: cursor.from, after: 'm-\u{1F600}' });
        expect(storageClient.index).not.toHaveBeenCalled();
      });

      it('moves a cursor forward, within a time by tie-breaker', async () => {
        mockSearchHits(storedHit({ ...aiIndexDocument, dreaming_cursors: { memories: cursor } }));

        await service.setDreamingCursor('customer_support', DEFAULT_SPACE, 'memories', {
          from: cursor.from,
          after: 'memory-95',
        });

        expect(storageClient.index).toHaveBeenCalledTimes(1);
      });

      it('retries when a concurrent write wins', async () => {
        mockSearchHits(storedHit(aiIndexDocument));
        storageClient.index
          .mockRejectedValueOnce(createConflictError())
          .mockResolvedValueOnce({} as never);

        await service.setDreamingCursor('customer_support', DEFAULT_SPACE, 'memories', {
          from: '2026-07-10T00:00:00.000Z',
        });

        expect(storageClient.index).toHaveBeenCalledTimes(2);
      });

      it('survives a full replacement of the AI index', async () => {
        mockSearchHits(storedHit({ ...aiIndexDocument, dreaming_cursors: { memories: cursor } }));

        await service.put('customer_support', DEFAULT_SPACE, properties);

        const [indexArgs] = storageClient.index.mock.calls[0];
        expect(indexArgs.document?.dreaming_cursors).toEqual({ memories: cursor });
      });

      it('is not part of the AI index the API returns', async () => {
        mockSearchHits(storedHit({ ...aiIndexDocument, dreaming_cursors: { memories: cursor } }));

        await expect(service.get('customer_support', DEFAULT_SPACE)).resolves.not.toHaveProperty(
          'dreaming_cursors'
        );
      });

      it('throws AiIndexNotFoundError when the AI index does not exist', async () => {
        await expect(
          service.getDreamingCursor('missing', DEFAULT_SPACE, 'memories')
        ).rejects.toBeInstanceOf(AiIndexNotFoundError);
        await expect(
          service.setDreamingCursor('missing', DEFAULT_SPACE, 'memories', { from: 'x' })
        ).rejects.toBeInstanceOf(AiIndexNotFoundError);
      });
    });
  });

  describe('get', () => {
    it('returns the AI index with its id', async () => {
      mockSearchHits(storedHit(aiIndexDocument));

      await expect(service.get('customer_support', DEFAULT_SPACE)).resolves.toEqual(
        toHttpItem(aiIndexDocument)
      );
    });

    it('drops the memory_enabled a legacy document was saved with, on read and through writes', async () => {
      mockSearchHits(storedHit({ ...aiIndexDocument, memory_enabled: false }));

      await expect(service.get('customer_support', DEFAULT_SPACE)).resolves.not.toHaveProperty(
        'memory_enabled'
      );

      await service.setDreaming('customer_support', DEFAULT_SPACE, { enabled: false });
      for (const [indexArgs] of storageClient.index.mock.calls) {
        expect(indexArgs.document).not.toHaveProperty('memory_enabled');
      }
    });

    it('defaults managed to false for legacy documents without the field', async () => {
      const { managed: _managed, ...legacyDocument } = aiIndexDocument;
      mockSearchHits(storedHit(legacyDocument));

      await expect(service.get('customer_support', DEFAULT_SPACE)).resolves.toEqual(
        expect.objectContaining({ id: 'customer_support', managed: false })
      );
    });

    it('round-trips feedback_analysis from the stored document to the item', async () => {
      mockSearchHits(
        storedHit({
          ...aiIndexDocument,
          feedback_analysis: {
            enabled: true,
            agent_id: 'my-analysis-agent',
            schedule: { interval: '24h' },
            signal_time_range: { type: 'relative' as const, from: 'now-30d' },
          },
        })
      );

      await expect(service.get('customer_support', DEFAULT_SPACE)).resolves.toEqual(
        expect.objectContaining({
          feedback_analysis: {
            enabled: true,
            agent_id: 'my-analysis-agent',
            schedule: { interval: '24h' },
            signal_time_range: { type: 'relative', from: 'now-30d' },
          },
        })
      );
    });

    it('omits feedback_analysis when the stored document has none', async () => {
      mockSearchHits(storedHit(aiIndexDocument));

      await expect(service.get('customer_support', DEFAULT_SPACE)).resolves.not.toHaveProperty(
        'feedback_analysis'
      );
    });

    it('persists feedback_analysis when creating an AI index', async () => {
      await service.create('customer_support', DEFAULT_SPACE, {
        ...properties,
        feedback_analysis: { enabled: false, agent_id: 'my-analysis-agent' },
      });

      expect(storageClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            feedback_analysis: { enabled: false, agent_id: 'my-analysis-agent' },
          }),
        })
      );
    });

    it('throws AiIndexNotFoundError when the AI index does not exist', async () => {
      await expect(service.get('missing', DEFAULT_SPACE)).rejects.toBeInstanceOf(
        AiIndexNotFoundError
      );
    });

    it('throws AiIndexNotFoundError when the stored document belongs to another space', async () => {
      await expect(service.get('ops_logs', 'team_ops')).rejects.toBeInstanceOf(
        AiIndexNotFoundError
      );
      expect(storageClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          query: {
            bool: {
              filter: [
                createSpaceDslFilter('team_ops'),
                expect.objectContaining({
                  bool: expect.objectContaining({
                    should: [{ terms: { id: ['ops_logs'] } }, { ids: { values: ['ops_logs'] } }],
                  }),
                }),
              ],
            },
          },
        })
      );
    });

    it('rethrows unexpected errors', async () => {
      storageClient.search.mockRejectedValue(new Error('boom'));

      await expect(service.get('customer_support', DEFAULT_SPACE)).rejects.toThrow('boom');
    });

    it('attaches derived queries to stored traces', async () => {
      const documentWithTraces: AiIndexDocument = {
        ...aiIndexDocument,
        space: 'marketing',
        traces: [
          { type: 'index', value: 'logs-*' },
          { type: 'esql', value: 'FROM foo | LIMIT 1' },
          { type: 'elastic_agent', value: 'my-agent' },
        ],
      };
      mockSearchHits(storedHit(documentWithTraces));

      await expect(service.get('customer_support', 'marketing')).resolves.toEqual(
        expect.objectContaining({
          traces: [
            { type: 'index', value: 'logs-*', query: 'FROM logs-*' },
            { type: 'esql', value: 'FROM foo | LIMIT 1', query: 'FROM foo | LIMIT 1' },
            expect.objectContaining({
              type: 'elastic_agent',
              value: 'my-agent',
              query: expect.stringContaining('FROM traces-agent_builder.otel-marketing'),
            }),
          ],
        })
      );
    });

    it('reads dest from the registration for a managed AI index, leaving the rest as stored', async () => {
      const staleDocument: AiIndexDocument = {
        ...aiIndexDocument,
        id: 'elastic',
        managed: true,
        dest: { type: 'index', value: 'ai-index-idx-sml-data' },
        traces: [],
      };
      mockSearchHits(
        storedHit(staleDocument, { id: buildManagedAiIndexDocId(DEFAULT_SPACE, 'elastic') })
      );
      service = new AiIndexService({
        esClient,
        logger: loggingSystemMock.createLogger(),
        managedBootstrap: {
          isManaged: (id) => id === 'elastic',
          getManagedIds: () => ['elastic'],
          getRegistration: () => ({
            description: 'from code',
            dest: { type: 'index', value: '.ai-index-idx-elastic-index' },
            automations: [{ type: 'workflow', value: 'from-code' }],
            sources: [{ type: 'esql', value: 'FROM code' }],
            traces: [{ type: 'index', value: 'from-code' }],
          }),
          ensure: jest.fn(),
        },
      });

      await expect(service.get('elastic', DEFAULT_SPACE)).resolves.toEqual(
        toHttpItem({
          ...staleDocument,
          dest: { type: 'index', value: '.ai-index-idx-elastic-index' },
        })
      );
    });

    it('returns a user-owned AI index squatting a managed id as stored', async () => {
      const squatter: AiIndexDocument = { ...aiIndexDocument, id: 'elastic', managed: false };
      mockSearchHits(storedHit(squatter));
      const getRegistration = jest.fn();
      service = new AiIndexService({
        esClient,
        logger: loggingSystemMock.createLogger(),
        managedBootstrap: {
          isManaged: (id) => id === 'elastic',
          getManagedIds: () => ['elastic'],
          getRegistration,
          ensure: jest.fn(),
        },
      });

      await expect(service.get('elastic', DEFAULT_SPACE)).resolves.toEqual(toHttpItem(squatter));
      expect(getRegistration).not.toHaveBeenCalled();
    });

    it('ensures a missing managed AI index and returns it', async () => {
      const managedDocument: AiIndexDocument = {
        ...aiIndexDocument,
        id: 'elastic',
        managed: true,
      };
      const ensure = jest.fn().mockImplementation(async () => {
        mockSearchHits(
          storedHit(managedDocument, { id: buildManagedAiIndexDocId(DEFAULT_SPACE, 'elastic') })
        );
      });
      mockSearchHitsOnce();
      service = new AiIndexService({
        esClient,
        logger: loggingSystemMock.createLogger(),
        managedBootstrap: {
          isManaged: (id) => id === 'elastic',
          getManagedIds: () => ['elastic'],
          getRegistration: () => undefined,
          ensure,
        },
      });

      await expect(service.get('elastic', DEFAULT_SPACE)).resolves.toEqual(
        toHttpItem(managedDocument)
      );
      expect(ensure).toHaveBeenCalledWith('elastic', DEFAULT_SPACE);
    });

    it('throws AiIndexNotFoundError when managed ensure succeeds but the document is still missing', async () => {
      const ensure = jest.fn().mockResolvedValue(undefined);
      service = new AiIndexService({
        esClient,
        logger: loggingSystemMock.createLogger(),
        managedBootstrap: {
          isManaged: (id) => id === 'elastic',
          getManagedIds: () => ['elastic'],
          getRegistration: () => undefined,
          ensure,
        },
      });

      await expect(service.get('elastic', DEFAULT_SPACE)).rejects.toBeInstanceOf(
        AiIndexNotFoundError
      );
      expect(ensure).toHaveBeenCalledWith('elastic', DEFAULT_SPACE);
    });

    it('rethrows when managed ensure fails', async () => {
      const ensure = jest.fn().mockRejectedValue(new InvalidAiIndexDestError('dest not ready'));
      service = new AiIndexService({
        esClient,
        logger: loggingSystemMock.createLogger(),
        managedBootstrap: {
          isManaged: (id) => id === 'elastic',
          getManagedIds: () => ['elastic'],
          getRegistration: () => undefined,
          ensure,
        },
      });

      await expect(service.get('elastic', DEFAULT_SPACE)).rejects.toBeInstanceOf(
        InvalidAiIndexDestError
      );
    });
  });

  const fullWindowHits = (): SearchHitInput[] =>
    Array.from({ length: MAX_AI_INDICES }, (_unused, index) => {
      const id = `ai_index_${String(index).padStart(3, '0')}`;
      return storedHit({ ...aiIndexDocument, id }, { id });
    });

  const createServiceWithManaged = ({
    ensure,
    managedIds = ['elastic'],
    logger = loggingSystemMock.createLogger(),
  }: {
    ensure: jest.Mock;
    managedIds?: string[];
    logger?: ReturnType<typeof loggingSystemMock.createLogger>;
  }) =>
    new AiIndexService({
      esClient,
      logger,
      managedBootstrap: {
        isManaged: (id) => managedIds.includes(id),
        getManagedIds: () => managedIds,
        getRegistration: () => undefined,
        ensure,
      },
    });

  describe('list', () => {
    it('returns AI indices mapped from search hits, in the order they came back', async () => {
      const billingDocument: AiIndexDocument = {
        ...aiIndexDocument,
        id: 'billing',
      };
      mockSearchHits(storedHit(billingDocument, { id: 'billing' }), storedHit(aiIndexDocument));

      await expect(service.list(DEFAULT_SPACE)).resolves.toEqual([
        toHttpItem(billingDocument),
        toHttpItem(aiIndexDocument),
      ]);
    });

    it('leaves the ordering to Elasticsearch, placing pre-upgrade documents last', async () => {
      mockSearchHits(storedHit(aiIndexDocument));

      await service.list(DEFAULT_SPACE);

      expect(storageClient.search).toHaveBeenCalledWith({
        size: 100,
        track_total_hits: false,
        query: createSpaceDslFilter(DEFAULT_SPACE),
        sort: [{ id: { order: 'asc', missing: '_last' } }, { _doc: { order: 'asc' } }],
      });
    });

    it('reads up to the requested size, treating a window of 100 as incomplete', async () => {
      const managedDocument: AiIndexDocument = { ...aiIndexDocument, id: 'elastic', managed: true };
      const ensure = jest.fn().mockResolvedValue(undefined);
      mockSearchHitsOnce(...fullWindowHits());
      mockSearchHitsOnce(...fullWindowHits(), storedHit(managedDocument));
      service = createServiceWithManaged({ ensure });

      const items = await service.list(DEFAULT_SPACE, { size: 250 });

      expect(items).toHaveLength(MAX_AI_INDICES + 1);
      expect(ensure).toHaveBeenCalledWith('elastic', DEFAULT_SPACE);
      expect(storageClient.search.mock.calls.map(([{ size }]) => size)).toEqual([250, 250]);
    });

    it("derives elastic_agent trace queries from the document's own stored space", async () => {
      const otherSpaceDocument: AiIndexDocument = {
        ...aiIndexDocument,
        space: 'other',
        traces: [{ type: 'elastic_agent', value: 'my-agent' }],
      };
      mockSearchHits(storedHit(otherSpaceDocument));

      const [item] = await service.list('marketing');

      expect(item.traces[0]).toEqual(
        expect.objectContaining({
          query: expect.stringContaining('FROM traces-agent_builder.otel-other'),
        })
      );
    });

    it('ensures missing managed AI indices and re-lists', async () => {
      const managedDocument: AiIndexDocument = {
        ...aiIndexDocument,
        id: 'elastic',
        managed: true,
      };
      const ensure = jest.fn().mockResolvedValue(undefined);
      mockSearchHitsOnce();
      mockSearchHitsOnce(
        storedHit(managedDocument, { id: buildManagedAiIndexDocId(DEFAULT_SPACE, 'elastic') })
      );
      service = new AiIndexService({
        esClient,
        logger: loggingSystemMock.createLogger(),
        managedBootstrap: {
          isManaged: (id) => id === 'elastic',
          getManagedIds: () => ['elastic'],
          getRegistration: () => undefined,
          ensure,
        },
      });

      await expect(service.list(DEFAULT_SPACE)).resolves.toEqual([toHttpItem(managedDocument)]);
      expect(ensure).toHaveBeenCalledWith('elastic', DEFAULT_SPACE);
      expect(storageClient.search).toHaveBeenCalledTimes(2);
    });

    it('resolves managed AI indices against their registration, leaving user-owned ones as stored', async () => {
      const managedDocument: AiIndexDocument = {
        ...aiIndexDocument,
        id: 'elastic',
        managed: true,
        dest: { type: 'index', value: 'ai-index-idx-sml-data' },
      };
      mockSearchHits(
        storedHit(managedDocument, { id: buildManagedAiIndexDocId(DEFAULT_SPACE, 'elastic') }),
        storedHit(aiIndexDocument)
      );
      service = new AiIndexService({
        esClient,
        logger: loggingSystemMock.createLogger(),
        managedBootstrap: {
          isManaged: (id) => id === 'elastic',
          getManagedIds: () => ['elastic'],
          getRegistration: () => ({
            dest: { type: 'index', value: '.ai-index-idx-elastic-index' },
            automations: [],
            sources: [],
            traces: [],
          }),
          ensure: jest.fn(),
        },
      });

      await expect(service.list(DEFAULT_SPACE)).resolves.toEqual([
        toHttpItem({
          ...managedDocument,
          dest: { type: 'index', value: '.ai-index-idx-elastic-index' },
        }),
        toHttpItem(aiIndexDocument),
      ]);
      expect(storageClient.search).toHaveBeenCalledTimes(1);
    });

    it('logs and continues when one managed AI index fails to bootstrap, returning the rest', async () => {
      const okDocument: AiIndexDocument = { ...aiIndexDocument, id: 'ok', managed: true };
      mockSearchHitsOnce();
      mockSearchHitsOnce(storedHit(okDocument, { id: 'ok' }));
      const logger = loggingSystemMock.createLogger();
      const ensure = jest.fn().mockImplementation(async (id: string) => {
        if (id === 'broken') {
          throw new InvalidAiIndexDestError('dest is invalid');
        }
      });
      service = new AiIndexService({
        esClient,
        logger,
        managedBootstrap: {
          isManaged: (id) => id === 'ok' || id === 'broken',
          getManagedIds: () => ['ok', 'broken'],
          getRegistration: () => undefined,
          ensure,
        },
      });

      await expect(service.list(DEFAULT_SPACE)).resolves.toEqual([toHttpItem(okDocument)]);
      expect(ensure).toHaveBeenCalledWith('ok', DEFAULT_SPACE);
      expect(ensure).toHaveBeenCalledWith('broken', DEFAULT_SPACE);
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('broken'));
    });

    it('skips the bootstrap check entirely when no managed AI indices are registered', async () => {
      mockSearchHits(...fullWindowHits());

      await service.list(DEFAULT_SPACE);

      expect(storageClient.search).toHaveBeenCalledTimes(1);
    });

    it('trusts an incomplete window, bootstrapping nothing when the managed AI index is in it', async () => {
      const managedDocument: AiIndexDocument = {
        ...aiIndexDocument,
        id: 'elastic',
        managed: true,
      };
      const ensure = jest.fn();
      mockSearchHits(
        storedHit(managedDocument, { id: buildManagedAiIndexDocId(DEFAULT_SPACE, 'elastic') })
      );
      service = createServiceWithManaged({ ensure });

      await expect(service.list(DEFAULT_SPACE)).resolves.toEqual([toHttpItem(managedDocument)]);
      expect(ensure).not.toHaveBeenCalled();
      expect(storageClient.search).toHaveBeenCalledTimes(1);
    });

    it('does not bootstrap a managed AI index that exists but sorts past a full window', async () => {
      const ensure = jest.fn();
      const windowHits = fullWindowHits();
      mockSearchHitsOnce(...windowHits);
      mockSearchHitsOnce(storedHit({ ...aiIndexDocument, id: 'elastic', managed: true }));
      service = createServiceWithManaged({ ensure });

      const items = await service.list(DEFAULT_SPACE);

      expect(items).toHaveLength(MAX_AI_INDICES);
      expect(ensure).not.toHaveBeenCalled();
      expect(storageClient.index).not.toHaveBeenCalled();
      expect(storageClient.search).toHaveBeenCalledTimes(2);
      expect(storageClient.search).toHaveBeenNthCalledWith(2, {
        size: 1,
        track_total_hits: false,
        _source: ['id'],
        query: {
          bool: {
            filter: [createSpaceDslFilter(DEFAULT_SPACE), { terms: { id: ['elastic'] } }],
          },
        },
      });
    });

    it('bootstraps a managed AI index that is genuinely absent behind a full window', async () => {
      const managedDocument: AiIndexDocument = {
        ...aiIndexDocument,
        id: 'elastic',
        managed: true,
      };
      const ensure = jest.fn().mockResolvedValue(undefined);
      mockSearchHitsOnce(...fullWindowHits());
      mockSearchHitsOnce();
      mockSearchHitsOnce(
        storedHit(managedDocument, { id: buildManagedAiIndexDocId(DEFAULT_SPACE, 'elastic') })
      );
      service = createServiceWithManaged({ ensure });

      await expect(service.list(DEFAULT_SPACE)).resolves.toEqual([toHttpItem(managedDocument)]);
      expect(ensure).toHaveBeenCalledWith('elastic', DEFAULT_SPACE);
      expect(storageClient.search).toHaveBeenCalledTimes(3);
    });

    it('returns the window and bootstraps nothing when the managed existence lookup fails', async () => {
      const ensure = jest.fn();
      const logger = loggingSystemMock.createLogger();
      mockSearchHitsOnce(...fullWindowHits());
      storageClient.search.mockRejectedValueOnce(new Error('search_phase_execution_exception'));
      service = createServiceWithManaged({ ensure, logger });

      const items = await service.list(DEFAULT_SPACE);

      expect(items).toHaveLength(MAX_AI_INDICES);
      expect(ensure).not.toHaveBeenCalled();
      expect(storageClient.index).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('search_phase_execution_exception')
      );
    });

    it('bootstraps only the absent ids when several managed AI indices are registered', async () => {
      const managedIds = [
        'nightshift-wiki',
        'security-investigations',
        'security-triage-decisions',
      ];
      const ensure = jest.fn().mockResolvedValue(undefined);
      mockSearchHitsOnce(...fullWindowHits());
      mockSearchHitsOnce(
        storedHit({ ...aiIndexDocument, id: 'nightshift-wiki', managed: true }),
        storedHit({ ...aiIndexDocument, id: 'security-investigations', managed: true })
      );
      mockSearchHitsOnce(...fullWindowHits());
      service = createServiceWithManaged({ ensure, managedIds });

      await service.list(DEFAULT_SPACE);

      expect(ensure).toHaveBeenCalledTimes(1);
      expect(ensure).toHaveBeenCalledWith('security-triage-decisions', DEFAULT_SPACE);
      expect(storageClient.search).toHaveBeenNthCalledWith(2, {
        size: managedIds.length,
        track_total_hits: false,
        _source: ['id'],
        query: {
          bool: {
            filter: [createSpaceDslFilter(DEFAULT_SPACE), { terms: { id: managedIds } }],
          },
        },
      });
    });

    it('treats a missing traces field as an empty list', async () => {
      const { traces: _traces, ...documentWithoutTraces } = aiIndexDocument;
      mockSearchHits(storedHit(documentWithoutTraces));

      await expect(service.list(DEFAULT_SPACE)).resolves.toEqual([
        toHttpItem({ ...documentWithoutTraces, traces: [] }),
      ]);
    });
  });

  describe('listSearchTargets', () => {
    const { dest } = aiIndexDocument;

    it('uses logical ids and only overrides managed destinations with a current registration', async () => {
      const registeredDest = { type: 'index' as const, value: '.ai-index-idx-elastic-index' };
      const managedIds = ['elastic', 'user-owned', 'legacy'];
      const ensure = jest.fn();
      service = new AiIndexService({
        esClient,
        logger: loggingSystemMock.createLogger(),
        managedBootstrap: {
          isManaged: (id) => managedIds.includes(id),
          getManagedIds: () => managedIds,
          getRegistration: (id) =>
            managedIds.includes(id) ? { ...properties, dest: registeredDest } : undefined,
          ensure,
        },
      });
      mockSearchHits(
        {
          _id: buildManagedAiIndexDocId(DEFAULT_SPACE, 'elastic'),
          _source: { id: 'elastic', managed: true, dest },
        },
        { _id: 'default:retired', _source: { id: 'retired', managed: true, dest } },
        { _id: 'generated', _source: { id: 'user-owned', managed: false, dest } },
        { _id: 'legacy', _source: { dest } }
      );

      await expect(service.listSearchTargets(DEFAULT_SPACE, { size: 2500 })).resolves.toEqual([
        { id: 'elastic', dest: registeredDest },
        { id: 'retired', dest },
        { id: 'user-owned', dest },
        { id: 'legacy', dest },
      ]);
      expect(ensure).not.toHaveBeenCalled();
      expect(storageClient.search).toHaveBeenCalledTimes(1);
      expect(storageClient.search).toHaveBeenCalledWith({
        size: 2500,
        track_total_hits: false,
        _source: ['id', 'managed', 'dest'],
        query: createSpaceDslFilter(DEFAULT_SPACE),
        sort: [{ id: { order: 'asc', missing: '_last' } }, { _doc: { order: 'asc' } }],
      });
    });

    it('checks managed ids beyond a full window and repeats the projection after bootstrap', async () => {
      const managedIds = ['elastic', 'z-existing'];
      const ensure = jest.fn();
      service = createServiceWithManaged({ ensure, managedIds });
      mockSearchHitsOnce({ _id: 'generated', _source: { id: 'orders', dest } });
      mockSearchHitsOnce({ _id: 'marketing:z-existing', _source: { id: 'z-existing' } });
      mockSearchHitsOnce({
        _id: 'marketing:elastic',
        _source: { id: 'elastic', managed: true, dest },
      });

      await expect(service.listSearchTargets('marketing', { size: 1 })).resolves.toEqual([
        { id: 'elastic', dest },
      ]);
      expect(ensure).toHaveBeenCalledTimes(1);
      expect(ensure).toHaveBeenCalledWith('elastic', 'marketing');
      const window = {
        size: 1,
        track_total_hits: false,
        _source: ['id', 'managed', 'dest'],
        query: createSpaceDslFilter('marketing'),
        sort: [{ id: { order: 'asc', missing: '_last' } }, { _doc: { order: 'asc' } }],
      };
      expect(storageClient.search.mock.calls.map(([request]) => request)).toEqual([
        window,
        {
          size: managedIds.length,
          track_total_hits: false,
          _source: ['id'],
          query: { bool: { filter: [window.query, { terms: { id: managedIds } }] } },
        },
        window,
      ]);
    });

    it('keeps duplicate rows in the window even when a missing managed index fails to bootstrap', async () => {
      const ensure = jest.fn().mockRejectedValue(new Error('invalid destination'));
      const logger = loggingSystemMock.createLogger();
      service = createServiceWithManaged({ ensure, logger });
      const target = { id: 'orders', dest };
      mockSearchHits({ _id: 'first', _source: target }, { _id: 'second', _source: target });

      await expect(service.listSearchTargets(DEFAULT_SPACE, { size: 3 })).resolves.toEqual([
        target,
        target,
      ]);
      expect(ensure).toHaveBeenCalledWith('elastic', DEFAULT_SPACE);
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('invalid destination'));
      expect(storageClient.search).toHaveBeenCalledTimes(2);
    });
  });

  describe('listByIds', () => {
    it('matches requested ids by id, or by _id for pre-upgrade entries, in the requested space', async () => {
      const earlyDocument = { ...aiIndexDocument, id: 'a_early', space: 'marketing' };
      const lateDocument = { ...aiIndexDocument, id: 'z_late', space: 'marketing' };
      mockSearchHits(
        storedHit(earlyDocument, { id: 'es-early' }),
        storedHit(lateDocument, { id: 'es-late' })
      );

      await expect(
        service.listByIds(['z_late', 'a_early', 'z_late'], 'marketing')
      ).resolves.toEqual([toHttpItem(earlyDocument), toHttpItem(lateDocument)]);
      expect(storageClient.search).toHaveBeenCalledTimes(1);
      expect(storageClient.search.mock.calls[0][0]).toMatchObject({
        size: 2 + MAX_AI_INDICES,
        query: {
          bool: {
            filter: [
              createSpaceDslFilter('marketing'),
              {
                bool: {
                  should: [
                    { terms: { id: ['z_late', 'a_early'] } },
                    { ids: { values: ['z_late', 'a_early'] } },
                  ],
                  minimum_should_match: 1,
                },
              },
            ],
          },
        },
        sort: [{ id: { order: 'asc', missing: '_last' } }, { _doc: { order: 'asc' } }],
      });
    });

    it('skips lookup and bootstrap for an empty id list', async () => {
      const ensure = jest.fn();
      service = createServiceWithManaged({ ensure, managedIds: ['elastic'] });

      await expect(service.listByIds([], DEFAULT_SPACE)).resolves.toEqual([]);
      expect(storageClient.search).not.toHaveBeenCalled();
      expect(ensure).not.toHaveBeenCalled();
    });

    it('bootstraps only missing requested managed ids and repeats the filtered lookup', async () => {
      const userDocument: AiIndexDocument = { ...aiIndexDocument, id: 'z_user' };
      const securityDocument: AiIndexDocument = {
        ...aiIndexDocument,
        id: 'security',
        managed: true,
      };
      const ensure = jest.fn().mockResolvedValue(undefined);
      mockSearchHitsOnce(storedHit(userDocument, { id: 'es-user' }));
      mockSearchHitsOnce(
        storedHit(securityDocument, { id: buildManagedAiIndexDocId(DEFAULT_SPACE, 'security') }),
        storedHit(userDocument, { id: 'es-user' })
      );
      service = createServiceWithManaged({ ensure, managedIds: ['elastic', 'security'] });

      await expect(service.listByIds(['z_user', 'security'], DEFAULT_SPACE)).resolves.toEqual([
        toHttpItem(securityDocument),
        toHttpItem(userDocument),
      ]);
      expect(ensure).toHaveBeenCalledTimes(1);
      expect(ensure).toHaveBeenCalledWith('security', DEFAULT_SPACE);
      expect(storageClient.search).toHaveBeenCalledTimes(2);
      const [[initial], [retry]] = storageClient.search.mock.calls;
      expect(initial).toMatchObject({
        size: 2 + MAX_AI_INDICES,
        query: createAiIndexIdentityDslFilter(['z_user', 'security'], DEFAULT_SPACE),
      });
      expect(retry).toEqual(initial);
    });

    it('skips managed bootstrap when none of the requested ids are managed', async () => {
      const ensure = jest.fn();
      mockSearchHits();
      service = createServiceWithManaged({ ensure, managedIds: ['elastic'] });

      await expect(service.listByIds(['z_unknown'], DEFAULT_SPACE)).resolves.toEqual([]);
      expect(ensure).not.toHaveBeenCalled();
      expect(storageClient.search).toHaveBeenCalledTimes(1);
    });

    it('resolves more ids than the list window without an extra managed lookup', async () => {
      const windowHits = fullWindowHits();
      const elasticDocument = { ...aiIndexDocument, id: 'elastic', managed: true };
      const lateManagedDocument = { ...aiIndexDocument, id: 'z_managed', managed: true };
      const requestedIds = [...windowHits.map((hit) => hit._id), 'elastic', 'z_managed'];
      const ensure = jest.fn().mockResolvedValue(undefined);
      mockSearchHitsOnce(...windowHits, storedHit(elasticDocument));
      mockSearchHitsOnce(...windowHits, storedHit(elasticDocument), storedHit(lateManagedDocument));
      service = createServiceWithManaged({
        ensure,
        managedIds: ['elastic', 'z_managed', 'unrequested_managed'],
      });

      const items = await service.listByIds(requestedIds, DEFAULT_SPACE);

      expect(items).toHaveLength(MAX_AI_INDICES + 2);
      expect(ensure).toHaveBeenCalledTimes(1);
      expect(ensure).toHaveBeenCalledWith('z_managed', DEFAULT_SPACE);
      expect(storageClient.search).toHaveBeenCalledTimes(2);
      for (const [request] of storageClient.search.mock.calls) {
        expect(request.size).toBe(requestedIds.length + MAX_AI_INDICES);
      }
    });

    it('logs and continues when a requested managed AI index fails to bootstrap', async () => {
      const okDocument: AiIndexDocument = { ...aiIndexDocument, id: 'ok', managed: true };
      mockSearchHitsOnce();
      mockSearchHitsOnce(storedHit(okDocument, { id: 'ok' }));
      const logger = loggingSystemMock.createLogger();
      const ensure = jest.fn().mockImplementation(async (id: string) => {
        if (id === 'broken') {
          throw new InvalidAiIndexDestError('dest is invalid');
        }
      });
      service = createServiceWithManaged({ ensure, managedIds: ['ok', 'broken'], logger });

      await expect(service.listByIds(['ok', 'broken'], DEFAULT_SPACE)).resolves.toEqual([
        toHttpItem(okDocument),
      ]);
      expect(ensure).toHaveBeenCalledWith('ok', DEFAULT_SPACE);
      expect(ensure).toHaveBeenCalledWith('broken', DEFAULT_SPACE);
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('broken'));
    });

    it('returns one entry per requested id when the registry holds duplicates', async () => {
      const alpha: AiIndexDocument = { ...aiIndexDocument, id: 'alpha' };
      const zulu: AiIndexDocument = { ...aiIndexDocument, id: 'zulu' };
      const hits = [
        storedHit(alpha, { id: 'es-alpha-1' }),
        storedHit(alpha, { id: 'es-alpha-2' }),
        storedHit(zulu, { id: 'es-zulu' }),
      ];
      storageClient.search.mockImplementation(
        async ({ size }) =>
          searchResponse(hits.slice(0, size)) as Awaited<ReturnType<AiIndexStorageClient['search']>>
      );

      const items = await service.listByIds(['alpha', 'zulu'], DEFAULT_SPACE);

      expect(items.map(({ id }) => id)).toEqual(['alpha', 'zulu']);
    });
  });

  describe('traces persistence', () => {
    it('stores the traces sent on create', async () => {
      const traces = [{ type: 'index' as const, value: 'logs-*' }];
      await service.create('customer_support', DEFAULT_SPACE, { ...properties, traces });

      expect(storageClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({ traces }),
        })
      );
    });

    it('replaces stored traces on put', async () => {
      mockSearchHits(
        storedHit({ ...aiIndexDocument, traces: [{ type: 'index' as const, value: 'old-*' }] })
      );

      const traces = [{ type: 'elastic_agent' as const, value: 'my-agent' }];
      await expect(
        service.put('customer_support', DEFAULT_SPACE, { ...properties, traces })
      ).resolves.toBe('updated');

      expect(storageClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({ traces }),
        })
      );
    });
  });

  describe('delete', () => {
    it('resolves when the AI index is deleted', async () => {
      mockSearchHits(storedHit(aiIndexDocument, { id: 'auto-gen-1' }));
      storageClient.delete.mockResolvedValue({ acknowledged: true, result: 'deleted' });

      await expect(service.delete('customer_support', DEFAULT_SPACE)).resolves.toBeUndefined();
      expect(storageClient.delete).toHaveBeenCalledWith({ id: 'auto-gen-1' });
    });

    it('throws AiIndexNotFoundError when the AI index does not exist', async () => {
      await expect(service.delete('missing', DEFAULT_SPACE)).rejects.toBeInstanceOf(
        AiIndexNotFoundError
      );
      expect(storageClient.delete).not.toHaveBeenCalled();
    });

    it('throws AiIndexManagedError when the entry is managed', async () => {
      mockSearchHits(storedHit({ ...aiIndexDocument, managed: true }));

      await expect(service.delete('customer_support', DEFAULT_SPACE)).rejects.toBeInstanceOf(
        AiIndexManagedError
      );
      expect(storageClient.delete).not.toHaveBeenCalled();
    });

    it('throws AiIndexNotFoundError when the entry is removed concurrently', async () => {
      mockSearchHits(storedHit(aiIndexDocument));
      storageClient.delete.mockResolvedValue({ acknowledged: true, result: 'not_found' });

      await expect(service.delete('customer_support', DEFAULT_SPACE)).rejects.toBeInstanceOf(
        AiIndexNotFoundError
      );
    });
  });

  describe('assertCanAcceptAutomation', () => {
    it('throws AiIndexNotFoundError when the AI index does not exist', async () => {
      await expect(
        service.assertCanAcceptAutomation('missing', DEFAULT_SPACE)
      ).rejects.toBeInstanceOf(AiIndexNotFoundError);
    });

    it('throws AiIndexManagedError when the entry is managed', async () => {
      mockSearchHits(
        storedHit({ ...aiIndexDocument, managed: true }, { seqNo: 1, primaryTerm: 1 })
      );

      await expect(
        service.assertCanAcceptAutomation('customer_support', DEFAULT_SPACE, {
          type: 'workflow',
          value: 'wf-new',
        })
      ).rejects.toBeInstanceOf(AiIndexManagedError);
    });

    it('rejects when the automation limit is reached', async () => {
      mockSearchHits(
        storedHit(
          {
            ...aiIndexDocument,
            automations: Array.from({ length: MAX_AI_INDEX_AUTOMATIONS }, (_, index) => ({
              type: 'workflow' as const,
              value: `wf-${index}`,
            })),
          },
          { seqNo: 1, primaryTerm: 1 }
        )
      );

      await expect(
        service.assertCanAcceptAutomation('customer_support', DEFAULT_SPACE, {
          type: 'workflow',
          value: 'wf-new',
        })
      ).rejects.toThrow(/maximum number of automations/);
    });

    it('allows already attached workflows when the automation limit is reached', async () => {
      mockSearchHits(
        storedHit(
          {
            ...aiIndexDocument,
            automations: Array.from({ length: MAX_AI_INDEX_AUTOMATIONS }, (_, index) => ({
              type: 'workflow' as const,
              value: index === 0 ? 'nightly-refresh' : `wf-${index}`,
            })),
          },
          { seqNo: 1, primaryTerm: 1 }
        )
      );

      await expect(
        service.assertCanAcceptAutomation('customer_support', DEFAULT_SPACE, {
          type: 'workflow',
          value: 'nightly-refresh',
        })
      ).resolves.toBeUndefined();
    });
  });

  describe('addAutomation', () => {
    it('appends a workflow automation to the AI index', async () => {
      mockSearchHits(storedHit(aiIndexDocument, { id: 'auto-gen-1' }));
      storageClient.index.mockResolvedValue({
        _id: 'auto-gen-1',
        _index: AI_INDICES_INDEX,
        _seq_no: 8,
        _primary_term: 2,
        _shards: { total: 1, successful: 1, failed: 0 },
        _version: 2,
        result: 'updated',
      } as Awaited<ReturnType<AiIndexStorageClient['index']>>);

      await expect(
        service.addAutomation('customer_support', DEFAULT_SPACE, {
          type: 'workflow',
          value: 'wf-new',
        })
      ).resolves.toBe('attached');

      expect(storageClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'auto-gen-1',
          if_seq_no: 7,
          if_primary_term: 2,
          document: expect.objectContaining({
            automations: [
              { type: 'workflow', value: 'nightly-refresh' },
              { type: 'workflow', value: 'wf-new' },
            ],
          }),
        })
      );
    });

    it('returns already_attached when the workflow is already linked', async () => {
      mockSearchHits(storedHit(aiIndexDocument));

      await expect(
        service.addAutomation('customer_support', DEFAULT_SPACE, {
          type: 'workflow',
          value: 'nightly-refresh',
        })
      ).resolves.toBe('already_attached');
      expect(storageClient.index).not.toHaveBeenCalled();
    });

    it('retries on concurrent writes', async () => {
      mockSearchHitsOnce(
        storedHit(aiIndexDocument, { id: 'auto-gen-1', seqNo: 7, primaryTerm: 2 })
      );
      mockSearchHitsOnce(
        storedHit(
          {
            ...aiIndexDocument,
            automations: [
              ...aiIndexDocument.automations,
              { type: 'workflow', value: 'wf-concurrent' },
            ],
          },
          { id: 'auto-gen-1', seqNo: 8, primaryTerm: 2 }
        )
      );
      storageClient.index.mockRejectedValueOnce(createConflictError()).mockResolvedValueOnce({
        _id: 'auto-gen-1',
        _index: AI_INDICES_INDEX,
        _seq_no: 9,
        _primary_term: 2,
        _shards: { total: 1, successful: 1, failed: 0 },
        _version: 3,
        result: 'updated',
      } as Awaited<ReturnType<AiIndexStorageClient['index']>>);

      await expect(
        service.addAutomation('customer_support', DEFAULT_SPACE, {
          type: 'workflow',
          value: 'wf-new',
        })
      ).resolves.toBe('attached');
      expect(storageClient.index).toHaveBeenCalledTimes(2);
    });

    it('throws AiIndexManagedError when the entry is managed', async () => {
      mockSearchHits(
        storedHit({ ...aiIndexDocument, managed: true }, { seqNo: 1, primaryTerm: 1 })
      );

      await expect(
        service.addAutomation('customer_support', DEFAULT_SPACE, {
          type: 'workflow',
          value: 'wf-new',
        })
      ).rejects.toBeInstanceOf(AiIndexManagedError);
    });

    it('rejects when the automation limit is reached', async () => {
      mockSearchHits(
        storedHit(
          {
            ...aiIndexDocument,
            automations: Array.from({ length: MAX_AI_INDEX_AUTOMATIONS }, (_, index) => ({
              type: 'workflow' as const,
              value: `wf-${index}`,
            })),
          },
          { seqNo: 1, primaryTerm: 1 }
        )
      );

      await expect(
        service.addAutomation('customer_support', DEFAULT_SPACE, {
          type: 'workflow',
          value: 'wf-new',
        })
      ).rejects.toThrow(/maximum number of automations/);
    });
  });

  describe('removeAutomation', () => {
    const automation = { type: 'workflow' as const, value: 'nightly-refresh' };

    it('detaches the workflow automation and keeps the others', async () => {
      mockSearchHits(
        storedHit({
          ...aiIndexDocument,
          automations: [automation, { type: 'workflow', value: 'other' }],
        })
      );

      await expect(
        service.removeAutomation('customer_support', DEFAULT_SPACE, automation)
      ).resolves.toBe('removed');

      const [indexArgs] = storageClient.index.mock.calls[0];
      expect(indexArgs.document?.automations).toEqual([{ type: 'workflow', value: 'other' }]);
      expect(indexArgs.if_seq_no).toBe(7);
    });

    it('writes nothing when the workflow is not attached', async () => {
      mockSearchHits(storedHit({ ...aiIndexDocument, automations: [] }));

      await expect(
        service.removeAutomation('customer_support', DEFAULT_SPACE, automation)
      ).resolves.toBe('not_attached');
      expect(storageClient.index).not.toHaveBeenCalled();
    });

    it('throws AiIndexNotFoundError when the AI index does not exist', async () => {
      await expect(
        service.removeAutomation('missing', DEFAULT_SPACE, automation)
      ).rejects.toBeInstanceOf(AiIndexNotFoundError);
    });
  });

  describe('pre-upgrade documents', () => {
    const preUpgradeDocument: StoredAiIndexDocument = {
      description: 'legacy orders',
      dest: { type: 'data_stream', value: 'ai-index-ds-customer_support*' },
      automations: [],
      sources: [],
      date_created: '2026-01-01T00:00:00.000Z',
      date_modified: '2026-01-01T00:00:00.000Z',
    };

    it('finds, lists, and updates a pre-upgrade document in place in the default space', async () => {
      mockSearchHits(storedHit(preUpgradeDocument, { id: 'orders', seqNo: 3, primaryTerm: 1 }));

      await expect(service.get('orders', DEFAULT_SPACE)).resolves.toEqual(
        expect.objectContaining({ id: 'orders', managed: false })
      );
      await expect(service.list(DEFAULT_SPACE)).resolves.toEqual([
        expect.objectContaining({ id: 'orders' }),
      ]);
      await expect(service.listByIds(['orders'], DEFAULT_SPACE)).resolves.toEqual([
        expect.objectContaining({ id: 'orders' }),
      ]);

      await expect(service.put('orders', DEFAULT_SPACE, properties)).resolves.toBe('updated');
      expect(storageClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'orders',
          if_seq_no: 3,
          if_primary_term: 1,
          document: expect.objectContaining({
            id: 'orders',
            space: DEFAULT_SPACE,
          }),
        })
      );
    });

    it('is not visible from another space', async () => {
      await expect(service.get('orders', 'team')).rejects.toBeInstanceOf(AiIndexNotFoundError);
      expect(storageClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          query: {
            bool: {
              filter: [
                createSpaceDslFilter('team'),
                expect.objectContaining({
                  bool: expect.objectContaining({
                    should: [{ terms: { id: ['orders'] } }, { ids: { values: ['orders'] } }],
                  }),
                }),
              ],
            },
          },
        })
      );
    });
  });

  describe('legacy migration', () => {
    it('runs once and gates registry reads', async () => {
      const migrateLegacy = jest.fn().mockResolvedValue(undefined);
      service = new AiIndexService({
        esClient,
        logger: loggingSystemMock.createLogger(),
        migrateLegacy,
      });

      await service.list(DEFAULT_SPACE);
      await service.list(DEFAULT_SPACE);

      expect(migrateLegacy).toHaveBeenCalledTimes(1);
    });

    it('fails reads while migration fails and retries on the next read', async () => {
      const migrateLegacy = jest
        .fn()
        .mockRejectedValueOnce(new Error('boom'))
        .mockResolvedValue(undefined);
      service = new AiIndexService({
        esClient,
        logger: loggingSystemMock.createLogger(),
        migrateLegacy,
      });

      await expect(service.list(DEFAULT_SPACE)).rejects.toThrow('boom');
      expect(storageClient.search).not.toHaveBeenCalled();

      await expect(service.list(DEFAULT_SPACE)).resolves.toEqual([]);
      expect(migrateLegacy).toHaveBeenCalledTimes(2);
    });

    it('gates search target reads', async () => {
      const migrateLegacy = jest.fn().mockRejectedValueOnce(new Error('boom'));
      service = new AiIndexService({
        esClient,
        logger: loggingSystemMock.createLogger(),
        migrateLegacy,
      });

      await expect(service.listSearchTargets(DEFAULT_SPACE, { size: 1 })).rejects.toThrow('boom');
      expect(storageClient.search).not.toHaveBeenCalled();
    });

    it('gates spend target reads', async () => {
      const migrateLegacy = jest.fn().mockRejectedValueOnce(new Error('boom'));
      service = new AiIndexService({
        esClient,
        logger: loggingSystemMock.createLogger(),
        migrateLegacy,
      });

      await expect(service.listSpendTargets(DEFAULT_SPACE)).rejects.toThrow('boom');
      expect(storageClient.search).not.toHaveBeenCalled();
    });

    it('retries after a failure that settled before any read', async () => {
      const migrateLegacy = jest
        .fn()
        .mockRejectedValueOnce(new Error('boom'))
        .mockResolvedValue(undefined);
      service = new AiIndexService({
        esClient,
        logger: loggingSystemMock.createLogger(),
        migrateLegacy,
      });
      await new Promise(setImmediate);

      await expect(service.list(DEFAULT_SPACE)).resolves.toEqual([]);
      expect(migrateLegacy).toHaveBeenCalledTimes(2);
    });
  });

  describe('space isolation', () => {
    it('treats the same logical id as independent across spaces', async () => {
      const defaultDocument: AiIndexDocument = {
        ...aiIndexDocument,
        id: 'orders',
        space: DEFAULT_SPACE,
        description: 'default orders',
      };
      const teamDocument: AiIndexDocument = {
        ...aiIndexDocument,
        id: 'orders',
        space: 'team',
        description: 'team orders',
      };

      mockSearchHitsOnce(storedHit(defaultDocument, { id: 'es-default' }));
      mockSearchHitsOnce(storedHit(teamDocument, { id: 'es-team' }));

      await expect(service.get('orders', DEFAULT_SPACE)).resolves.toEqual(
        toHttpItem(defaultDocument)
      );
      await expect(service.get('orders', 'team')).resolves.toEqual(toHttpItem(teamDocument));

      mockSearchHits();
      await expect(service.create('orders', 'team', properties)).resolves.toBeUndefined();
      expect(storageClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({ id: 'orders', space: 'team' }),
        })
      );
      expect(storageClient.index.mock.calls[0][0]).not.toHaveProperty('id');
    });
  });
});
