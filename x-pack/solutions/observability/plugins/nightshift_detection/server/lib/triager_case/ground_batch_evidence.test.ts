/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { summarizeLogs } from '../grounding/summarize/summarize_logs';
import type { SummaryOutcome } from '../grounding/types';
import { groundBatchEvidence } from './ground_batch_evidence';
import type { GroundingCase } from './ground_batch_evidence';

jest.mock('../grounding/summarize/summarize_logs');

const HISTORY_TIMEOUT_MS = 15_000;
const BATCH_TIMEOUT_MS = 20_000;
const TIME_RANGE =
  'WHERE @timestamp >= "2026-12-01T10:00:00.000Z" AND @timestamp < "2026-12-01T10:30:00.000Z"';

const caseOf = (id: string): GroundingCase => ({
  detection_id: id,
  case: {
    evidence: [
      {
        id: 'E1',
        query: `FROM logs-* | WHERE service.name == "service-${id}" | ${TIME_RANGE} | KEEP @timestamp, message`,
      },
    ],
  },
});

const ground = (cases: GroundingCase[], verify?: () => Promise<void>) =>
  groundBatchEvidence({
    cases,
    esClient: elasticsearchServiceMock.createElasticsearchClient(),
    logger: loggingSystemMock.createLogger(),
    verify,
  });

const timedOutHistory: SummaryOutcome = {
  status: 'empty',
  history: { not_measured: true, reason: 'timed_out' },
};

describe('groundBatchEvidence', () => {
  beforeEach(() => {
    jest.mocked(summarizeLogs).mockReset();
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('does not start any reads after a slow verification exceeds the deadline', async () => {
    const verification = new Promise<void>((resolve) => setTimeout(resolve, 21_000));
    const pending = ground([caseOf('a')], () => verification);
    const rejected = expect(pending).rejects.toThrow(/verification timed out/);

    await jest.advanceTimersByTimeAsync(21_000);
    await rejected;

    expect(summarizeLogs).not.toHaveBeenCalled();
  });

  it('aborts slow reads, preserves finished results and skips queued work at the deadline', async () => {
    const batch = ['a', 'b', 'c', 'd'].map(caseOf);
    const read = jest
      .mocked(summarizeLogs)
      .mockResolvedValueOnce({ status: 'empty' })
      .mockImplementation(() => new Promise(() => {}));

    const pending = ground(batch);
    await jest.advanceTimersByTimeAsync(BATCH_TIMEOUT_MS);
    const results = await pending;

    expect(read).toHaveBeenCalledTimes(3);
    expect(read.mock.calls[1][0].abortSignal?.aborted).toBe(true);
    expect(results.get(batch[0].case.evidence[0])).toEqual({ status: 'empty' });
    for (const entry of batch.slice(1)) {
      expect(results.get(entry.case.evidence[0])).toMatchObject({
        status: 'error',
        reason: expect.stringMatching(/timed out/),
      });
    }
  });

  it('lets a slow history finish as timed out before the batch deadline', async () => {
    const entry = caseOf('a');
    jest.mocked(summarizeLogs).mockImplementation(
      ({ historyAbortSignal }) =>
        new Promise((resolve) => {
          historyAbortSignal?.addEventListener('abort', () => resolve(timedOutHistory));
        })
    );

    const pending = ground([entry]);
    await jest.advanceTimersByTimeAsync(HISTORY_TIMEOUT_MS);

    expect((await pending).get(entry.case.evidence[0])).toMatchObject(timedOutHistory);
  });

  it('stops the history of an item that starts late before the batch deadline', async () => {
    const batch = ['a', 'b', 'c'].map(caseOf);
    let calls = 0;
    jest.mocked(summarizeLogs).mockImplementation(({ historyAbortSignal }) => {
      calls++;
      // The first two items finish at 16s, so the third starts with under the margin left.
      if (calls <= 2) {
        return new Promise((resolve) => setTimeout(() => resolve({ status: 'empty' }), 16_000));
      }
      return new Promise((resolve) => {
        historyAbortSignal?.addEventListener('abort', () => resolve(timedOutHistory));
      });
    });

    const pending = ground(batch);
    await jest.advanceTimersByTimeAsync(16_000);
    // The third item starts past the margin (15s), so its zero-length history timer fires on the
    // next tick, well before the batch deadline at 20s.
    await jest.advanceTimersByTimeAsync(1);
    const results = await pending;

    expect(results.get(batch[2].case.evidence[0])).toMatchObject(timedOutHistory);
  });

  it('starts the history deadline when an item starts, not when the batch does', async () => {
    const batch = ['a', 'b', 'c', 'd', 'e'].map(caseOf);
    const startedAborted: boolean[] = [];
    jest.mocked(summarizeLogs).mockImplementation(({ historyAbortSignal }) => {
      startedAborted.push(Boolean(historyAbortSignal?.aborted));
      // The first two items hold both slots until their history gives up.
      if (startedAborted.length <= 2) {
        return new Promise((resolve) => {
          historyAbortSignal?.addEventListener('abort', () => resolve(timedOutHistory));
        });
      }
      return Promise.resolve({ status: 'empty' });
    });

    const pending = ground(batch);
    await jest.advanceTimersByTimeAsync(HISTORY_TIMEOUT_MS);
    const results = await pending;

    expect(startedAborted).toEqual([false, false, false, false, false]);
    expect(results.get(batch[2].case.evidence[0])).toEqual({ status: 'empty' });
    expect(results.get(batch[4].case.evidence[0])).toEqual({ status: 'empty' });
  });

  it('limits concurrent summaries and keeps independent results after a failure', async () => {
    let active = 0;
    let peak = 0;
    const read = jest.mocked(summarizeLogs).mockImplementation(async ({ scope }) => {
      active++;
      peak = Math.max(active, peak);
      await Promise.resolve();
      active--;
      if (scope.origin.type === 'evidence' && scope.origin.detection_id === '0') {
        throw new Error('unavailable');
      }
      return { status: 'empty', partial: true };
    });
    const batch = ['0', '1', '2', '3'].map(caseOf);

    const summaries = await ground(batch);

    expect(read).toHaveBeenCalledTimes(4);
    expect(peak).toBe(2);
    expect(summaries.size).toBe(4);
    expect(summaries.get(batch[0].case.evidence[0])).toMatchObject({ status: 'error' });
    expect(summaries.get(batch[3].case.evidence[0])).toEqual({ status: 'empty', partial: true });
  });
});
