/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AiIndexNotFoundError } from '../ai_indices/errors';
import type { AiIndexSpendTarget } from '../ai_indices/service';
import { SpendService } from './spend_service';
import type { PriceSnapshot } from './pricing/price_catalog';
import type { SpendSource, UsageRecord } from './spend_sources/types';

const HAIKU = '.anthropic-claude-4.5-haiku-chat_completion';
const NOW = new Date('2026-10-13T10:00:00.000Z');

const prices: PriceSnapshot = {
  prices: new Map([['anthropic-claude-4-5-haiku', { input: 1, output: 10 }]]),
  fetchedAt: NOW.toISOString(),
  stale: false,
};

const usage = (
  aiIndexId: string,
  usd: number,
  connectorId: string = HAIKU,
  workflowId: string = `wf-${aiIndexId}`
): UsageRecord => ({
  aiIndexId,
  workflowId,
  connectorId,
  inputTokens: usd * 1_000_000,
  outputTokens: 0,
  cachedTokens: 0,
});

const createService = ({
  targets = [],
  beyondTargets = [],
  records = [],
  pricesUnavailable = false,
  extraSources = [],
}: {
  targets?: AiIndexSpendTarget[];
  /** Registered in the space, but past the cap `listSpendTargets` reads. */
  beyondTargets?: AiIndexSpendTarget[];
  records?: UsageRecord[];
  pricesUnavailable?: boolean;
  extraSources?: SpendSource[];
}) => {
  const source: SpendSource = {
    id: 'workflow_executions',
    getUsage: jest.fn().mockResolvedValue(records),
  };
  const getSpendTarget = jest.fn().mockImplementation(async (aiIndexId: string) => {
    const found = [...targets, ...beyondTargets].find(({ id }) => id === aiIndexId);
    if (!found) {
      throw new AiIndexNotFoundError(aiIndexId);
    }
    return found;
  });
  const service = new SpendService({
    aiIndexService: { listSpendTargets: jest.fn().mockResolvedValue(targets), getSpendTarget },
    priceCatalog: {
      getPrices: jest.fn().mockResolvedValue(pricesUnavailable ? undefined : prices),
    },
    sources: [source, ...extraSources],
    getNow: () => NOW,
  });
  return { service, source, getSpendTarget };
};

const target = (id: string): AiIndexSpendTarget => ({
  id,
  automations: [{ workflowId: `wf-${id}` }],
});

describe('SpendService', () => {
  describe('getAiIndexSpend', () => {
    it('reports month-to-date spend for the index', async () => {
      const { service, source } = createService({
        targets: [target('tickets'), target('docs')],
        records: [usage('tickets', 5), usage('docs', 36)],
      });

      const spend = await service.getAiIndexSpend('default', 'tickets');

      expect(spend.period).toEqual({
        start: '2026-10-01T00:00:00.000Z',
        end: '2026-11-01T00:00:00.000Z',
      });
      expect(spend.ai_index.cost_usd).toBe(5);
      expect(spend).not.toHaveProperty('space');
      expect(source.getUsage).toHaveBeenCalledWith({
        spaceId: 'default',
        from: new Date('2026-10-01T00:00:00.000Z'),
        to: new Date('2026-11-01T00:00:00.000Z'),
        aiIndices: [target('tickets'), target('docs')],
      });
    });

    it('hands the attachment periods to the sources as dates', async () => {
      const { service, source } = createService({
        targets: [
          {
            id: 'tickets',
            automations: [
              { workflowId: 'wf-a', attachedAt: '2026-10-05T00:00:00.000Z' },
              {
                workflowId: 'wf-b',
                attachedAt: '2026-10-02T00:00:00.000Z',
                removedAt: '2026-10-09T00:00:00.000Z',
              },
              { workflowId: 'wf-c' },
            ],
          },
        ],
      });

      await service.getAiIndexSpend('default', 'tickets');

      expect(source.getUsage).toHaveBeenCalledWith(
        expect.objectContaining({
          aiIndices: [
            {
              id: 'tickets',
              automations: [
                { workflowId: 'wf-a', attachedAt: new Date('2026-10-05T00:00:00.000Z') },
                {
                  workflowId: 'wf-b',
                  attachedAt: new Date('2026-10-02T00:00:00.000Z'),
                  removedAt: new Date('2026-10-09T00:00:00.000Z'),
                },
                { workflowId: 'wf-c' },
              ],
            },
          ],
        })
      );
    });

    it('rejects an AI index that does not exist in the space', async () => {
      const { service } = createService({ targets: [target('tickets')] });

      await expect(service.getAiIndexSpend('default', 'missing')).rejects.toBeInstanceOf(
        AiIndexNotFoundError
      );
    });

    it('reports an AI index the space-wide read did not reach', async () => {
      const { service, source } = createService({
        targets: [target('tickets')],
        beyondTargets: [target('zulu')],
        records: [usage('zulu', 7)],
      });

      const spend = await service.getAiIndexSpend('default', 'zulu');

      expect(spend.ai_index.cost_usd).toBe(7);
      expect(spend.workflows.map(({ workflow_id: id }) => id)).toEqual(['wf-zulu']);
      expect(source.getUsage).toHaveBeenLastCalledWith(
        expect.objectContaining({
          aiIndices: [{ id: 'zulu', automations: [{ workflowId: 'wf-zulu' }] }],
        })
      );
    });

    it('reuses the space-wide read when it already covers the AI index', async () => {
      const { service, getSpendTarget } = createService({
        targets: [target('tickets')],
      });

      await service.getAiIndexSpend('default', 'tickets');

      expect(getSpendTarget).not.toHaveBeenCalled();
    });

    it('reports zero spend for an AI index without usage', async () => {
      const { service } = createService({
        targets: [target('tickets')],
        records: [usage('docs', 4)],
      });

      const spend = await service.getAiIndexSpend('default', 'tickets');

      expect(spend.ai_index).toEqual({
        tokens: { input_tokens: 0, output_tokens: 0, cached_tokens: 0 },
        cost_usd: 0,
        unpriced_tokens: 0,
      });
      expect(spend.workflows).toEqual([]);
    });

    it('counts unpriced tokens separately from cost', async () => {
      const { service } = createService({
        targets: [target('tickets')],
        records: [usage('tickets', 2), { ...usage('tickets', 3), connectorId: 'my-openai' }],
      });

      const { ai_index: aiIndex } = await service.getAiIndexSpend('default', 'tickets');

      expect(aiIndex).toEqual({
        tokens: { input_tokens: 5_000_000, output_tokens: 0, cached_tokens: 0 },
        cost_usd: 2,
        unpriced_tokens: 3_000_000,
      });
    });

    it('reports tokens only when no prices are available', async () => {
      const { service } = createService({
        targets: [target('tickets')],
        records: [usage('tickets', 2)],
        pricesUnavailable: true,
      });

      const spend = await service.getAiIndexSpend('default', 'tickets');

      expect(spend.pricing).toEqual({ source: 'unavailable' });
      expect(spend.ai_index).toMatchObject({ cost_usd: 0, unpriced_tokens: 2_000_000 });
    });
  });

  it('caches usage per space and period between reads', async () => {
    const { service, source } = createService({ targets: [target('tickets')] });

    await service.getSpaceSpend('default');
    await service.getAiIndexSpend('default', 'tickets');

    expect(source.getUsage).toHaveBeenCalledTimes(1);
  });

  it('fails instead of reporting zero spend when a source fails, and retries on the next read', async () => {
    const getUsage = jest
      .fn()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue([usage('tickets', 3)]);
    const { service } = createService({
      targets: [target('tickets')],
      extraSources: [{ id: 'flaky', getUsage }],
    });

    await expect(service.getSpaceSpend('default')).rejects.toThrow('boom');
    const spend = await service.getSpaceSpend('default');

    expect(spend.space.cost_usd).toBe(3);
  });

  describe('per-workflow breakdown', () => {
    it('reports one entry per workflow that adds up to the AI index totals', async () => {
      const { service } = createService({
        targets: [
          {
            id: 'tickets',
            automations: [{ workflowId: 'wf-a' }, { workflowId: 'wf-b' }],
          },
        ],
        records: [
          usage('tickets', 2, HAIKU, 'wf-a'),
          usage('tickets', 3, 'my-openai', 'wf-a'),
          usage('tickets', 7, HAIKU, 'wf-b'),
        ],
      });

      const { ai_index: aiIndex, workflows } = await service.getAiIndexSpend('default', 'tickets');

      expect(workflows.map(({ workflow_id: id }) => id)).toEqual(['wf-b', 'wf-a']);
      expect(workflows.find(({ workflow_id: id }) => id === 'wf-a')?.spend).toEqual({
        tokens: { input_tokens: 5_000_000, output_tokens: 0, cached_tokens: 0 },
        cost_usd: 2,
        unpriced_tokens: 3_000_000,
      });
      const sum = (pick: (spend: typeof aiIndex) => number) =>
        workflows.reduce((total, { spend }) => total + pick(spend), 0);
      expect(sum((spend) => spend.cost_usd)).toBe(aiIndex.cost_usd);
      expect(sum((spend) => spend.unpriced_tokens)).toBe(aiIndex.unpriced_tokens);
      expect(sum((spend) => spend.tokens.input_tokens)).toBe(aiIndex.tokens.input_tokens);
    });

    it('only lists the workflows of the requested AI index', async () => {
      const { service } = createService({
        targets: [target('tickets'), target('docs')],
        records: [usage('tickets', 2), usage('docs', 9)],
      });

      const { workflows } = await service.getAiIndexSpend('default', 'tickets');

      expect(workflows.map(({ workflow_id: id }) => id)).toEqual(['wf-tickets']);
    });

    it('counts a workflow shared by two AI indices in full on each', async () => {
      const shared = (id: string) => ({ id, automations: [{ workflowId: 'wf-shared' }] });
      const { service } = createService({
        targets: [shared('tickets'), shared('docs')],
        records: [usage('tickets', 4, HAIKU, 'wf-shared'), usage('docs', 4, HAIKU, 'wf-shared')],
      });

      const tickets = await service.getAiIndexSpend('default', 'tickets');
      const docs = await service.getAiIndexSpend('default', 'docs');

      expect(tickets.ai_index.cost_usd).toBe(4);
      expect(docs.ai_index.cost_usd).toBe(4);
    });

    it('counts the usage of a shared workflow once in the space total', async () => {
      const shared = (id: string) => ({ id, automations: [{ workflowId: 'wf-shared' }] });
      const { service } = createService({
        targets: [shared('tickets'), shared('docs')],
        records: [
          usage('tickets', 4, HAIKU, 'wf-shared'),
          { ...usage('docs', 4, HAIKU, 'wf-shared'), countsTowardSpace: false },
        ],
      });

      const space = await service.getSpaceSpend('default');

      expect(space.space.cost_usd).toBe(4);
      expect(space.ai_indices.map(({ spend }) => spend.cost_usd)).toEqual([4, 4]);
    });

    it('reports a row for the dreaming workflow of a managed AI index, as an attached workflow', async () => {
      const workflowId = 'system-context-engine-dreaming-abc';
      const { service } = createService({
        targets: [{ id: 'managed', automations: [{ workflowId }] }],
        records: [usage('managed', 2, HAIKU, workflowId)],
      });

      const { ai_index: aiIndex, workflows } = await service.getAiIndexSpend('default', 'managed');

      expect(workflows).toEqual([
        expect.objectContaining({ workflow_id: workflowId, removed: false }),
      ]);
      expect(aiIndex.cost_usd).toBe(2);
    });

    it('counts the usage of a workflow that runs on behalf of another toward the other', async () => {
      const { service } = createService({
        targets: [
          {
            id: 'a',
            automations: [{ workflowId: 'parent' }, { workflowId: 'batch', countsAs: 'parent' }],
          },
        ],
        records: [usage('a', 1, HAIKU, 'parent'), usage('a', 2, HAIKU, 'batch')],
      });

      const { ai_index: aiIndex, workflows } = await service.getAiIndexSpend('default', 'a');

      expect(workflows).toEqual([
        expect.objectContaining({ workflow_id: 'parent', removed: false }),
      ]);
      expect(workflows[0].spend.cost_usd).toBe(3);
      expect(aiIndex.cost_usd).toBe(3);
    });

    it('flags a workflow that is no longer attached, and not one that was re-attached', async () => {
      const { service } = createService({
        targets: [
          {
            id: 'tickets',
            automations: [
              {
                workflowId: 'wf-gone',
                attachedAt: '2026-10-01T00:00:00.000Z',
                removedAt: '2026-10-05T00:00:00.000Z',
              },
              {
                workflowId: 'wf-back',
                attachedAt: '2026-10-01T00:00:00.000Z',
                removedAt: '2026-10-05T00:00:00.000Z',
              },
              { workflowId: 'wf-back', attachedAt: '2026-10-08T00:00:00.000Z' },
            ],
          },
        ],
        records: [usage('tickets', 5, HAIKU, 'wf-gone'), usage('tickets', 1, HAIKU, 'wf-back')],
      });

      const { workflows } = await service.getAiIndexSpend('default', 'tickets');

      expect(workflows.map(({ workflow_id: id, removed }) => [id, removed])).toEqual([
        ['wf-gone', true],
        ['wf-back', false],
      ]);
    });
  });

  it('covers only the new window after the month boundary', async () => {
    let now = new Date('2026-12-31T23:59:00.000Z');
    const getUsage = jest.fn().mockResolvedValue([]);
    const service = new SpendService({
      aiIndexService: { listSpendTargets: jest.fn().mockResolvedValue([target('tickets')]) },
      priceCatalog: { getPrices: jest.fn().mockResolvedValue(prices) },
      sources: [{ id: 'workflow_executions', getUsage }],
      getNow: () => now,
    });

    await service.getAiIndexSpend('default', 'tickets');
    now = new Date('2027-01-01T00:01:00.000Z');
    const spend = await service.getAiIndexSpend('default', 'tickets');

    expect(getUsage).toHaveBeenCalledTimes(2);
    expect(getUsage.mock.calls[0][0]).toMatchObject({
      from: new Date('2026-12-01T00:00:00.000Z'),
      to: new Date('2027-01-01T00:00:00.000Z'),
    });
    expect(getUsage.mock.calls[1][0]).toMatchObject({
      from: new Date('2027-01-01T00:00:00.000Z'),
      to: new Date('2027-02-01T00:00:00.000Z'),
    });
    expect(spend.period).toEqual({
      start: '2027-01-01T00:00:00.000Z',
      end: '2027-02-01T00:00:00.000Z',
    });
  });

  it('lists every AI index of the space with its spend', async () => {
    const { service } = createService({
      targets: [target('tickets'), target('docs')],
      records: [usage('tickets', 2)],
    });

    const spend = await service.getSpaceSpend('default');

    expect(spend.ai_indices.map(({ id }) => id)).toEqual(['tickets', 'docs']);
    expect(spend.ai_indices[0].spend.cost_usd).toBe(2);
    expect(spend.ai_indices[1].spend.cost_usd).toBe(0);
  });
});
