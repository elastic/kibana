/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ForgetItem, ForgetResponse } from '@kbn/context-engine-common';
import type { CleanupEsClient, CleanupState, SavedSetting } from './cleanup';
import { createCleanup, createCleanupState, settleAttempt } from './cleanup';
import type { FlowResponse } from './flow';

const scenario = {
  aiIndexId: 'memory-smoke-abc',
  backingIndex: 'ai-index-idx-memory-smoke-abc',
  sessionId: 'memory-smoke-session-abc',
};

const response = (status: number, body: object = {}): FlowResponse<object> => ({
  status,
  body,
  headers: {},
});

const featureFlagOff = response(404, { statusCode: 404, error: 'Not Found', message: 'Not Found' });
const aiIndexNotFound = response(404, { message: `AI index '${scenario.aiIndexId}' not found` });
const deleted = (errors: string[] = []) => response(200, { acknowledged: true, errors });

const setup = ({
  deleteAiIndex = [deleted()],
  getAiIndex = featureFlagOff,
  state: stateOverrides = {},
}: {
  deleteAiIndex?: Array<FlowResponse<object>>;
  getAiIndex?: FlowResponse<object>;
  state?: Partial<CleanupState>;
} = {}) => {
  const state: CleanupState = {
    ...createCleanupState(),
    aiIndexAttempted: true,
    backingIndexAttempted: true,
    ...stateOverrides,
  };
  const warnings: string[] = [];
  const deleteAiIndexMock = jest.fn<Promise<FlowResponse<object>>, [string, object]>();
  deleteAiIndex.forEach((next) => deleteAiIndexMock.mockResolvedValueOnce(next));
  deleteAiIndexMock.mockResolvedValue(featureFlagOff);
  const flow = {
    forget: jest.fn<Promise<FlowResponse<ForgetResponse>>, [readonly ForgetItem[]]>(async () => ({
      status: 200,
      body: { results: [] },
      headers: {},
    })),
    deleteAiIndex: deleteAiIndexMock,
    getAiIndex: jest.fn<Promise<FlowResponse<object>>, [string]>(async () => getAiIndex),
  };
  const esClient = {
    indices: {
      delete: jest.fn<Promise<unknown>, [{ index: string }, { ignore: number[] }]>(
        async () => ({})
      ),
      refresh: jest.fn(async () => ({})),
    },
    deleteByQuery: jest.fn(async () => ({})),
    security: { invalidateApiKey: jest.fn(async () => ({})) },
  } satisfies CleanupEsClient;
  const restoreSetting = jest.fn<Promise<void>, [SavedSetting]>(async () => undefined);
  const { cleanup, markClosed } = createCleanup({
    state,
    scenario,
    apiKeyName: 'memory-smoke-abc',
    log: { warning: (message) => warnings.push(message) },
    flow,
    esClient,
    restoreSetting,
  });
  return { state, warnings, flow, esClient, restoreSetting, cleanup, markClosed };
};

describe('memory smoke cleanup', () => {
  describe('AI index delete answers', () => {
    it('keeps the backing index and warns on the bare feature flag 404', async () => {
      const { cleanup, esClient, warnings } = setup({ deleteAiIndex: [featureFlagOff] });

      await cleanup();

      expect(esClient.indices.delete).not.toHaveBeenCalled();
      expect(warnings.some((message) => message.includes('did not finish cleanly: HTTP 404'))).toBe(
        true
      );
      expect(warnings.some((message) => message.includes('Keeping backing index'))).toBe(true);
    });

    it('deletes the run-created backing index when the AI index is confirmed not found', async () => {
      const { cleanup, esClient, warnings } = setup({ deleteAiIndex: [aiIndexNotFound] });

      await cleanup();

      expect(esClient.indices.delete).toHaveBeenCalledWith(
        { index: scenario.backingIndex },
        { ignore: [404] }
      );
      expect(warnings).toEqual([]);
    });

    it('deletes the backing index when a failed delete is followed by a confirmed not found', async () => {
      const { cleanup, esClient, flow } = setup({
        deleteAiIndex: [response(500, { message: 'boom' })],
        getAiIndex: aiIndexNotFound,
      });

      await cleanup();

      expect(flow.getAiIndex).toHaveBeenCalledWith(scenario.aiIndexId);
      expect(esClient.indices.delete).toHaveBeenCalledTimes(1);
    });

    it('keeps the backing index when a failed delete leaves the AI index in place', async () => {
      const { cleanup, esClient } = setup({
        deleteAiIndex: [response(500, { message: 'boom' })],
        getAiIndex: response(200, { id: scenario.aiIndexId }),
      });

      await cleanup();

      expect(esClient.indices.delete).not.toHaveBeenCalled();
    });
  });

  describe('create attempts', () => {
    it.each([400, 409])(
      'forgets an attempt that was definitively rejected with %i',
      async (status) => {
        const { cleanup, esClient, flow, state, warnings } = setup({
          state: { apiKeyAttempted: true },
        });
        settleAttempt(state, 'aiIndexAttempted', status);
        settleAttempt(state, 'backingIndexAttempted', status);
        settleAttempt(state, 'apiKeyAttempted', status);

        await cleanup();

        expect(flow.deleteAiIndex).not.toHaveBeenCalled();
        expect(esClient.indices.delete).not.toHaveBeenCalled();
        expect(esClient.security.invalidateApiKey).not.toHaveBeenCalled();
        expect(warnings).toEqual([]);
      }
    );

    it.each([undefined, 408, 500, 503])(
      'keeps an attempt with an ambiguous outcome (%s) so cleanup reconciles it',
      async (status) => {
        const { cleanup, esClient, flow, state } = setup({
          deleteAiIndex: [aiIndexNotFound],
          state: { apiKeyAttempted: true },
        });
        settleAttempt(state, 'aiIndexAttempted', status);
        settleAttempt(state, 'backingIndexAttempted', status);
        settleAttempt(state, 'apiKeyAttempted', status);

        await cleanup();

        expect(flow.deleteAiIndex).toHaveBeenCalledTimes(1);
        expect(esClient.indices.delete).toHaveBeenCalledTimes(1);
        expect(esClient.security.invalidateApiKey).toHaveBeenCalledWith({
          name: 'memory-smoke-abc',
          owner: true,
        });
      }
    );

    it('invalidates the API key by id once the create response arrived', async () => {
      const { cleanup, esClient } = setup({
        state: { apiKeyAttempted: true, apiKeyId: 'key-1' },
      });

      await cleanup();

      expect(esClient.security.invalidateApiKey).toHaveBeenCalledWith({ ids: ['key-1'] });
    });
  });

  describe('a 200 from the AI index delete', () => {
    it('leaves no warning and deletes the backing index directly when there are no errors', async () => {
      const { cleanup, esClient, warnings } = setup({ deleteAiIndex: [deleted()] });

      await cleanup();

      expect(warnings).toEqual([]);
      expect(esClient.indices.delete).toHaveBeenCalledWith(
        { index: scenario.backingIndex },
        { ignore: [404] }
      );
    });

    it('still deletes the backing index directly after a plain backing store failure', async () => {
      const { cleanup, esClient, warnings } = setup({
        deleteAiIndex: [
          deleted([`Failed to delete the backing store '${scenario.backingIndex}': timeout`]),
        ],
      });

      await cleanup();

      expect(warnings).toHaveLength(1);
      expect(esClient.indices.delete).toHaveBeenCalledTimes(1);
    });

    it('never deletes a backing store that Kibana kept because other AI indices use it', async () => {
      const { cleanup, esClient, warnings } = setup({
        deleteAiIndex: [
          deleted([
            `Did not delete the backing store '${scenario.backingIndex}': it is still used by other AI indices (other)`,
          ]),
        ],
      });

      await cleanup();
      await cleanup();

      expect(esClient.indices.delete).not.toHaveBeenCalled();
      expect(warnings.some((message) => message.includes('Did not delete the backing store'))).toBe(
        true
      );
    });
  });

  describe('later passes', () => {
    it('treats a confirmed delete as final and adds no false warning', async () => {
      const { cleanup, flow, esClient, warnings } = setup({ deleteAiIndex: [deleted()] });

      await cleanup();
      await cleanup();

      expect(flow.deleteAiIndex).toHaveBeenCalledTimes(1);
      expect(esClient.indices.delete).toHaveBeenCalledTimes(2);
      expect(warnings).toEqual([]);
    });

    it('does nothing once the client is closed', async () => {
      const { cleanup, markClosed, flow, esClient, warnings, state } = setup({
        state: { rememberId: 'mem-1', apiKeyAttempted: true },
      });

      await cleanup();
      expect(flow.forget).toHaveBeenCalledWith([{ source: 'session_memory', id: 'mem-1' }]);
      const calls = {
        forget: flow.forget.mock.calls.length,
        deleteAiIndex: flow.deleteAiIndex.mock.calls.length,
        invalidate: esClient.security.invalidateApiKey.mock.calls.length,
        backing: esClient.indices.delete.mock.calls.length,
      };
      markClosed();
      state.rememberId = 'mem-2';
      await cleanup();

      expect(flow.forget).toHaveBeenCalledTimes(calls.forget);
      expect(flow.deleteAiIndex).toHaveBeenCalledTimes(calls.deleteAiIndex);
      expect(esClient.security.invalidateApiKey).toHaveBeenCalledTimes(calls.invalidate);
      expect(esClient.indices.delete).toHaveBeenCalledTimes(calls.backing);
      expect(warnings).toEqual([]);
    });
  });

  describe('failures', () => {
    const stateWithEveryResource = (): Partial<CleanupState> => ({
      rememberId: 'mem-1',
      apiKeyAttempted: true,
      apiKeyId: 'key-1',
      savedSettings: [{ path: '/a', id: 'setting', previous: true }],
    });
    const failed = (warnings: string[]) =>
      warnings.filter((message) => message.startsWith('Cleanup step "'));

    it('never rejects when every step throws, so warnings cannot change the verdict', async () => {
      const { cleanup, flow, esClient, restoreSetting, warnings } = setup({
        state: stateWithEveryResource(),
      });
      flow.forget.mockRejectedValue(new Error('network down'));
      flow.deleteAiIndex.mockReset();
      flow.deleteAiIndex.mockRejectedValue(new Error('network down'));
      esClient.indices.refresh.mockRejectedValue(new Error('forbidden'));
      esClient.deleteByQuery.mockRejectedValue(new Error('forbidden'));
      esClient.security.invalidateApiKey.mockRejectedValue(new Error('forbidden'));
      restoreSetting.mockRejectedValue(new Error('network down'));

      await expect(cleanup()).resolves.toBeUndefined();

      expect(failed(warnings).map((message) => message.split('"')[1])).toEqual([
        'forget the memory',
        'delete the AI index',
        'refresh the session memory stream',
        'restore setting',
        'invalidate the API key',
      ]);
      expect(
        warnings.some((message) => message.includes('Could not delete the session memory'))
      ).toBe(true);
    });

    it('never rejects when the recheck of the AI index throws', async () => {
      const { cleanup, flow, warnings } = setup({
        deleteAiIndex: [response(500, { message: 'boom' })],
      });
      flow.getAiIndex.mockRejectedValue(new Error('network down'));

      await expect(cleanup()).resolves.toBeUndefined();

      expect(failed(warnings)).toEqual(['Cleanup step "delete the AI index" failed: network down']);
    });

    it('never rejects when the backing index delete throws', async () => {
      const { cleanup, esClient, warnings } = setup({ deleteAiIndex: [aiIndexNotFound] });
      esClient.indices.delete.mockRejectedValue(new Error('forbidden'));

      await expect(cleanup()).resolves.toBeUndefined();

      expect(failed(warnings)).toEqual([
        'Cleanup step "delete the backing index" failed: forbidden',
      ]);
    });

    it.each([
      ['timed out', { timed_out: true }],
      ['version conflicts', { version_conflicts: 2 }],
      ['failures', { failures: [{ cause: { reason: 'shard unavailable' } }] }],
    ])('warns when the session memory delete-by-query reports %s', async (_name, outcome) => {
      const { cleanup, esClient, warnings } = setup({
        deleteAiIndex: [aiIndexNotFound],
        state: { rememberId: 'mem-1' },
      });
      esClient.deleteByQuery.mockResolvedValue(outcome);

      await expect(cleanup()).resolves.toBeUndefined();

      expect(
        warnings.filter((message) => message.includes('Deleting the session memory documents'))
      ).toHaveLength(1);
      expect(warnings.some((message) => message.includes('session memory'))).toBe(true);
    });

    it('does not warn when the session memory delete-by-query finished cleanly', async () => {
      const { cleanup, esClient, warnings } = setup({
        deleteAiIndex: [aiIndexNotFound],
        state: { rememberId: 'mem-1' },
      });
      esClient.deleteByQuery.mockResolvedValue({
        timed_out: false,
        version_conflicts: 0,
        failures: [],
      });

      await cleanup();

      expect(warnings).toEqual([]);
    });

    it('warns when invalidating the API key reports errors', async () => {
      const { cleanup, esClient, warnings } = setup({
        deleteAiIndex: [aiIndexNotFound],
        state: { apiKeyAttempted: true, apiKeyId: 'key-1' },
      });
      esClient.security.invalidateApiKey.mockResolvedValue({
        error_count: 1,
        error_details: [{ type: 'exception', reason: 'cluster block' }],
      });

      await expect(cleanup()).resolves.toBeUndefined();

      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('may still be usable');
      expect(warnings[0]).toContain('cluster block');
    });

    it('does not warn when the API key was invalidated without errors', async () => {
      const { cleanup, esClient, warnings } = setup({
        deleteAiIndex: [aiIndexNotFound],
        state: { apiKeyAttempted: true, apiKeyId: 'key-1' },
      });
      esClient.security.invalidateApiKey.mockResolvedValue({ error_count: 0 });

      await cleanup();

      expect(warnings).toEqual([]);
    });

    it('restores the saved settings once, in reverse order', async () => {
      const first = { path: '/a', id: 'first', previous: undefined };
      const second = { path: '/b', id: 'second', previous: true };
      const { cleanup, restoreSetting } = setup({ state: { savedSettings: [first, second] } });

      await cleanup();
      await cleanup();

      expect(restoreSetting.mock.calls.map(([setting]) => setting.id)).toEqual(['second', 'first']);
    });
  });
});
