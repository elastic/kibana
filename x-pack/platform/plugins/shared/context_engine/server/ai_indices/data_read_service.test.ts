/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { AuditLogger } from '@kbn/core-security-server';
import { MAX_AI_INDICES, MAX_SEARCHABLE_AI_INDICES } from '../../common/constants';
import type { AiIndexItem } from '../../common/http_api/ai_indices';
import { buildAiIndexSpaceFilter } from '../../common/space_filter';
import { AiIndexDataReadService } from './data_read_service';
import { describeAiIndex } from './describe';
import { AiIndexNotFoundError, AiIndexNotReadableError } from './errors';
import { exportAiIndex, type AiIndexExport } from './export';
import { filterReadableAiIndices, probeAiIndices } from './filter_readable_ai_indices';
import { searchAiIndices } from './search';
import type { AiIndexSearchTarget } from './service';

jest.mock('./describe');
jest.mock('./export');
jest.mock('./filter_readable_ai_indices');
jest.mock('./search');

const describeAiIndexMock = jest.mocked(describeAiIndex);
const exportAiIndexMock = jest.mocked(exportAiIndex);
const filterReadableAiIndicesMock = jest.mocked(filterReadableAiIndices);
const probeAiIndicesMock = jest.mocked(probeAiIndices);
const searchAiIndicesMock = jest.mocked(searchAiIndices);

const aiIndex: AiIndexItem = {
  id: 'support',
  dest: { type: 'index', value: 'ai-index-idx-support' },
  managed: false,
  automations: [],
  sources: [],
  traces: [],
  date_created: '2026-01-01T00:00:00.000Z',
  date_modified: '2026-01-01T00:00:00.000Z',
};

const searchTarget = { id: aiIndex.id, dest: aiIndex.dest };
const manySearchTargets = (count: number): AiIndexSearchTarget[] =>
  Array.from({ length: count }, (_, n) => ({
    id: `idx-${n}`,
    dest: { type: 'index', value: `ai-index-idx-${n}` },
  }));

const contextBlock = 'AI index: support\nQuery with ES|QL against: ai-index-idx-support';

describe('AiIndexDataReadService', () => {
  const esqlQuery = jest.fn();
  const esClient = { esql: { query: esqlQuery } } as unknown as ElasticsearchClient;
  const auditLogger = { log: jest.fn() } as unknown as jest.Mocked<AuditLogger>;
  const aiIndexService = {
    get: jest.fn(),
    list: jest.fn(),
    listByIds: jest.fn(),
    listSearchTargets: jest.fn(),
  };
  const logger = loggingSystemMock.createLogger();
  const isMemoryEnabled = jest.fn().mockResolvedValue(true);
  const service = new AiIndexDataReadService({
    esClient,
    spaceId: 'marketing',
    auditLogger,
    aiIndexService,
    logger,
    isMemoryEnabled,
  });

  beforeEach(() => {
    esqlQuery.mockReset();
    auditLogger.log.mockReset();
    aiIndexService.get.mockReset();
    aiIndexService.listByIds.mockReset();
    aiIndexService.list.mockReset();
    aiIndexService.listSearchTargets.mockReset();
    logger.warn.mockClear();
    isMemoryEnabled.mockClear();
    describeAiIndexMock.mockReset();
    exportAiIndexMock.mockReset();
    filterReadableAiIndicesMock.mockReset();
    probeAiIndicesMock.mockReset();
    searchAiIndicesMock.mockReset();
  });

  describe('query', () => {
    beforeEach(() => {
      aiIndexService.listSearchTargets.mockResolvedValue([]);
    });

    it('runs the query in the service space and audit-logs success', async () => {
      esqlQuery.mockResolvedValue({ columns: [], values: [] });

      const result = await service.query({ query: 'FROM ai-index-idx-a', limit: 10 });

      expect(result).toEqual({ columns: [], values: [] });
      expect(esqlQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          query: 'FROM ai-index-idx-a | LIMIT 10',
          filter: buildAiIndexSpaceFilter('marketing'),
        }),
        expect.anything()
      );
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'User has queried an AI index',
          event: expect.objectContaining({ action: 'ai_index_query', outcome: 'success' }),
        })
      );
    });

    it('applies the lifecycle pipeline to a registered dest', async () => {
      esqlQuery.mockResolvedValue({ columns: [], values: [] });
      aiIndexService.listSearchTargets.mockResolvedValue([searchTarget]);

      await service.query({ query: 'FROM ai-index-idx-support | KEEP title', limit: 10 });

      expect(esqlQuery.mock.calls[0][0].query.replace(/\s+/g, ' ')).toBe(
        'FROM ai-index-idx-support | WHERE governance.lifecycle.status IS NULL OR governance.lifecycle.status == "active" | WHERE expires_at IS NULL OR expires_at > NOW() | DROP governance.* | KEEP title | LIMIT 10'
      );
    });

    it('applies the lifecycle pipeline to a dest beyond the first page of the registry', async () => {
      esqlQuery.mockResolvedValue({ columns: [], values: [] });
      const registry = [...manySearchTargets(MAX_AI_INDICES), searchTarget];
      aiIndexService.listSearchTargets.mockImplementation(
        async (_spaceId: string, { size }: { size: number }) => registry.slice(0, size)
      );

      await service.query({ query: 'FROM ai-index-idx-support | KEEP title', limit: 10 });

      expect(aiIndexService.list).not.toHaveBeenCalled();
      expect(esqlQuery.mock.calls[0][0].query).toContain('governance.lifecycle.status');
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('warns when the space reaches the limit of searchable AI indices', async () => {
      esqlQuery.mockResolvedValue({ columns: [], values: [] });
      aiIndexService.listSearchTargets.mockResolvedValue(
        manySearchTargets(MAX_SEARCHABLE_AI_INDICES)
      );

      await service.query({ query: 'FROM ai-index-idx-support', limit: 10 });

      expect(aiIndexService.listSearchTargets).toHaveBeenCalledWith('marketing', {
        size: MAX_SEARCHABLE_AI_INDICES,
      });
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining(
          `Space 'marketing' reached the limit of ${MAX_SEARCHABLE_AI_INDICES} searchable AI indices`
        )
      );
    });

    it('audit-logs failure and rethrows', async () => {
      esqlQuery.mockRejectedValue(new Error('boom'));

      await expect(service.query({ query: 'FROM ai-index-idx-a' })).rejects.toThrow('boom');

      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Failed attempt to query an AI index',
          event: expect.objectContaining({ action: 'ai_index_query', outcome: 'failure' }),
          error: { code: 'Error', message: 'boom' },
        })
      );
    });
  });

  describe('describe', () => {
    beforeEach(() => {
      probeAiIndicesMock.mockResolvedValue([{ aiIndex }]);
    });

    it('resolves the registry entry, describes it as the current user, and audit-logs success', async () => {
      aiIndexService.get.mockResolvedValue(aiIndex);
      describeAiIndexMock.mockResolvedValue(contextBlock);

      const result = await service.describe('support');

      expect(result).toEqual({ response: contextBlock });
      expect(aiIndexService.get).toHaveBeenCalledWith('support', 'marketing');
      expect(probeAiIndicesMock).toHaveBeenCalledWith({
        esClient,
        aiIndices: [aiIndex],
        logger,
      });
      expect(describeAiIndexMock).toHaveBeenCalledWith({
        esClient,
        aiIndex,
        spaceId: 'marketing',
        includeMemory: true,
      });
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'User has described AI index [id=support]',
          event: expect.objectContaining({ action: 'ai_index_describe', outcome: 'success' }),
          kibana: { saved_object: { type: 'ai_index', id: 'support' } },
        })
      );
    });

    it('audit-logs the failure and rethrows for an unknown id', async () => {
      aiIndexService.get.mockRejectedValue(new AiIndexNotFoundError('missing'));

      await expect(service.describe('missing')).rejects.toThrow(AiIndexNotFoundError);

      expect(describeAiIndexMock).not.toHaveBeenCalled();
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Failed attempt to describe AI index [id=missing]',
          event: expect.objectContaining({ action: 'ai_index_describe', outcome: 'failure' }),
          error: { code: 'AiIndexNotFoundError', message: "AI index 'missing' not found" },
        })
      );
    });

    it('passes the user scope through', async () => {
      aiIndexService.get.mockResolvedValue(aiIndex);
      describeAiIndexMock.mockResolvedValue(contextBlock);

      await service.describe('support', { userId: 'alice' });

      expect(describeAiIndexMock).toHaveBeenCalledWith(
        expect.objectContaining({ spaceId: 'marketing', userId: 'alice' })
      );
    });

    it('does not describe an entry the caller cannot read', async () => {
      aiIndexService.get.mockResolvedValue(aiIndex);
      probeAiIndicesMock.mockResolvedValue([
        { aiIndex, failure: { reason: 'unauthorized for user', privilege: true } },
      ]);

      await expect(service.describe('support')).rejects.toThrow(AiIndexNotReadableError);

      expect(describeAiIndexMock).not.toHaveBeenCalled();
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({ action: 'ai_index_describe', outcome: 'failure' }),
          error: expect.objectContaining({ code: 'AiIndexNotReadableError' }),
        })
      );
    });

    it('reports an entry whose backing index cannot be searched as unavailable', async () => {
      aiIndexService.get.mockResolvedValue(aiIndex);
      probeAiIndicesMock.mockResolvedValue([
        { aiIndex, failure: { reason: 'index_closed_exception', privilege: false } },
      ]);

      await expect(service.describe('support')).rejects.toThrow(
        "AI index 'support' is not available: index_closed_exception"
      );

      expect(describeAiIndexMock).not.toHaveBeenCalled();
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({ action: 'ai_index_describe', outcome: 'failure' }),
          error: {
            code: 'Error',
            message: "AI index 'support' is not available: index_closed_exception",
          },
        })
      );
    });

    it('audit-logs other failures and rethrows', async () => {
      aiIndexService.get.mockResolvedValue(aiIndex);
      describeAiIndexMock.mockRejectedValue(new Error('boom'));

      await expect(service.describe('support')).rejects.toThrow('boom');

      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({ action: 'ai_index_describe', outcome: 'failure' }),
          error: { code: 'Error', message: 'boom' },
        })
      );
    });
  });

  describe('export', () => {
    async function* noItems(): AiIndexExport['items'] {}
    const snapshot: AiIndexExport = { asOf: '2026-12-08T09:00:00.000Z', items: noItems() };

    beforeEach(() => {
      probeAiIndicesMock.mockResolvedValue([{ aiIndex }]);
    });

    it('resolves the registry entry, exports it as the current user, and audit-logs success', async () => {
      aiIndexService.get.mockResolvedValue(aiIndex);
      exportAiIndexMock.mockResolvedValue(snapshot);

      const result = await service.export('support', { userId: 'alice' });

      expect(result.asOf).toBe(snapshot.asOf);
      expect(result.managed).toBe(false);
      expect((await result.items.next()).done).toBe(true);
      expect(aiIndexService.get).toHaveBeenCalledWith('support', 'marketing');
      expect(probeAiIndicesMock).toHaveBeenCalledWith({
        esClient,
        aiIndices: [aiIndex],
        logger,
      });
      expect(exportAiIndexMock).toHaveBeenCalledWith({
        esClient,
        spaceId: 'marketing',
        aiIndex,
        userId: 'alice',
      });
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'User has exported AI index [id=support]',
          event: expect.objectContaining({
            action: 'ai_index_export',
            type: ['access'],
            outcome: 'success',
          }),
          kibana: { saved_object: { type: 'ai_index', id: 'support' } },
        })
      );
    });

    it('audit-logs the failure and rethrows for an unknown id', async () => {
      aiIndexService.get.mockRejectedValue(new AiIndexNotFoundError('missing'));

      await expect(service.export('missing')).rejects.toThrow(AiIndexNotFoundError);

      expect(exportAiIndexMock).not.toHaveBeenCalled();
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Failed attempt to export AI index [id=missing]',
          event: expect.objectContaining({ action: 'ai_index_export', outcome: 'failure' }),
          error: { code: 'AiIndexNotFoundError', message: "AI index 'missing' not found" },
        })
      );
    });

    it('does not export an entry the caller cannot read', async () => {
      aiIndexService.get.mockResolvedValue(aiIndex);
      probeAiIndicesMock.mockResolvedValue([
        { aiIndex, failure: { reason: 'unauthorized for user', privilege: true } },
      ]);

      await expect(service.export('support')).rejects.toThrow(AiIndexNotReadableError);

      expect(exportAiIndexMock).not.toHaveBeenCalled();
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({ action: 'ai_index_export', outcome: 'failure' }),
          error: expect.objectContaining({ code: 'AiIndexNotReadableError' }),
        })
      );
    });

    it('audit-logs a failed first read and rethrows', async () => {
      aiIndexService.get.mockResolvedValue(aiIndex);
      exportAiIndexMock.mockRejectedValue(new Error('boom'));

      await expect(service.export('support')).rejects.toThrow('boom');

      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({ action: 'ai_index_export', outcome: 'failure' }),
          error: { code: 'Error', message: 'boom' },
        })
      );
    });

    it('audit-logs a read that fails after the first page, after the success', async () => {
      async function* failingLater(): AiIndexExport['items'] {
        yield { id: 'a' };
        throw new Error('shard failed');
      }
      aiIndexService.get.mockResolvedValue(aiIndex);
      exportAiIndexMock.mockResolvedValue({ asOf: snapshot.asOf, items: failingLater() });

      const { items } = await service.export('support');
      expect((await items.next()).value).toEqual({ id: 'a' });
      await expect(items.next()).rejects.toThrow('shard failed');

      const outcomes = auditLogger.log.mock.calls.map(([event]) => event?.event?.outcome);
      expect(outcomes).toEqual(['success', 'failure']);
      expect(auditLogger.log).toHaveBeenLastCalledWith(
        expect.objectContaining({
          message: 'Failed attempt to export AI index [id=support]',
          error: { code: 'Error', message: 'shard failed' },
        })
      );
    });
  });

  describe('list', () => {
    const withId = (id: string): AiIndexItem => ({ ...aiIndex, id });
    const registry = ['readable', 'forbidden'].map(withId);

    it('lists the space registry filtered to readable entries and audit-logs success', async () => {
      aiIndexService.list.mockResolvedValue(registry);
      filterReadableAiIndicesMock.mockResolvedValue([registry[0]]);

      const result = await service.list();

      expect(aiIndexService.list).toHaveBeenCalledWith('marketing');
      expect(aiIndexService.listSearchTargets).not.toHaveBeenCalled();
      expect(filterReadableAiIndicesMock).toHaveBeenCalledWith({
        esClient,
        aiIndices: registry,
        logger,
      });
      expect(result.map(({ id }) => id)).toEqual(['readable']);
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({
            action: 'ai_index_list',
            type: ['access'],
            outcome: 'success',
          }),
          kibana: { saved_object: undefined },
        })
      );
    });

    it('audit-logs failure and rethrows', async () => {
      aiIndexService.list.mockRejectedValue(new Error('boom'));

      await expect(service.list()).rejects.toThrow('boom');

      expect(filterReadableAiIndicesMock).not.toHaveBeenCalled();
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({ action: 'ai_index_list', outcome: 'failure' }),
          error: { code: 'Error', message: 'boom' },
        })
      );
    });
  });

  describe('listByIds', () => {
    const withId = (id: string): AiIndexItem => ({ ...aiIndex, id });
    const auditedGets = () =>
      auditLogger.log.mock.calls.map(([event]) => ({
        action: event?.event?.action,
        id: event?.kibana?.saved_object?.id,
        outcome: event?.event?.outcome,
        error: event?.error?.code,
      }));

    it('returns the readable AI indices and audits a get of every requested id', async () => {
      const [readable, notCreated, forbidden, closed] = [
        'readable',
        'not-created',
        'forbidden',
        'closed',
      ].map(withId);
      aiIndexService.listByIds.mockResolvedValue([readable, notCreated, forbidden, closed]);
      probeAiIndicesMock.mockResolvedValue([
        { aiIndex: readable },
        { aiIndex: notCreated, missing: true },
        { aiIndex: forbidden, failure: { reason: 'security_exception', privilege: true } },
        { aiIndex: closed, failure: { reason: 'index_closed_exception', privilege: false } },
      ]);
      const ids = ['readable', 'not-created', 'forbidden', 'closed', 'unknown', 'unknown'];

      const result = await service.listByIds(ids);

      expect(aiIndexService.listByIds).toHaveBeenCalledWith(ids, 'marketing');
      expect(aiIndexService.list).not.toHaveBeenCalled();
      expect(probeAiIndicesMock).toHaveBeenCalledWith({
        esClient,
        aiIndices: [readable, notCreated, forbidden, closed],
        logger,
      });
      expect(result).toEqual([readable, notCreated]);
      expect(auditedGets()).toEqual([
        {
          action: 'ai_index_get',
          id: 'unknown',
          outcome: 'failure',
          error: 'AiIndexNotFoundError',
        },
        { action: 'ai_index_get', id: 'readable', outcome: 'success', error: undefined },
        { action: 'ai_index_get', id: 'not-created', outcome: 'success', error: undefined },
        {
          action: 'ai_index_get',
          id: 'forbidden',
          outcome: 'failure',
          error: 'AiIndexNotReadableError',
        },
        { action: 'ai_index_get', id: 'closed', outcome: 'failure', error: 'Error' },
      ]);
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Failed attempt to access AI index [id=closed]',
          error: {
            code: 'Error',
            message: "AI index 'closed' is not available: index_closed_exception",
          },
        })
      );
    });

    it('audits one failure without an id and rethrows when the lookup fails', async () => {
      aiIndexService.listByIds.mockRejectedValue(new Error('boom'));

      await expect(service.listByIds(['readable'])).rejects.toThrow('boom');

      expect(probeAiIndicesMock).not.toHaveBeenCalled();
      expect(auditedGets()).toEqual([
        { action: 'ai_index_get', id: undefined, outcome: 'failure', error: 'Error' },
      ]);
    });

    it('audits one failure without an id and rethrows when the probe is refused outright', async () => {
      aiIndexService.listByIds.mockResolvedValue([withId('readable')]);
      probeAiIndicesMock.mockRejectedValue(new Error('security_exception'));

      await expect(service.listByIds(['readable', 'unknown'])).rejects.toThrow(
        'security_exception'
      );

      expect(auditedGets()).toEqual([
        { action: 'ai_index_get', id: undefined, outcome: 'failure', error: 'Error' },
      ]);
    });
  });

  describe('search', () => {
    const request = { query: 'checkout latency', userId: 'alice', size: 10, aiIndexIds: ['ops'] };

    it('searches in the service space as the caller and audit-logs success', async () => {
      const results = [{ id: 'ki-1', aiIndexId: 'ops', content: 'Checkout is slow' }];
      searchAiIndicesMock.mockResolvedValue(results);

      await expect(service.search(request)).resolves.toBe(results);

      expect(searchAiIndicesMock).toHaveBeenCalledWith({
        esClient,
        aiIndexService,
        logger,
        spaceId: 'marketing',
        ...request,
      });
      expect(auditLogger.log).toHaveBeenCalledTimes(1);
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'User has queried an AI index',
          event: expect.objectContaining({ action: 'ai_index_query', outcome: 'success' }),
        })
      );
    });

    it('audit-logs failure and rethrows', async () => {
      const failure = new Error('boom');
      searchAiIndicesMock.mockRejectedValue(failure);

      await expect(service.search(request)).rejects.toBe(failure);

      expect(auditLogger.log).toHaveBeenCalledTimes(1);
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Failed attempt to query an AI index',
          event: expect.objectContaining({ action: 'ai_index_query', outcome: 'failure' }),
          error: { code: 'Error', message: 'boom' },
        })
      );
    });
  });
});
