/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MetricDefinition } from '@kbn/significant-events-schema';
import type { KibanaRequest } from '@kbn/core/server';
import type { MetricsProposal, RejectedProposal } from './proposals';
import { MetricsOnboardingBudgetError } from './budget_error';

export { MetricsOnboardingBudgetError };

export interface MetricsOnboardingBudgetLimits {
  maxToolCalls: number;
  maxQueryMs: number;
  maxProposals: number;
}

export const DEFAULT_METRICS_ONBOARDING_BUDGET: MetricsOnboardingBudgetLimits = {
  maxToolCalls: 40,
  maxQueryMs: 180_000,
  maxProposals: 25,
};

export const QUERY_TIMEOUT_MS = 30_000;
export const QUERY_ROW_LIMIT = 200;

/** Tracks tool calls and query time for one agent run. */
export class MetricsOnboardingBudget {
  private toolCalls = 0;
  private queryMs = 0;
  readonly toolDurations = new Map<string, number>();
  /** The last accepted submission of this run. */
  submission?: { proposals: MetricsProposal[]; rejected: RejectedProposal[] };
  /** Every submission of this run: what was accepted (by whom the query was written) and why the rest was rejected. */
  readonly submissions: Array<{
    accepted: Array<{ metric: string; built_by: MetricsProposal['built_by'] }>;
    rejected: RejectedProposal[];
  }> = [];
  /** Upper time bound for every onboarding read; now when unset (F6, time-pinned runs). */
  asOf?: string;
  /** Which arm runs (F9): catalog and agent; the agent alone with no catalog coverage; or generic tools only. */
  mode: 'both' | 'agent_only' | 'generic_tools' = 'both';
  /** The last result of propose_definitions: agent-made definitions that passed every check. */
  agentDefinitions?: {
    accepted: MetricDefinition[];
    rejected: Array<{ signal: string; field: string; reason: string }>;
  };
  /** Results reused across tool calls in one run, such as the dry-run type KIs. */
  readonly cache = new Map<string, Promise<unknown>>();

  constructor(
    public readonly limits: MetricsOnboardingBudgetLimits,
    public readonly sourceId?: string,
    /** The only sources whose log KIs this run may read. */
    public readonly logSourceIds: readonly string[] = []
  ) {}

  cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const existing = this.cache.get(key);
    if (existing) {
      return existing as Promise<T>;
    }
    const loading = load();
    this.cache.set(key, loading);
    // A failed load is retried on the next call.
    loading.catch(() => this.cache.delete(key));
    return loading;
  }

  startToolCall(toolId: string): void {
    if (this.toolCalls >= this.limits.maxToolCalls) {
      throw new MetricsOnboardingBudgetError(
        `Tool call budget of ${this.limits.maxToolCalls} is spent; ${toolId} did not run. Submit proposals now.`
      );
    }
    this.toolCalls++;
  }

  remainingQueryMs(): number {
    return Math.max(0, this.limits.maxQueryMs - this.queryMs);
  }

  recordQueryMs(ms: number): void {
    this.queryMs += ms;
  }

  snapshot(): { tool_calls: number; query_ms: number } & MetricsOnboardingBudgetLimits {
    return { tool_calls: this.toolCalls, query_ms: this.queryMs, ...this.limits };
  }
}

// The route and the tools share the request object, so the run's budget hangs off it.
const budgets = new WeakMap<KibanaRequest, MetricsOnboardingBudget>();

export const createRunBudget = (
  request: KibanaRequest,
  limits: MetricsOnboardingBudgetLimits,
  sourceId?: string,
  logSourceIds: readonly string[] = []
): MetricsOnboardingBudget => {
  const budget = new MetricsOnboardingBudget(limits, sourceId, logSourceIds);
  budgets.set(request, budget);
  return budget;
};

export const getRunBudget = (request: KibanaRequest): MetricsOnboardingBudget => {
  const existing = budgets.get(request);
  if (existing) {
    return existing;
  }
  return createRunBudget(request, DEFAULT_METRICS_ONBOARDING_BUDGET);
};
