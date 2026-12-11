/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getSpendPeriod,
  type AiIndexSpend,
  type PricingInfo,
  type SpaceSpendResponse,
  type SpendPeriod,
  type SpendTotals,
  type WorkflowSpend,
} from '../../common/spend';
import type { AiIndexService, AiIndexSpendTarget } from '../ai_indices/service';
import type { PriceCatalog, PriceSnapshot } from './pricing/price_catalog';
import { priceTokenUsage, toPriceKey } from './pricing/price_usage';
import type { SpendSource, UsageRecord } from './spend_sources/types';

export interface SpendServiceApi {
  getSpaceSpend: (spaceId: string) => Promise<SpaceSpendResponse>;
  getAiIndexSpend: (spaceId: string, aiIndexId: string) => Promise<AiIndexSpend>;
}

const DEFAULT_USAGE_CACHE_TTL_MS = 60_000;

const emptySpend = (): SpendTotals => ({
  tokens: { input_tokens: 0, output_tokens: 0, cached_tokens: 0 },
  cost_usd: 0,
  unpriced_tokens: 0,
});

const addUsage = (spend: SpendTotals, record: UsageRecord, prices: PriceSnapshot | undefined) => {
  spend.tokens.input_tokens += record.inputTokens;
  spend.tokens.output_tokens += record.outputTokens;
  spend.tokens.cached_tokens += record.cachedTokens;
  const priceKey = toPriceKey(record.connectorId);
  const price = priceKey ? prices?.prices.get(priceKey) : undefined;
  if (price) {
    spend.cost_usd += priceTokenUsage(record, price);
  } else {
    spend.unpriced_tokens += record.inputTokens + record.outputTokens;
  }
};

interface SpendAggregate {
  space: SpendTotals;
  byAiIndex: Map<string, SpendTotals>;
  byAiIndexWorkflow: Map<string, Map<string, SpendTotals>>;
}

interface SpaceSpend extends SpendAggregate {
  period: SpendPeriod;
  pricing: PricingInfo;
  prices: PriceSnapshot | undefined;
  targets: AiIndexSpendTarget[];
}

const aggregateUsage = (
  usage: UsageRecord[],
  targets: AiIndexSpendTarget[],
  prices: PriceSnapshot | undefined
): SpendAggregate => {
  const space = emptySpend();
  const byAiIndex = new Map<string, SpendTotals>();
  const byAiIndexWorkflow = new Map<string, Map<string, SpendTotals>>();
  const countsAs = new Map<string, string>(
    targets.flatMap(({ id, automations }) =>
      automations.flatMap(({ workflowId, countsAs: parent }) =>
        parent === undefined ? [] : [[`${id}|${workflowId}`, parent] as const]
      )
    )
  );
  for (const { workflowId: ownWorkflowId, ...rest } of usage) {
    const record = {
      ...rest,
      workflowId: countsAs.get(`${rest.aiIndexId}|${ownWorkflowId}`) ?? ownWorkflowId,
    };
    if (record.countsTowardSpace !== false) {
      addUsage(space, record, prices);
    }
    const indexSpend = byAiIndex.get(record.aiIndexId) ?? emptySpend();
    addUsage(indexSpend, record, prices);
    byAiIndex.set(record.aiIndexId, indexSpend);

    const workflows = byAiIndexWorkflow.get(record.aiIndexId) ?? new Map<string, SpendTotals>();
    const workflowSpend = workflows.get(record.workflowId) ?? emptySpend();
    addUsage(workflowSpend, record, prices);
    workflows.set(record.workflowId, workflowSpend);
    byAiIndexWorkflow.set(record.aiIndexId, workflows);
  }
  return { space, byAiIndex, byAiIndexWorkflow };
};

const toWorkflowSpends = (
  target: AiIndexSpendTarget,
  byWorkflow: Map<string, SpendTotals> | undefined
): WorkflowSpend[] => {
  const attached = new Set(
    target.automations
      .filter(({ removedAt }) => removedAt === undefined)
      .map(({ workflowId }) => workflowId)
  );
  return [...(byWorkflow ?? [])]
    .map(([workflowId, spend]) => ({
      workflow_id: workflowId,
      removed: !attached.has(workflowId),
      spend,
    }))
    .sort(
      (a, b) =>
        b.spend.cost_usd - a.spend.cost_usd ||
        b.spend.tokens.input_tokens +
          b.spend.tokens.output_tokens -
          (a.spend.tokens.input_tokens + a.spend.tokens.output_tokens) ||
        a.workflow_id.localeCompare(b.workflow_id)
    );
};

/**
 * Month-to-date AI spend of the automation workflows attached to AI indices, per space, per
 * AI index and per workflow. Usage is cached per space briefly, since every read aggregates the producers' ledgers.
 */
export class SpendService implements SpendServiceApi {
  private readonly usageCache = new Map<
    string,
    { expiresAtMs: number; usage: Promise<UsageRecord[]> }
  >();

  constructor(
    private readonly deps: {
      aiIndexService: Pick<AiIndexService, 'listSpendTargets' | 'getSpendTarget'>;
      priceCatalog: PriceCatalog;
      sources: readonly SpendSource[];
      getNow?: () => Date;
      usageCacheTtlMs?: number;
    }
  ) {}

  async getSpaceSpend(spaceId: string): Promise<SpaceSpendResponse> {
    const spend = await this.loadSpaceSpend(spaceId);
    return {
      period: spend.period,
      pricing: spend.pricing,
      space: spend.space,
      ai_indices: spend.targets.map(({ id }) => ({
        id,
        spend: spend.byAiIndex.get(id) ?? emptySpend(),
      })),
    };
  }

  async getAiIndexSpend(spaceId: string, aiIndexId: string): Promise<AiIndexSpend> {
    const spend = await this.loadSpaceSpend(spaceId);
    const covered = spend.targets.find(({ id }) => id === aiIndexId);
    const { target, byAiIndex, byAiIndexWorkflow } = covered
      ? { target: covered, ...spend }
      : await this.loadAiIndexSpend(spaceId, aiIndexId, spend);
    return {
      ai_index_id: aiIndexId,
      period: spend.period,
      pricing: spend.pricing,
      ai_index: byAiIndex.get(aiIndexId) ?? emptySpend(),
      workflows: toWorkflowSpends(target, byAiIndexWorkflow.get(aiIndexId)),
    };
  }

  /**
   * An AI index the space-wide read did not reach is resolved and attributed on its own.
   * Throws `AiIndexNotFoundError` when the space holds no such entry.
   */
  private async loadAiIndexSpend(
    spaceId: string,
    aiIndexId: string,
    spend: SpaceSpend
  ): Promise<SpendAggregate & { target: AiIndexSpendTarget }> {
    const target = await this.deps.aiIndexService.getSpendTarget(aiIndexId, spaceId);
    const usage = await this.loadUsage(spaceId, spend.period, [target]);
    return { target, ...aggregateUsage(usage, [target], spend.prices) };
  }

  private async loadSpaceSpend(spaceId: string): Promise<SpaceSpend> {
    const now = this.deps.getNow?.() ?? new Date();
    const period = getSpendPeriod(now);
    const targets = await this.deps.aiIndexService.listSpendTargets(spaceId);
    const [usage, prices] = await Promise.all([
      this.getUsage(spaceId, period, targets, now),
      this.deps.priceCatalog.getPrices(),
    ]);

    return {
      period,
      pricing: prices
        ? { source: 'elastic_price_catalog', fetched_at: prices.fetchedAt, stale: prices.stale }
        : { source: 'unavailable' },
      prices,
      targets,
      ...aggregateUsage(usage, targets, prices),
    };
  }

  private getUsage(
    spaceId: string,
    period: SpendPeriod,
    targets: AiIndexSpendTarget[],
    now: Date
  ): Promise<UsageRecord[]> {
    const cacheKey = `${spaceId}|${period.start}`;
    const cached = this.usageCache.get(cacheKey);
    if (cached && cached.expiresAtMs > now.getTime()) {
      return cached.usage;
    }

    for (const [key, entry] of this.usageCache) {
      if (entry.expiresAtMs <= now.getTime()) {
        this.usageCache.delete(key);
      }
    }

    const usage = this.loadUsage(spaceId, period, targets);
    this.usageCache.set(cacheKey, {
      expiresAtMs: now.getTime() + (this.deps.usageCacheTtlMs ?? DEFAULT_USAGE_CACHE_TTL_MS),
      usage,
    });
    usage.catch(() => this.usageCache.delete(cacheKey));
    return usage;
  }

  private async loadUsage(
    spaceId: string,
    period: SpendPeriod,
    targets: AiIndexSpendTarget[]
  ): Promise<UsageRecord[]> {
    const query = {
      spaceId,
      from: new Date(period.start),
      to: new Date(period.end),
      aiIndices: targets.map(({ id, automations }) => ({
        id,
        automations: automations.map(({ workflowId, attachedAt, removedAt }) => ({
          workflowId,
          ...(attachedAt !== undefined && { attachedAt: new Date(attachedAt) }),
          ...(removedAt !== undefined && { removedAt: new Date(removedAt) }),
        })),
      })),
    };
    const usage = await Promise.all(this.deps.sources.map((source) => source.getUsage(query)));
    return usage.flat();
  }
}
