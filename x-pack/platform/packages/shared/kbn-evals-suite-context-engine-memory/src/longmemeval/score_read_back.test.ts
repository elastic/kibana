/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PersistedScoreLike } from './run_checks';
import { readBackScores } from './score_read_back';

const score = (id: string): PersistedScoreLike => ({
  example: { id },
  evaluator: { name: 'accuracy', score: 1 },
});

describe('readBackScores', () => {
  const sleep = jest.fn().mockResolvedValue(undefined);

  beforeEach(() => jest.clearAllMocks());

  it('returns at once when the scores are all there', async () => {
    const read = jest.fn().mockResolvedValue([score('a')]);

    const scores = await readBackScores({ read, isComplete: ({ length }) => length === 1, sleep });

    expect(scores).toHaveLength(1);
    expect(read).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('reads again, waiting between reads, until the scores are all there', async () => {
    const read = jest
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([score('a')])
      .mockResolvedValueOnce([score('a'), score('b')]);

    const scores = await readBackScores({
      read,
      isComplete: ({ length }) => length === 2,
      intervalMs: 123,
      sleep,
    });

    expect(scores).toHaveLength(2);
    expect(read).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(123);
  });

  it('gives back the last read when the scores never all show up, without a needless last wait', async () => {
    const read = jest.fn().mockResolvedValue([score('a')]);

    const scores = await readBackScores({
      read,
      isComplete: () => false,
      attempts: 3,
      sleep,
    });

    expect(scores).toHaveLength(1);
    expect(read).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });
});
