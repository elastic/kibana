/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataStreamsStart } from '@kbn/core-data-streams-server';
import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { createRunSummary } from './create_run_summary';
import { RunSummaryStore } from './run_summary_store';

const SUMMARY = createRunSummary({
  runId: 'run-1',
  spaceId: 'default',
  startedAt: 0,
  endedAt: 100,
  result: { run_id: 'run-1', status: 'busy', strategies: [] },
  isAborted: false,
});

describe('RunSummaryStore', () => {
  describe('write', () => {
    // Every tick takes this path on a cluster that lacks the kibana_system grant.
    it('logs and drops the summary when the stream cannot be written, without throwing', async () => {
      const logger = loggingSystemMock.createLogger();
      const store = new RunSummaryStore(
        {
          initializeClient: async () => {
            throw new Error('security_exception: unauthorized for user [kibana_system]');
          },
        },
        elasticsearchServiceMock.createElasticsearchClient(),
        logger
      );

      await expect(store.write(SUMMARY)).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalledWith(
        'Could not store the summary of run [run-1] in space [default]: security_exception: unauthorized for user [kibana_system]'
      );
    });

    // Core retries its setup without end while the cluster is busy, and a tick awaits this write
    // before it answers.
    it('gives up on a write that never settles, so the tick ends anyway', async () => {
      jest.useFakeTimers();
      try {
        const logger = loggingSystemMock.createLogger();
        const store = new RunSummaryStore(
          { initializeClient: () => new Promise(() => {}) },
          elasticsearchServiceMock.createElasticsearchClient(),
          logger
        );

        const written = store.write(SUMMARY);
        await jest.advanceTimersByTimeAsync(10_000);

        await expect(written).resolves.toBeUndefined();
        expect(logger.warn).toHaveBeenCalledWith(
          'Gave up storing the summary of run [run-1] in space [default] after 10000ms'
        );
      } finally {
        jest.useRealTimers();
      }
    });

    it('drops a summary whose setup comes back after its deadline', async () => {
      jest.useFakeTimers();
      try {
        const create = jest.fn().mockResolvedValue({ errors: false, items: [] });
        const store = new RunSummaryStore(
          {
            initializeClient: jest.fn(
              () => new Promise((resolve) => setTimeout(() => resolve({ create }), 15_000))
            ) as unknown as DataStreamsStart['initializeClient'],
          },
          elasticsearchServiceMock.createElasticsearchClient(),
          loggingSystemMock.createLogger()
        );

        const written = store.write(SUMMARY);
        await jest.advanceTimersByTimeAsync(15_000);
        await written;

        expect(create).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });
  });
});
