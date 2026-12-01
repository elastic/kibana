/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { IScopedClusterClient, KibanaRequest, Logger } from '@kbn/core/server';
import type { AiIndexDest } from '../../common/http_api/ai_indices';
import { deleteAutomationResources, deleteBackingStoreResource } from './delete_resources';
import type { AiIndexRecord } from './registry_client';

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
  const listAllAiIndices = jest.fn();
  const esClient = {
    asCurrentUser: {
      indices: { deleteDataStream, delete: deleteIndex },
    },
  } as unknown as IScopedClusterClient;
  const logger = { warn } as unknown as Logger;

  const record = (id: string, space: string, destValue: string): AiIndexRecord => ({
    id,
    space,
    managed: false,
    dest: { type: 'data_stream', value: destValue },
    automations: [],
    sources: [],
    traces: [],
    date_created: '2026-07-08T12:10:30.000Z',
    date_modified: '2026-07-08T12:10:30.000Z',
  });

  const deleteBackingStore = (dest: AiIndexDest, spaceId = 'default') =>
    deleteBackingStoreResource({
      esClient,
      listAllAiIndices,
      dest,
      logger,
      aiIndexId: 'my-ai-index',
      spaceId,
    });

  beforeEach(() => {
    deleteDataStream.mockReset();
    deleteIndex.mockReset();
    warn.mockReset();
    listAllAiIndices.mockReset();
    listAllAiIndices.mockResolvedValue([]);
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
      expect(listAllAiIndices).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalled();
    }
  );

  it('skips dest delete when another AI index still uses the dest', async () => {
    listAllAiIndices.mockResolvedValue([
      record('my-ai-index', 'default', 'ai-index-ds-customer_support'),
      record('other_index', 'default', 'ai-index-ds-customer_support'),
      record('unrelated', 'default', 'ai-index-ds-unrelated'),
    ]);

    await expect(
      deleteBackingStore({ type: 'data_stream', value: 'ai-index-ds-customer_support' })
    ).resolves.toEqual(
      expect.stringMatching(
        /Did not delete the backing store 'ai-index-ds-customer_support': it is still used by other AI indices \(other_index\)/
      )
    );

    expect(deleteDataStream).not.toHaveBeenCalled();
    expect(deleteIndex).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
  });

  it('keeps the backing store when the same logical id in another space uses it', async () => {
    listAllAiIndices.mockResolvedValue([
      record('my-ai-index', 'default', 'ai-index-ds-customer_support'),
      record('my-ai-index', 'marketing', 'ai-index-ds-customer_support'),
    ]);

    await expect(
      deleteBackingStore({ type: 'data_stream', value: 'ai-index-ds-customer_support' })
    ).resolves.toMatch(/marketing\/my-ai-index/);
    expect(deleteDataStream).not.toHaveBeenCalled();
    expect(deleteIndex).not.toHaveBeenCalled();
  });

  it('deletes the backing store when only the deleted entry uses it', async () => {
    listAllAiIndices.mockResolvedValue([
      record('my-ai-index', 'marketing', 'ai-index-ds-customer_support'),
    ]);
    deleteDataStream.mockResolvedValue({ acknowledged: true });

    await expect(
      deleteBackingStore(
        { type: 'data_stream', value: 'ai-index-ds-customer_support' },
        'marketing'
      )
    ).resolves.toBeNull();
    expect(deleteDataStream).toHaveBeenCalled();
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
