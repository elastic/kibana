/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { IScopedClusterClient, KibanaRequest, Logger } from '@kbn/core/server';
import { AI_INDEX_SCAN_PAGE_SIZE } from '../../common/constants';
import type { AiIndexDest } from '../../common/http_api/ai_indices';
import { deleteAutomationResources, deleteBackingStoreResource } from './delete_resources';
import { createAiIndexIdentityDslFilter } from '../utils/ai_index_identity_filter';
import { aiIndicesIndexName } from './storage';

const makeResponseError = (statusCode: number) =>
  new errors.ResponseError({
    meta: {
      aborted: false,
      attempts: 1,
      connection: null,
      context: null,
      name: 'response_error',
      request: {} as never,
    },
    warnings: [],
    body: 'error',
    statusCode,
  });

describe('deleteBackingStoreResource', () => {
  const deleteDataStream = jest.fn();
  const deleteIndex = jest.fn();
  const warn = jest.fn();
  const registrySearch = jest.fn();
  const esClient = {
    asCurrentUser: {
      indices: { deleteDataStream, delete: deleteIndex },
    },
    asInternalUser: {
      search: registrySearch,
    },
  } as unknown as IScopedClusterClient;
  const logger = { warn } as unknown as Logger;

  const emptySearchResponse = {
    hits: { hits: [] },
  };

  const deleteBackingStore = (dest: AiIndexDest, spaceId = 'default') =>
    deleteBackingStoreResource({
      esClient,
      dest,
      logger,
      aiIndexId: 'my-ai-index',
      spaceId,
    });

  beforeEach(() => {
    deleteDataStream.mockReset();
    deleteIndex.mockReset();
    warn.mockReset();
    registrySearch.mockReset();
    registrySearch.mockResolvedValue(emptySearchResponse);
  });

  describe('data_stream dest', () => {
    const dest: AiIndexDest = { type: 'data_stream', value: 'ai-index-ds-customer_support' };

    it('deletes the data stream and returns null', async () => {
      deleteDataStream.mockResolvedValue({ acknowledged: true });

      await expect(deleteBackingStore(dest)).resolves.toBeNull();

      expect(deleteDataStream).toHaveBeenCalledWith({ name: dest.value });
      expect(deleteIndex).not.toHaveBeenCalled();
    });

    it('returns null when the data stream is already gone (404)', async () => {
      deleteDataStream.mockRejectedValue(makeResponseError(404));

      await expect(deleteBackingStore(dest)).resolves.toBeNull();
      expect(warn).not.toHaveBeenCalled();
    });

    it('does not forward a stringified ES response body in the error string', async () => {
      deleteDataStream.mockRejectedValue(
        new errors.ResponseError({
          meta: {
            aborted: false,
            attempts: 1,
            connection: null,
            context: null,
            name: 'response_error',
            request: {} as never,
          },
          warnings: [],
          body: { unexpected: 'shape', secret: 'internal-detail' },
          statusCode: 500,
        })
      );

      const result = await deleteBackingStore(dest);

      expect(result).toMatch(/Failed to delete the backing store/);
      expect(result).not.toContain('internal-detail');
      expect(result).toContain('Elasticsearch returned an unexpected error');
    });

    it('returns an error string for non-404 ES errors', async () => {
      deleteDataStream.mockRejectedValue(makeResponseError(403));

      await expect(deleteBackingStore(dest)).resolves.toMatch(
        /Failed to delete the backing store 'ai-index-ds-customer_support'/
      );
      expect(warn).toHaveBeenCalled();
    });
  });

  describe('index dest', () => {
    const dest: AiIndexDest = { type: 'index', value: 'my-backing-index' };

    it('deletes the index and returns null', async () => {
      deleteIndex.mockResolvedValue({ acknowledged: true });

      await expect(deleteBackingStore(dest)).resolves.toBeNull();

      expect(deleteIndex).toHaveBeenCalledWith({ index: dest.value });
      expect(deleteDataStream).not.toHaveBeenCalled();
    });

    it('returns null when the index is already gone (404)', async () => {
      deleteIndex.mockRejectedValue(makeResponseError(404));

      await expect(deleteBackingStore(dest)).resolves.toBeNull();
      expect(warn).not.toHaveBeenCalled();
    });

    it('returns an error string for non-404 ES errors', async () => {
      deleteIndex.mockRejectedValue(makeResponseError(500));

      await expect(deleteBackingStore(dest)).resolves.toMatch(
        /Failed to delete the backing store 'my-backing-index'/
      );
      expect(warn).toHaveBeenCalled();
    });
  });

  it.each(['ai-index-ds-*', 'ai-index-ds-a,ai-index-ds-b'])(
    'refuses to delete index-pattern dest %s',
    async (value) => {
      await expect(deleteBackingStore({ type: 'data_stream', value })).resolves.toMatch(
        /index pattern/
      );
      expect(deleteDataStream).not.toHaveBeenCalled();
      expect(deleteIndex).not.toHaveBeenCalled();
      expect(registrySearch).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalled();
    }
  );

  it('skips dest delete when another AI index still uses the dest', async () => {
    registrySearch.mockResolvedValue({
      hits: {
        hits: [{ _id: 'auto-gen-other', _source: { id: 'other_space_index' } }],
      },
    });

    await expect(
      deleteBackingStore({ type: 'data_stream', value: 'ai-index-ds-customer_support' })
    ).resolves.toEqual(
      expect.stringMatching(
        /Did not delete the backing store 'ai-index-ds-customer_support': it is still used by other AI indices \(other_space_index\)/
      )
    );

    expect(registrySearch).toHaveBeenCalledWith({
      index: aiIndicesIndexName,
      size: AI_INDEX_SCAN_PAGE_SIZE,
      track_total_hits: false,
      sort: [
        { id: { order: 'asc', missing: '_last' } },
        { space: { order: 'asc', missing: '_last' } },
      ],
      query: {
        bool: {
          filter: [{ term: { 'dest.value': 'ai-index-ds-customer_support' } }],
          must_not: [createAiIndexIdentityDslFilter('my-ai-index', 'default')],
        },
      },
    });
    expect(deleteDataStream).not.toHaveBeenCalled();
    expect(deleteIndex).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
  });

  it('falls back to _id for pre-upgrade documents that have no id field', async () => {
    registrySearch.mockResolvedValue({
      hits: {
        hits: [{ _id: 'legacy-other-index' }],
      },
    });

    await expect(
      deleteBackingStore({ type: 'data_stream', value: 'ai-index-ds-customer_support' })
    ).resolves.toMatch(/legacy-other-index/);
    expect(deleteDataStream).not.toHaveBeenCalled();
  });

  it('keeps the backing store when the same logical id in another space uses it', async () => {
    registrySearch.mockResolvedValue({
      hits: {
        hits: [{ _id: 'auto-gen-other', _source: { id: 'my-ai-index', space: 'marketing' } }],
      },
    });

    await expect(
      deleteBackingStore({ type: 'data_stream', value: 'ai-index-ds-customer_support' })
    ).resolves.toMatch(/marketing\/my-ai-index/);
    expect(deleteDataStream).not.toHaveBeenCalled();
    expect(deleteIndex).not.toHaveBeenCalled();
  });

  it('treats a pre-upgrade default-space entry with the same id as another user of the dest', async () => {
    registrySearch.mockResolvedValue({
      hits: {
        hits: [{ _id: 'my-ai-index' }],
      },
    });

    await expect(
      deleteBackingStore(
        { type: 'data_stream', value: 'ai-index-ds-customer_support' },
        'marketing'
      )
    ).resolves.toMatch(/default\/my-ai-index/);
    expect(deleteDataStream).not.toHaveBeenCalled();
  });

  const scanPage = (from: number, count: number) => ({
    hits: {
      hits: Array.from({ length: count }, (_unused, offset) => {
        const id = `other-${String(from + offset).padStart(5, '0')}`;
        return { _id: id, _source: { id, space: 'default' }, sort: [id, 'default'] };
      }),
    },
  });

  it('pages past the first window, so a later user of the dest still keeps it', async () => {
    registrySearch
      .mockResolvedValueOnce(scanPage(0, AI_INDEX_SCAN_PAGE_SIZE))
      .mockResolvedValueOnce(scanPage(AI_INDEX_SCAN_PAGE_SIZE, 1));

    const result = await deleteBackingStore({ type: 'index', value: 'my-backing-index' });

    expect(registrySearch).toHaveBeenCalledTimes(2);
    expect(registrySearch.mock.calls[0][0]).not.toHaveProperty('search_after');
    expect(registrySearch.mock.calls[1][0]).toEqual(
      expect.objectContaining({ search_after: ['other-00999', 'default'] })
    );
    expect(result).toContain('other-01000');
    expect(deleteIndex).not.toHaveBeenCalled();
  });

  it('stops when a full page carries no sort value to resume from', async () => {
    registrySearch.mockResolvedValue({
      hits: {
        hits: Array.from({ length: AI_INDEX_SCAN_PAGE_SIZE }, (_unused, offset) => ({
          _id: `other-${offset}`,
        })),
      },
    });

    await deleteBackingStore({ type: 'index', value: 'my-backing-index' });

    expect(registrySearch).toHaveBeenCalledTimes(1);
    expect(deleteIndex).not.toHaveBeenCalled();
  });

  it('excludes the deleted entry by id and space, so the same id elsewhere still counts', async () => {
    await deleteBackingStore(
      { type: 'data_stream', value: 'ai-index-ds-customer_support' },
      'marketing'
    );

    expect(registrySearch).toHaveBeenCalledWith(
      expect.objectContaining({
        query: {
          bool: {
            filter: [{ term: { 'dest.value': 'ai-index-ds-customer_support' } }],
            must_not: [createAiIndexIdentityDslFilter('my-ai-index', 'marketing')],
          },
        },
      })
    );
  });
});

describe('deleteAutomationResources', () => {
  const logger = { warn: jest.fn() } as unknown as Logger;
  const request = {} as KibanaRequest;

  it('deletes user workflows and leaves managed ones to the plugin that installed them', async () => {
    const workflowsManagementApi = {
      deleteWorkflows: jest.fn().mockResolvedValue({ failures: [] }),
    };

    const errorsFound = await deleteAutomationResources({
      automations: [
        { type: 'workflow', value: 'nightly-refresh' },
        { type: 'workflow', value: 'system-context-engine-dreaming-support-0123456789abcdef' },
      ],
      workflowsManagementApi,
      spaceId: 'default',
      request,
      logger,
      aiIndexId: 'support',
    });

    expect(errorsFound).toEqual([]);
    expect(workflowsManagementApi.deleteWorkflows).toHaveBeenCalledWith(
      ['nightly-refresh'],
      'default',
      request,
      { force: true }
    );
  });

  it('calls nothing when only managed workflows are attached', async () => {
    const workflowsManagementApi = { deleteWorkflows: jest.fn() };

    await deleteAutomationResources({
      automations: [{ type: 'workflow', value: 'system-context-engine-dreaming-support-x' }],
      workflowsManagementApi,
      spaceId: 'default',
      request,
      logger,
      aiIndexId: 'support',
    });

    expect(workflowsManagementApi.deleteWorkflows).not.toHaveBeenCalled();
  });
});
