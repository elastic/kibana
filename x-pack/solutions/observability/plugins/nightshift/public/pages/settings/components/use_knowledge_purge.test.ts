/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  KnowledgePurgeResult,
  KnowledgePurgeStatus,
} from '@kbn/nightshift-investigations-plugin/common';
import { followKnowledgePurge } from './use_knowledge_purge';

const SINCE = '2026-01-10T00:00:00.000Z';
const RESULT: KnowledgePurgeResult = {
  since: SINCE,
  deleted: { memory_pages: 1, wiki_pages: 0, decision_trees: 0, investigations: 2 },
  failures: [],
};
const running: KnowledgePurgeStatus = { status: 'running' };

describe('followKnowledgePurge', () => {
  it('polls until the purge completes and resolves with its result', async () => {
    const getStatus = jest
      .fn<Promise<KnowledgePurgeStatus>, []>()
      .mockResolvedValueOnce(running)
      .mockResolvedValueOnce({ status: 'completed', result: RESULT });

    await expect(
      followKnowledgePurge({
        since: SINCE,
        start: async () => running,
        getStatus,
        pollIntervalMs: 0,
      })
    ).resolves.toEqual(RESULT);
    expect(getStatus).toHaveBeenCalledTimes(2);
  });

  it('rejects a completed result that belongs to a purge with another cutoff', async () => {
    // Another operator's purge replaces ours between two polls.
    const getStatus = jest
      .fn<Promise<KnowledgePurgeStatus>, []>()
      .mockResolvedValueOnce(running)
      .mockResolvedValueOnce({
        status: 'completed',
        result: { ...RESULT, since: '2026-01-11T00:00:00.000Z' },
      });

    await expect(
      followKnowledgePurge({
        since: SINCE,
        start: async () => running,
        getStatus,
        pollIntervalMs: 0,
      })
    ).rejects.toThrow('Another purge with a different cutoff finished in this space');
    expect(getStatus).toHaveBeenCalledTimes(2);
  });

  it('rejects with the reason when the purge fails', async () => {
    await expect(
      followKnowledgePurge({
        since: SINCE,
        start: async () => running,
        getStatus: async () => ({ status: 'failed', error: 'boom' }),
        pollIntervalMs: 0,
      })
    ).rejects.toThrow('boom');
  });

  it('survives a transient poll failure', async () => {
    const getStatus = jest
      .fn<Promise<KnowledgePurgeStatus>, []>()
      .mockRejectedValueOnce(new Error('backend closed connection'))
      .mockResolvedValueOnce({ status: 'completed', result: RESULT });

    await expect(
      followKnowledgePurge({
        since: SINCE,
        start: async () => running,
        getStatus,
        pollIntervalMs: 0,
      })
    ).resolves.toEqual(RESULT);
  });

  it('gives up after repeated poll failures', async () => {
    const getStatus = jest.fn().mockRejectedValue(new Error('down'));

    await expect(
      followKnowledgePurge({
        since: SINCE,
        start: async () => running,
        getStatus,
        pollIntervalMs: 0,
      })
    ).rejects.toThrow('down');
    expect(getStatus).toHaveBeenCalledTimes(5);
  });

  it('stops polling when aborted, so leaving the page ends the loop', async () => {
    const controller = new AbortController();
    const getStatus = jest.fn().mockImplementation(async () => {
      controller.abort();
      return running;
    });

    await expect(
      followKnowledgePurge({
        since: SINCE,
        start: async () => running,
        getStatus,
        signal: controller.signal,
        pollIntervalMs: 0,
      })
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(getStatus).toHaveBeenCalledTimes(1);
  });

  it('stops waiting once the deadline has passed instead of polling forever', async () => {
    const getStatus = jest.fn().mockResolvedValue(running);

    await expect(
      followKnowledgePurge({
        since: SINCE,
        start: async () => running,
        getStatus,
        pollIntervalMs: 5,
        timeoutMs: 1,
      })
    ).rejects.toThrow('Stopped waiting for the purge to finish');
    expect(getStatus).not.toHaveBeenCalled();
  });

  it('reports a vanished task as stopped at once, not as a transient failure', async () => {
    const notFound = Object.assign(new Error('Not Found'), {
      name: 'HttpFetchError',
      request: {},
      response: { status: 404 },
    });
    const getStatus = jest.fn().mockRejectedValue(notFound);

    await expect(
      followKnowledgePurge({
        since: SINCE,
        start: async () => running,
        getStatus,
        pollIntervalMs: 0,
      })
    ).rejects.toThrow('The purge stopped before it finished. Some knowledge may already');
    expect(getStatus).toHaveBeenCalledTimes(1);
  });
});
