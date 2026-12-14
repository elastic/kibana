/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import type { AiIndexSpend, SpendTotals } from '../../common/spend';
import { authorizeWorkflowSpend } from './authorize_workflow_spend';

const totals = (cost: number, unpriced = 0): SpendTotals => ({
  cost_usd: cost,
  unpriced_tokens: unpriced,
  tokens: { input_tokens: cost * 10, output_tokens: cost, cached_tokens: 1 },
});

const spend = (ids: string[]): AiIndexSpend => ({
  ai_index_id: 'tickets',
  period: { start: '2026-10-01T00:00:00.000Z', end: '2026-11-01T00:00:00.000Z' },
  pricing: { source: 'elastic_price_catalog' },
  ai_index: totals(0),
  workflows: ids.map((id, i) => ({ workflow_id: id, removed: false, spend: totals(i + 1, i) })),
});

describe('authorizeWorkflowSpend', () => {
  const logger = loggerMock.create();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('keeps readable workflows and folds the others so the rows still add up', async () => {
    const result = await authorizeWorkflowSpend(
      spend(['a', 'b', 'c']),
      async () => new Map([['b', undefined]]),
      logger
    );

    expect(result.workflows.map(({ workflow_id: id }) => id)).toEqual(['b']);
    expect(result.other_workflows).toEqual({
      count: 2,
      spend: {
        tokens: { input_tokens: 40, output_tokens: 4, cached_tokens: 2 },
        cost_usd: 4,
        unpriced_tokens: 2,
      },
    });
  });

  it('keeps the name the lookup returns on the entry', async () => {
    const result = await authorizeWorkflowSpend(
      spend(['a', 'b']),
      async () => new Map([['a', 'Alpha']]),
      logger
    );

    expect(result.workflows).toEqual([
      expect.objectContaining({ workflow_id: 'a', workflow_name: 'Alpha' }),
    ]);
    expect(result.workflows[0].workflow_id).toBe('a');
  });

  it('reports no other workflows when all are readable', async () => {
    const result = await authorizeWorkflowSpend(
      spend(['a', 'b']),
      async (ids) => new Map(ids.map((id) => [id, undefined])),
      logger
    );

    expect(result.workflows).toHaveLength(2);
    expect(result).not.toHaveProperty('other_workflows');
  });

  it('looks the workflows up once and counts a failed lookup as not readable', async () => {
    const lookup = jest.fn().mockRejectedValue(new Error('boom'));
    const result = await authorizeWorkflowSpend(spend(['a', 'b']), lookup, logger);

    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenCalledWith(['a', 'b']);

    expect(result.workflows).toEqual([]);
    expect(result.other_workflows?.count).toBe(2);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('boom'));
  });
});
