/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClient } from '@kbn/core/server';
import { TOKEN_USAGE_DATA_STREAM_NAME, type TokenUsageDocument } from '../token_usage';

const DEFAULT_CACHE_TTL_MS = 30_000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface TokenBudgetStatus {
  spaceId: string;
  budgetKey: string;
  limit: number;
  used: number;
  /** ISO timestamp of the next UTC midnight. */
  resetsAt: string;
  exceeded: boolean;
}

interface CachedUsage {
  spaceId: string;
  budgetKey: string;
  windowStart: string;
  expiresAt: number;
  used: Promise<number>;
}

export const getUtcDayWindow = (now: Date): { start: string; end: string } => {
  const startMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return {
    start: new Date(startMs).toISOString(),
    end: new Date(startMs + DAY_MS).toISOString(),
  };
};

/**
 * Reads today's token usage of a space and budget key from the token usage data stream. Totals are
 * cached briefly so that checking a budget does not query Elasticsearch on every LLM call. Usage
 * recorded on this Kibana node is added to the cached totals right away, so only calls in flight
 * and calls made on other nodes within the cache window can go over the limit.
 */
export class TokenBudgetService {
  private esClient?: ElasticsearchClient;
  private readonly cache = new Map<string, CachedUsage>();
  private readonly cacheTtlMs: number;
  private readonly now: () => Date;

  constructor({ cacheTtlMs = DEFAULT_CACHE_TTL_MS, now = () => new Date() } = {}) {
    this.cacheTtlMs = cacheTtlMs;
    this.now = now;
  }

  setEsClient(esClient: ElasticsearchClient) {
    this.esClient = esClient;
  }

  async getStatus({
    spaceId,
    budgetKey,
    limit,
  }: {
    spaceId: string;
    budgetKey: string;
    limit: number;
  }): Promise<TokenBudgetStatus> {
    const { start, end } = getUtcDayWindow(this.now());
    const used = await this.getUsedTokens({ spaceId, budgetKey, windowStart: start });
    return { spaceId, budgetKey, limit, used, resetsAt: end, exceeded: used >= limit };
  }

  /** Adds a token usage document written on this node to the cached totals it counts toward. */
  recordUsage(document: TokenUsageDocument) {
    const { start } = getUtcDayWindow(new Date(document['@timestamp']));
    const {
      inference: { space_id: spaceId, feature_id: featureId, parent_feature_id: parentFeatureId },
      token_usage: { total_tokens: totalTokens },
    } = document;
    for (const entry of this.cache.values()) {
      if (
        entry.spaceId === spaceId &&
        entry.windowStart === start &&
        (entry.budgetKey === featureId || entry.budgetKey === parentFeatureId)
      ) {
        const updated = entry.used.then((used) => used + totalTokens);
        // a failed query is reported to whoever awaits it, not as an unhandled rejection
        updated.catch(() => {});
        entry.used = updated;
      }
    }
  }

  private getUsedTokens({
    spaceId,
    budgetKey,
    windowStart,
  }: {
    spaceId: string;
    budgetKey: string;
    windowStart: string;
  }): Promise<number> {
    const cacheKey = JSON.stringify([spaceId, budgetKey, windowStart]);
    const nowMs = this.now().getTime();
    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > nowMs) {
      return cached.used;
    }

    this.pruneExpired(nowMs);
    const used = this.queryUsedTokens({ spaceId, budgetKey, windowStart });
    const entry: CachedUsage = {
      spaceId,
      budgetKey,
      windowStart,
      expiresAt: nowMs + this.cacheTtlMs,
      used,
    };
    this.cache.set(cacheKey, entry);
    used.catch(() => {
      if (this.cache.get(cacheKey) === entry) {
        this.cache.delete(cacheKey);
      }
    });
    return entry.used;
  }

  private pruneExpired(nowMs: number) {
    for (const [key, { expiresAt }] of this.cache) {
      if (expiresAt <= nowMs) {
        this.cache.delete(key);
      }
    }
  }

  private async queryUsedTokens({
    spaceId,
    budgetKey,
    windowStart,
  }: {
    spaceId: string;
    budgetKey: string;
    windowStart: string;
  }): Promise<number> {
    if (!this.esClient) {
      throw new Error('Elasticsearch client not initialized');
    }
    const response = await this.esClient.search<
      never,
      { used_tokens: estypes.AggregationsSumAggregate }
    >({
      index: TOKEN_USAGE_DATA_STREAM_NAME,
      ignore_unavailable: true,
      size: 0,
      track_total_hits: false,
      query: {
        bool: {
          filter: [
            { term: { 'inference.space_id': spaceId } },
            { range: { '@timestamp': { gte: windowStart } } },
            {
              bool: {
                should: [
                  { term: { 'inference.parent_feature_id': budgetKey } },
                  { term: { 'inference.feature_id': budgetKey } },
                ],
                minimum_should_match: 1,
              },
            },
          ],
        },
      },
      aggs: {
        used_tokens: { sum: { field: 'token_usage.total_tokens' } },
      },
    });
    return response.aggregations?.used_tokens.value ?? 0;
  }
}
