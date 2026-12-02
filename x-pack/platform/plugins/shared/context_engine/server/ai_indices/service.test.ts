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
import { AiIndexService } from './service';
import {
  InvalidAiIndexDestError,
  AiIndexConflictError,
  AiIndexManagedError,
  AiIndexNotFoundError,
  AiIndexIdConflictError,
  AiIndexAlreadyExistsError,
} from './errors';
import type { AiIndexRecord, AiIndexRegistryClient } from './registry_client';
import { createAiIndexRegistryClient } from './registry_client';

jest.mock('./registry_client', () => ({
  ...jest.requireActual('./registry_client'),
  createAiIndexRegistryClient: jest.fn(),
}));

const createAiIndexRegistryClientMock = createAiIndexRegistryClient as jest.Mock;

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

const aiIndexDocument: AiIndexRecord = {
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

const toHttpItem = (document: AiIndexRecord) => {
  const { space: _space, ...item } = document;
  return item;
};

const toProperties = (document: AiIndexRecord) => {
  const {
    id: _id,
    space: _space,
    date_created: _dateCreated,
    date_modified: _dateModified,
    ...recordProperties
  } = document;
  return recordProperties;
};

describe('AiIndexService', () => {
  let esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;
  let registryClient: jest.Mocked<AiIndexRegistryClient>;
  let service: AiIndexService;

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

    registryClient = {
      get: jest.fn().mockResolvedValue(undefined),
      put: jest.fn().mockResolvedValue('created'),
      list: jest.fn().mockResolvedValue([]),
      delete: jest.fn().mockResolvedValue(true),
    };
    createAiIndexRegistryClientMock.mockReturnValue(registryClient);

    service = new AiIndexService({
      esClient,
      logger: loggingSystemMock.createLogger(),
      getSpaceIds: async () => ['default'],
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
    it('puts a user-created AI index with create', async () => {
      await expect(
        service.create('customer_support', DEFAULT_SPACE, properties)
      ).resolves.toBeUndefined();

      expect(registryClient.put).toHaveBeenCalledWith(
        'customer_support',
        DEFAULT_SPACE,
        { ...properties, managed: false },
        { create: true }
      );
    });

    it('throws AiIndexAlreadyExistsError when the id already exists', async () => {
      registryClient.put.mockRejectedValue(createConflictError());

      await expect(
        service.create('customer_support', DEFAULT_SPACE, properties)
      ).rejects.toBeInstanceOf(AiIndexAlreadyExistsError);
    });

    it('refuses to create a reserved managed id', async () => {
      service = new AiIndexService({
        esClient,
        logger: loggingSystemMock.createLogger(),
        getSpaceIds: async () => ['default'],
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
      expect(registryClient.put).not.toHaveBeenCalled();
    });

    it('rejects an invalid dest before writing', async () => {
      await expect(
        service.create('customer_support', DEFAULT_SPACE, {
          ...properties,
          dest: { type: 'data_stream', value: 'customer_support' },
        })
      ).rejects.toBeInstanceOf(InvalidAiIndexDestError);
      expect(registryClient.put).not.toHaveBeenCalled();
    });

    it('rejects a dot-prefixed index dest on create', async () => {
      await expect(
        service.create('elastic', DEFAULT_SPACE, {
          ...properties,
          dest: { type: 'index', value: '.ai-index-idx-elastic-index' },
        })
      ).rejects.toBeInstanceOf(InvalidAiIndexDestError);
      expect(esClient.indices.resolveIndex).not.toHaveBeenCalled();
      expect(registryClient.put).not.toHaveBeenCalled();
    });
  });

  describe('put', () => {
    it('creates an AI index when none exists', async () => {
      await expect(service.put('customer_support', DEFAULT_SPACE, properties)).resolves.toBe(
        'created'
      );

      expect(registryClient.put).toHaveBeenCalledWith(
        'customer_support',
        DEFAULT_SPACE,
        { ...properties, managed: false },
        undefined
      );
    });

    it('updates an existing AI index', async () => {
      registryClient.get.mockResolvedValue(aiIndexDocument);
      registryClient.put.mockResolvedValue('updated');

      await expect(service.put('customer_support', DEFAULT_SPACE, properties)).resolves.toBe(
        'updated'
      );

      expect(registryClient.get).toHaveBeenCalledWith('customer_support', DEFAULT_SPACE);
      expect(registryClient.put).toHaveBeenCalledWith(
        'customer_support',
        DEFAULT_SPACE,
        { ...properties, managed: false },
        undefined
      );
    });

    it('persists feedback_analysis when updating an existing AI index', async () => {
      registryClient.get.mockResolvedValue(aiIndexDocument);
      registryClient.put.mockResolvedValue('updated');

      await expect(
        service.put('customer_support', DEFAULT_SPACE, {
          ...properties,
          feedback_analysis: { enabled: true, agent_id: 'my-analysis-agent' },
        })
      ).resolves.toBe('updated');

      const [, , recordProperties] = registryClient.put.mock.calls[0];
      expect(recordProperties.feedback_analysis).toEqual({
        enabled: true,
        agent_id: 'my-analysis-agent',
      });
    });

    it('throws AiIndexConflictError when a concurrent create wins (409)', async () => {
      registryClient.put.mockRejectedValue(createConflictError());

      await expect(
        service.put('customer_support', DEFAULT_SPACE, properties)
      ).rejects.toBeInstanceOf(AiIndexConflictError);
    });

    it('throws AiIndexConflictError when a concurrent update wins (409)', async () => {
      registryClient.get.mockResolvedValue(aiIndexDocument);
      registryClient.put.mockRejectedValue(createConflictError());

      await expect(
        service.put('customer_support', DEFAULT_SPACE, properties)
      ).rejects.toBeInstanceOf(AiIndexConflictError);
    });

    it('throws AiIndexManagedError when the entry is managed', async () => {
      registryClient.get.mockResolvedValue({ ...aiIndexDocument, managed: true });

      await expect(
        service.put('customer_support', DEFAULT_SPACE, properties)
      ).rejects.toBeInstanceOf(AiIndexManagedError);
      expect(registryClient.put).not.toHaveBeenCalled();
    });

    it('refuses to put a reserved managed id that does not exist yet', async () => {
      service = new AiIndexService({
        esClient,
        logger: loggingSystemMock.createLogger(),
        getSpaceIds: async () => ['default'],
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
      expect(registryClient.put).not.toHaveBeenCalled();
    });

    it('allows a data_stream dest with no matches yet (lazy creation)', async () => {
      esClient.indices.resolveIndex.mockResponse({ indices: [], aliases: [], data_streams: [] });

      await expect(service.put('customer_support', DEFAULT_SPACE, properties)).resolves.toBe(
        'created'
      );
      expect(registryClient.put).toHaveBeenCalled();
    });

    it('allows a data_stream dest when resolveIndex returns 404', async () => {
      esClient.indices.resolveIndex.mockRejectedValue(createNotFoundError());

      await expect(service.put('customer_support', DEFAULT_SPACE, properties)).resolves.toBe(
        'created'
      );
      expect(registryClient.put).toHaveBeenCalled();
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
      expect(registryClient.put).not.toHaveBeenCalled();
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
      expect(registryClient.put).not.toHaveBeenCalled();
    });

    it('rejects a data_stream dest value not prefixed with ai-index-ds- without resolving it', async () => {
      await expect(
        service.put('customer_support', DEFAULT_SPACE, {
          ...properties,
          dest: { type: 'data_stream', value: 'customer_support' },
        })
      ).rejects.toBeInstanceOf(InvalidAiIndexDestError);
      expect(esClient.indices.resolveIndex).not.toHaveBeenCalled();
      expect(registryClient.put).not.toHaveBeenCalled();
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
      expect(registryClient.put).not.toHaveBeenCalled();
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
      expect(registryClient.put).toHaveBeenCalled();
    });

    it('allows an index dest that matches no index yet (lazy creation)', async () => {
      esClient.indices.resolveIndex.mockResponse({
        indices: [],
        aliases: [],
        data_streams: [],
      });

      await expect(service.put('logs', DEFAULT_SPACE, indexProperties)).resolves.toBe('created');
      expect(registryClient.put).toHaveBeenCalled();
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
      expect(registryClient.put).not.toHaveBeenCalled();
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
      expect(registryClient.put).not.toHaveBeenCalled();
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
      expect(registryClient.put).not.toHaveBeenCalled();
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
      expect(registryClient.put).toHaveBeenCalled();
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
      expect(registryClient.put).toHaveBeenCalled();
    });

    it('rejects a wildcard index dest without resolving it', async () => {
      await expect(
        service.put('logs', DEFAULT_SPACE, {
          ...indexProperties,
          dest: { type: 'index', value: 'ai-index-idx-logs-*' },
        })
      ).rejects.toThrow(/must name a single index or data stream, not a pattern/);
      expect(esClient.indices.resolveIndex).not.toHaveBeenCalled();
      expect(registryClient.put).not.toHaveBeenCalled();
    });

    it('rejects a comma-separated index dest without resolving it', async () => {
      await expect(
        service.put('logs', DEFAULT_SPACE, {
          ...indexProperties,
          dest: { type: 'index', value: 'ai-index-idx-logs,ai-index-idx-kibana' },
        })
      ).rejects.toBeInstanceOf(InvalidAiIndexDestError);
      expect(esClient.indices.resolveIndex).not.toHaveBeenCalled();
      expect(registryClient.put).not.toHaveBeenCalled();
    });

    it('rejects an index dest whose id has invalid characters', async () => {
      await expect(
        service.put('logs', DEFAULT_SPACE, {
          ...indexProperties,
          dest: { type: 'index', value: 'ai-index-idx-logs?' },
        })
      ).rejects.toThrow(/the part after 'ai-index-idx-' must be a valid AI index id/);
      expect(esClient.indices.resolveIndex).not.toHaveBeenCalled();
      expect(registryClient.put).not.toHaveBeenCalled();
    });

    it('rejects an index dest value not prefixed with ai-index-idx- without resolving it', async () => {
      await expect(
        service.put('logs', DEFAULT_SPACE, {
          ...indexProperties,
          dest: { type: 'index', value: '.kibana' },
        })
      ).rejects.toBeInstanceOf(InvalidAiIndexDestError);
      expect(esClient.indices.resolveIndex).not.toHaveBeenCalled();
      expect(registryClient.put).not.toHaveBeenCalled();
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
      expect(registryClient.put).not.toHaveBeenCalled();
    });

    it('rejects a dot-prefixed index dest on put', async () => {
      await expect(
        service.put('elastic', DEFAULT_SPACE, {
          ...indexProperties,
          dest: { type: 'index', value: '.ai-index-idx-elastic-index' },
        })
      ).rejects.toBeInstanceOf(InvalidAiIndexDestError);
      expect(esClient.indices.resolveIndex).not.toHaveBeenCalled();
      expect(registryClient.put).not.toHaveBeenCalled();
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

    it('puts a managed AI index with create', async () => {
      mockValidIndexDest();

      await expect(service.putManaged('elastic', DEFAULT_SPACE, managedProperties)).resolves.toBe(
        'created'
      );

      expect(registryClient.put).toHaveBeenCalledWith(
        'elastic',
        DEFAULT_SPACE,
        { ...managedProperties, managed: true },
        { create: true }
      );
    });

    it('persists an explicit memory opt-in for a managed AI index', async () => {
      mockValidIndexDest();

      await service.putManaged('elastic', DEFAULT_SPACE, {
        ...managedProperties,
      });

      expect(registryClient.put).toHaveBeenCalledWith(
        'elastic',
        DEFAULT_SPACE,
        expect.objectContaining({ managed: true }),
        { create: true }
      );
    });

    it('overwrites an existing managed entry (idempotent upsert)', async () => {
      mockValidIndexDest();
      registryClient.get.mockResolvedValue({ ...aiIndexDocument, id: 'elastic', managed: true });
      registryClient.put.mockResolvedValue('updated');

      await expect(service.putManaged('elastic', DEFAULT_SPACE, managedProperties)).resolves.toBe(
        'updated'
      );

      expect(registryClient.put).toHaveBeenCalledWith(
        'elastic',
        DEFAULT_SPACE,
        { ...managedProperties, managed: true },
        { create: false }
      );
    });

    it('throws AiIndexIdConflictError when the id is taken by an unmanaged entry', async () => {
      mockValidIndexDest();
      registryClient.get.mockResolvedValue({ ...aiIndexDocument, id: 'elastic', managed: false });

      await expect(
        service.putManaged('elastic', DEFAULT_SPACE, managedProperties)
      ).rejects.toBeInstanceOf(AiIndexIdConflictError);
      expect(registryClient.put).not.toHaveBeenCalled();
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
      expect(registryClient.put).toHaveBeenCalled();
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
      expect(registryClient.put).toHaveBeenCalled();
    });
  });

  describe('listSpendTargets', () => {
    it('returns the workflow automations of every AI index in the space', async () => {
      registryClient.list.mockResolvedValue([
        aiIndexDocument,
        { ...aiIndexDocument, id: 'other', automations: [] },
      ]);

      await expect(service.listSpendTargets(DEFAULT_SPACE)).resolves.toEqual([
        { id: 'customer_support', automationWorkflowIds: ['nightly-refresh'] },
        { id: 'other', automationWorkflowIds: [] },
      ]);
    });
  });

  describe('listAllSpaces', () => {
    it('lists every space and returns the records together', async () => {
      const teamDocument: AiIndexRecord = { ...aiIndexDocument, id: 'orders', space: 'team' };
      registryClient.list.mockImplementation(async (spaceId) =>
        spaceId === 'team' ? [teamDocument] : [aiIndexDocument]
      );
      service = new AiIndexService({
        esClient,
        logger: loggingSystemMock.createLogger(),
        getSpaceIds: async () => ['default', 'team'],
      });

      await expect(service.listAllSpaces()).resolves.toEqual([aiIndexDocument, teamDocument]);
      expect(registryClient.list).toHaveBeenCalledTimes(2);
      expect(registryClient.list).toHaveBeenCalledWith('default');
      expect(registryClient.list).toHaveBeenCalledWith('team');
    });
  });

  describe('setFeedbackAnalysis', () => {
    const feedbackAnalysis = {
      enabled: true,
      agent_id: 'my-analysis-agent',
      schedule: { interval: '24h' },
      signal_time_range: { type: 'relative' as const, from: 'now-30d' },
    };

    const mockStored = (document: AiIndexRecord) => {
      registryClient.get.mockResolvedValue(document);
    };

    it('writes the block and leaves the rest of the entry untouched', async () => {
      mockStored(aiIndexDocument);

      await expect(
        service.setFeedbackAnalysis('customer_support', DEFAULT_SPACE, feedbackAnalysis)
      ).resolves.toEqual(feedbackAnalysis);

      expect(registryClient.put).toHaveBeenCalledWith(
        'customer_support',
        DEFAULT_SPACE,
        { ...toProperties(aiIndexDocument), feedback_analysis: feedbackAnalysis },
        undefined
      );
    });

    it('is permitted on managed AI indices, and preserves the managed flag', async () => {
      mockStored({ ...aiIndexDocument, managed: true });

      await expect(
        service.setFeedbackAnalysis('customer_support', DEFAULT_SPACE, feedbackAnalysis)
      ).resolves.toEqual(feedbackAnalysis);

      const [, , recordProperties] = registryClient.put.mock.calls[0];
      expect(recordProperties.managed).toBe(true);
    });

    it('replaces the previous block rather than merging into it', async () => {
      mockStored({
        ...aiIndexDocument,
        feedback_analysis: { enabled: true, agent_id: 'previous-agent' },
      });

      await service.setFeedbackAnalysis('customer_support', DEFAULT_SPACE, { enabled: false });

      const [, , recordProperties] = registryClient.put.mock.calls[0];
      expect(recordProperties.feedback_analysis).toEqual({ enabled: false });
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
      expect(registryClient.put).not.toHaveBeenCalled();
    });

    it('throws AiIndexConflictError when a concurrent write wins (409)', async () => {
      mockStored(aiIndexDocument);
      registryClient.put.mockRejectedValue(createConflictError());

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
      registryClient.get.mockResolvedValue({ ...aiIndexDocument, dreaming });

      await service.put('customer_support', DEFAULT_SPACE, properties);

      expect(registryClient.put.mock.calls[0][2].dreaming).toEqual(dreaming);
    });

    it('keeps the stored config when a managed AI index is registered again', async () => {
      registryClient.get.mockResolvedValue({ ...aiIndexDocument, managed: true, dreaming });

      await service.putManaged('customer_support', DEFAULT_SPACE, properties);

      expect(registryClient.put.mock.calls[0][2].dreaming).toEqual(dreaming);
    });

    it('returns the stored config on read', async () => {
      registryClient.get.mockResolvedValue({ ...aiIndexDocument, dreaming });

      await expect(service.get('customer_support', DEFAULT_SPACE)).resolves.toEqual(
        expect.objectContaining({ dreaming })
      );
    });

    describe('setDreaming', () => {
      it('writes the config and leaves the rest of the entry untouched', async () => {
        registryClient.get.mockResolvedValue(aiIndexDocument);

        await expect(
          service.setDreaming('customer_support', DEFAULT_SPACE, dreaming)
        ).resolves.toEqual(dreaming);

        expect(registryClient.put).toHaveBeenCalledWith(
          'customer_support',
          DEFAULT_SPACE,
          { ...toProperties(aiIndexDocument), dreaming },
          undefined
        );
      });

      it('replaces the previous config rather than merging into it', async () => {
        registryClient.get.mockResolvedValue({ ...aiIndexDocument, dreaming });

        await service.setDreaming('customer_support', DEFAULT_SPACE, { enabled: false });

        const [, , recordProperties] = registryClient.put.mock.calls[0];
        expect(recordProperties.dreaming).toEqual({ enabled: false });
      });

      it('is permitted on managed AI indices, and keeps them managed', async () => {
        registryClient.get.mockResolvedValue({ ...aiIndexDocument, managed: true });

        await service.setDreaming('customer_support', DEFAULT_SPACE, dreaming);

        const [, , recordProperties] = registryClient.put.mock.calls[0];
        expect(recordProperties.managed).toBe(true);
      });

      it('throws AiIndexNotFoundError when the AI index does not exist', async () => {
        await expect(
          service.setDreaming('missing', DEFAULT_SPACE, dreaming)
        ).rejects.toBeInstanceOf(AiIndexNotFoundError);
      });

      it('throws AiIndexConflictError when a concurrent write wins (409)', async () => {
        registryClient.get.mockResolvedValue(aiIndexDocument);
        registryClient.put.mockRejectedValue(createConflictError());

        await expect(
          service.setDreaming('customer_support', DEFAULT_SPACE, dreaming)
        ).rejects.toBeInstanceOf(AiIndexConflictError);
      });
    });
  });

  describe('get', () => {
    it('returns the AI index with its id', async () => {
      registryClient.get.mockResolvedValue(aiIndexDocument);

      await expect(service.get('customer_support', DEFAULT_SPACE)).resolves.toEqual(
        toHttpItem(aiIndexDocument)
      );
    });

    it('ignores the deprecated memory_enabled from callers and managed registrations', async () => {
      await service.create('customer_support', DEFAULT_SPACE, {
        ...properties,
        memory_enabled: true,
      });
      await service.put('customer_support', DEFAULT_SPACE, { ...properties, memory_enabled: true });
      await service.putManaged('elastic', DEFAULT_SPACE, { ...properties, memory_enabled: false });

      expect(registryClient.put).toHaveBeenCalledTimes(3);
      for (const [, , recordProperties] of registryClient.put.mock.calls) {
        expect(recordProperties).not.toHaveProperty('memory_enabled');
      }
    });

    it('keeps the memory_enabled a document was saved with, on read and through writes', async () => {
      registryClient.get.mockResolvedValue({ ...aiIndexDocument, memory_enabled: false });

      await expect(service.get('customer_support', DEFAULT_SPACE)).resolves.toEqual(
        expect.objectContaining({ memory_enabled: false })
      );

      await service.setDreaming('customer_support', DEFAULT_SPACE, { enabled: false });
      await service.put('customer_support', DEFAULT_SPACE, { ...properties, memory_enabled: true });
      expect(registryClient.put).toHaveBeenCalledTimes(2);
      for (const [, , recordProperties] of registryClient.put.mock.calls) {
        expect(recordProperties.memory_enabled).toBe(false);
      }
    });

    it('round-trips feedback_analysis from the stored document to the item', async () => {
      registryClient.get.mockResolvedValue({
        ...aiIndexDocument,
        feedback_analysis: {
          enabled: true,
          agent_id: 'my-analysis-agent',
          schedule: { interval: '24h' },
          signal_time_range: { type: 'relative' as const, from: 'now-30d' },
        },
      });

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
      registryClient.get.mockResolvedValue(aiIndexDocument);

      await expect(service.get('customer_support', DEFAULT_SPACE)).resolves.not.toHaveProperty(
        'feedback_analysis'
      );
    });

    it('persists feedback_analysis when creating an AI index', async () => {
      await service.create('customer_support', DEFAULT_SPACE, {
        ...properties,
        feedback_analysis: { enabled: false, agent_id: 'my-analysis-agent' },
      });

      expect(registryClient.put).toHaveBeenCalledWith(
        'customer_support',
        DEFAULT_SPACE,
        expect.objectContaining({
          feedback_analysis: { enabled: false, agent_id: 'my-analysis-agent' },
        }),
        { create: true }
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
      expect(registryClient.get).toHaveBeenCalledWith('ops_logs', 'team_ops');
    });

    it('rethrows unexpected errors', async () => {
      registryClient.get.mockRejectedValue(new Error('boom'));

      await expect(service.get('customer_support', DEFAULT_SPACE)).rejects.toThrow('boom');
    });

    it('attaches derived queries to stored traces', async () => {
      const documentWithTraces: AiIndexRecord = {
        ...aiIndexDocument,
        space: 'marketing',
        traces: [
          { type: 'index', value: 'logs-*' },
          { type: 'esql', value: 'FROM foo | LIMIT 1' },
          { type: 'elastic_agent', value: 'my-agent' },
        ],
      };
      registryClient.get.mockResolvedValue(documentWithTraces);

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
      const staleDocument: AiIndexRecord = {
        ...aiIndexDocument,
        id: 'elastic',
        managed: true,
        dest: { type: 'index', value: 'ai-index-idx-sml-data' },
        traces: [],
      };
      registryClient.get.mockResolvedValue(staleDocument);
      service = new AiIndexService({
        esClient,
        logger: loggingSystemMock.createLogger(),
        getSpaceIds: async () => ['default'],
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

    it('reads memory_enabled from the registration for a managed AI index', async () => {
      registryClient.get.mockResolvedValue({ ...aiIndexDocument, id: 'elastic', managed: true });
      service = new AiIndexService({
        esClient,
        logger: loggingSystemMock.createLogger(),
        getSpaceIds: async () => ['default'],
        managedBootstrap: {
          isManaged: (id) => id === 'elastic',
          getManagedIds: () => ['elastic'],
          getRegistration: () => ({ ...properties, memory_enabled: false }),
          ensure: jest.fn(),
        },
      });

      await expect(service.get('elastic', DEFAULT_SPACE)).resolves.toEqual(
        expect.objectContaining({ managed: true, memory_enabled: false })
      );
    });

    it('returns a user-owned AI index squatting a managed id as stored', async () => {
      const squatter: AiIndexRecord = { ...aiIndexDocument, id: 'elastic', managed: false };
      registryClient.get.mockResolvedValue(squatter);
      const getRegistration = jest.fn();
      service = new AiIndexService({
        esClient,
        logger: loggingSystemMock.createLogger(),
        getSpaceIds: async () => ['default'],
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
      const managedDocument: AiIndexRecord = { ...aiIndexDocument, id: 'elastic', managed: true };
      const ensure = jest.fn().mockImplementation(async () => {
        registryClient.get.mockResolvedValue(managedDocument);
      });
      service = new AiIndexService({
        esClient,
        logger: loggingSystemMock.createLogger(),
        getSpaceIds: async () => ['default'],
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
        getSpaceIds: async () => ['default'],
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
        getSpaceIds: async () => ['default'],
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

  describe('list', () => {
    it('returns AI indices mapped from registry records, in the order they came back', async () => {
      const billingDocument: AiIndexRecord = { ...aiIndexDocument, id: 'billing' };
      registryClient.list.mockResolvedValue([billingDocument, aiIndexDocument]);

      await expect(service.list(DEFAULT_SPACE)).resolves.toEqual([
        toHttpItem(billingDocument),
        toHttpItem(aiIndexDocument),
      ]);
      expect(registryClient.list).toHaveBeenCalledWith(DEFAULT_SPACE);
    });

    it('returns at most MAX_AI_INDICES AI indices', async () => {
      registryClient.list.mockResolvedValue(
        Array.from({ length: MAX_AI_INDICES + 1 }, (_, index) => ({
          ...aiIndexDocument,
          id: `index-${index}`,
        }))
      );

      await expect(service.list(DEFAULT_SPACE)).resolves.toHaveLength(MAX_AI_INDICES);
    });

    it("derives elastic_agent trace queries from the document's own stored space", async () => {
      const otherSpaceDocument: AiIndexRecord = {
        ...aiIndexDocument,
        space: 'other',
        traces: [{ type: 'elastic_agent', value: 'my-agent' }],
      };
      registryClient.list.mockResolvedValue([otherSpaceDocument]);

      const [item] = await service.list('marketing');

      expect(item.traces[0]).toEqual(
        expect.objectContaining({
          query: expect.stringContaining('FROM traces-agent_builder.otel-other'),
        })
      );
    });

    it('ensures missing managed AI indices and re-lists', async () => {
      const managedDocument: AiIndexRecord = { ...aiIndexDocument, id: 'elastic', managed: true };
      const ensure = jest.fn().mockResolvedValue(undefined);
      registryClient.list.mockResolvedValueOnce([]).mockResolvedValueOnce([managedDocument]);
      service = new AiIndexService({
        esClient,
        logger: loggingSystemMock.createLogger(),
        getSpaceIds: async () => ['default'],
        managedBootstrap: {
          isManaged: (id) => id === 'elastic',
          getManagedIds: () => ['elastic'],
          getRegistration: () => undefined,
          ensure,
        },
      });

      await expect(service.list(DEFAULT_SPACE)).resolves.toEqual([toHttpItem(managedDocument)]);
      expect(ensure).toHaveBeenCalledWith('elastic', DEFAULT_SPACE);
      expect(registryClient.list).toHaveBeenCalledTimes(2);
    });

    it('resolves managed AI indices against their registration, leaving user-owned ones as stored', async () => {
      const managedDocument: AiIndexRecord = {
        ...aiIndexDocument,
        id: 'elastic',
        managed: true,
        dest: { type: 'index', value: 'ai-index-idx-sml-data' },
      };
      registryClient.list.mockResolvedValue([managedDocument, aiIndexDocument]);
      service = new AiIndexService({
        esClient,
        logger: loggingSystemMock.createLogger(),
        getSpaceIds: async () => ['default'],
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
      expect(registryClient.list).toHaveBeenCalledTimes(1);
    });

    it('logs and continues when one managed AI index fails to bootstrap, returning the rest', async () => {
      const okDocument: AiIndexRecord = { ...aiIndexDocument, id: 'ok', managed: true };
      registryClient.list.mockResolvedValueOnce([]).mockResolvedValueOnce([okDocument]);
      const logger = loggingSystemMock.createLogger();
      const ensure = jest.fn().mockImplementation(async (id: string) => {
        if (id === 'broken') {
          throw new InvalidAiIndexDestError('dest is invalid');
        }
      });
      service = new AiIndexService({
        esClient,
        logger,
        getSpaceIds: async () => ['default'],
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
  });

  describe('traces persistence', () => {
    it('stores the traces sent on create', async () => {
      const traces = [{ type: 'index' as const, value: 'logs-*' }];
      await service.create('customer_support', DEFAULT_SPACE, { ...properties, traces });

      expect(registryClient.put).toHaveBeenCalledWith(
        'customer_support',
        DEFAULT_SPACE,
        expect.objectContaining({ traces }),
        { create: true }
      );
    });

    it('replaces stored traces on put', async () => {
      registryClient.get.mockResolvedValue({
        ...aiIndexDocument,
        traces: [{ type: 'index' as const, value: 'old-*' }],
      });
      registryClient.put.mockResolvedValue('updated');

      const traces = [{ type: 'elastic_agent' as const, value: 'my-agent' }];
      await expect(
        service.put('customer_support', DEFAULT_SPACE, { ...properties, traces })
      ).resolves.toBe('updated');

      expect(registryClient.put).toHaveBeenCalledWith(
        'customer_support',
        DEFAULT_SPACE,
        expect.objectContaining({ traces }),
        undefined
      );
    });
  });

  describe('delete', () => {
    it('resolves when the AI index is deleted', async () => {
      registryClient.get.mockResolvedValue(aiIndexDocument);

      await expect(service.delete('customer_support', DEFAULT_SPACE)).resolves.toBeUndefined();
      expect(registryClient.delete).toHaveBeenCalledWith('customer_support', DEFAULT_SPACE);
    });

    it('throws AiIndexNotFoundError when the AI index does not exist', async () => {
      await expect(service.delete('missing', DEFAULT_SPACE)).rejects.toBeInstanceOf(
        AiIndexNotFoundError
      );
      expect(registryClient.delete).not.toHaveBeenCalled();
    });

    it('throws AiIndexManagedError when the entry is managed', async () => {
      registryClient.get.mockResolvedValue({ ...aiIndexDocument, managed: true });

      await expect(service.delete('customer_support', DEFAULT_SPACE)).rejects.toBeInstanceOf(
        AiIndexManagedError
      );
      expect(registryClient.delete).not.toHaveBeenCalled();
    });

    it('throws AiIndexNotFoundError when the entry is removed concurrently', async () => {
      registryClient.get.mockResolvedValue(aiIndexDocument);
      registryClient.delete.mockResolvedValue(false);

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
      registryClient.get.mockResolvedValue({ ...aiIndexDocument, managed: true });

      await expect(
        service.assertCanAcceptAutomation('customer_support', DEFAULT_SPACE, {
          type: 'workflow',
          value: 'wf-new',
        })
      ).rejects.toBeInstanceOf(AiIndexManagedError);
    });

    it('rejects when the automation limit is reached', async () => {
      registryClient.get.mockResolvedValue({
        ...aiIndexDocument,
        automations: Array.from({ length: MAX_AI_INDEX_AUTOMATIONS }, (_, index) => ({
          type: 'workflow' as const,
          value: `wf-${index}`,
        })),
      });

      await expect(
        service.assertCanAcceptAutomation('customer_support', DEFAULT_SPACE, {
          type: 'workflow',
          value: 'wf-new',
        })
      ).rejects.toThrow(/maximum number of automations/);
    });

    it('allows already attached workflows when the automation limit is reached', async () => {
      registryClient.get.mockResolvedValue({
        ...aiIndexDocument,
        automations: Array.from({ length: MAX_AI_INDEX_AUTOMATIONS }, (_, index) => ({
          type: 'workflow' as const,
          value: index === 0 ? 'nightly-refresh' : `wf-${index}`,
        })),
      });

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
      registryClient.get.mockResolvedValue(aiIndexDocument);
      registryClient.put.mockResolvedValue('updated');

      await expect(
        service.addAutomation('customer_support', DEFAULT_SPACE, {
          type: 'workflow',
          value: 'wf-new',
        })
      ).resolves.toBe('attached');

      expect(registryClient.put).toHaveBeenCalledWith(
        'customer_support',
        DEFAULT_SPACE,
        {
          ...toProperties(aiIndexDocument),
          automations: [
            { type: 'workflow', value: 'nightly-refresh' },
            { type: 'workflow', value: 'wf-new' },
          ],
        },
        undefined
      );
    });

    it('returns already_attached when the workflow is already linked', async () => {
      registryClient.get.mockResolvedValue(aiIndexDocument);

      await expect(
        service.addAutomation('customer_support', DEFAULT_SPACE, {
          type: 'workflow',
          value: 'nightly-refresh',
        })
      ).resolves.toBe('already_attached');
      expect(registryClient.put).not.toHaveBeenCalled();
    });

    it('retries on concurrent writes', async () => {
      registryClient.get.mockResolvedValueOnce(aiIndexDocument).mockResolvedValueOnce({
        ...aiIndexDocument,
        automations: [...aiIndexDocument.automations, { type: 'workflow', value: 'wf-concurrent' }],
      });
      registryClient.put
        .mockRejectedValueOnce(createConflictError())
        .mockResolvedValueOnce('updated');

      await expect(
        service.addAutomation('customer_support', DEFAULT_SPACE, {
          type: 'workflow',
          value: 'wf-new',
        })
      ).resolves.toBe('attached');
      expect(registryClient.put).toHaveBeenCalledTimes(2);
      expect(registryClient.put.mock.calls[1][2].automations).toEqual([
        { type: 'workflow', value: 'nightly-refresh' },
        { type: 'workflow', value: 'wf-concurrent' },
        { type: 'workflow', value: 'wf-new' },
      ]);
    });

    it('throws AiIndexManagedError when the entry is managed', async () => {
      registryClient.get.mockResolvedValue({ ...aiIndexDocument, managed: true });

      await expect(
        service.addAutomation('customer_support', DEFAULT_SPACE, {
          type: 'workflow',
          value: 'wf-new',
        })
      ).rejects.toBeInstanceOf(AiIndexManagedError);
    });

    it('rejects when the automation limit is reached', async () => {
      registryClient.get.mockResolvedValue({
        ...aiIndexDocument,
        automations: Array.from({ length: MAX_AI_INDEX_AUTOMATIONS }, (_, index) => ({
          type: 'workflow' as const,
          value: `wf-${index}`,
        })),
      });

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
      registryClient.get.mockResolvedValue({
        ...aiIndexDocument,
        automations: [automation, { type: 'workflow', value: 'other' }],
      });

      await expect(
        service.removeAutomation('customer_support', DEFAULT_SPACE, automation)
      ).resolves.toBe('removed');

      const [, , recordProperties] = registryClient.put.mock.calls[0];
      expect(recordProperties.automations).toEqual([{ type: 'workflow', value: 'other' }]);
    });

    it('writes nothing when the workflow is not attached', async () => {
      registryClient.get.mockResolvedValue({ ...aiIndexDocument, automations: [] });

      await expect(
        service.removeAutomation('customer_support', DEFAULT_SPACE, automation)
      ).resolves.toBe('not_attached');
      expect(registryClient.put).not.toHaveBeenCalled();
    });

    it('throws AiIndexNotFoundError when the AI index does not exist', async () => {
      await expect(
        service.removeAutomation('missing', DEFAULT_SPACE, automation)
      ).rejects.toBeInstanceOf(AiIndexNotFoundError);
    });
  });

  describe('space isolation', () => {
    it('treats the same logical id as independent across spaces', async () => {
      const defaultDocument: AiIndexRecord = {
        ...aiIndexDocument,
        id: 'orders',
        space: DEFAULT_SPACE,
        description: 'default orders',
      };
      const teamDocument: AiIndexRecord = {
        ...aiIndexDocument,
        id: 'orders',
        space: 'team',
        description: 'team orders',
      };

      registryClient.get.mockImplementation(async (_id, spaceId) =>
        spaceId === 'team' ? teamDocument : defaultDocument
      );

      await expect(service.get('orders', DEFAULT_SPACE)).resolves.toEqual(
        toHttpItem(defaultDocument)
      );
      await expect(service.get('orders', 'team')).resolves.toEqual(toHttpItem(teamDocument));

      await expect(service.create('orders', 'team', properties)).resolves.toBeUndefined();
      expect(registryClient.put).toHaveBeenCalledWith(
        'orders',
        'team',
        { ...properties, managed: false },
        { create: true }
      );
    });
  });
});
