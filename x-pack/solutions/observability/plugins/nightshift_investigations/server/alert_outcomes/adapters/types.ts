/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActionsClient } from '../../tools/sandbox_bash/agent_connectors';
import type {
  AlertOutcomeSource,
  AlertRef,
  CheckResult,
  IdentityProposal,
  ResolveResult,
} from '../types';

export interface AdapterContext {
  actionsClient: Pick<ActionsClient, 'get' | 'execute'>;
}

/** Deterministic, read-only access to one alert provider adapter. Adapters never call an LLM. */
export interface ProviderAdapter {
  /** Stable adapter id persisted on `AlertRef.adapter` (for example `elastic_v1`). */
  id: string;
  /** Alert source family this adapter serves (for example `elastic`). */
  source: AlertOutcomeSource;
  /** Must resolve exactly one alert instance that was active when the post arrived. */
  resolve(
    proposal: IdentityProposal,
    timing: { postReceivedAt: string },
    context: AdapterContext
  ): Promise<ResolveResult>;
  /**
   * Checks refs in as few source calls as possible, passing each group of results to `report` as
   * soon as its source call settles, so a slow or unresponsive source never holds back another.
   * Each ref is reported once, by its index in `refs`, so two refs naming the same alert through
   * different connectors keep their own results. Resolves once every report has resolved.
   */
  check(
    refs: AlertRef[],
    context: AdapterContext,
    now: number,
    report: (results: ReportedCheck[]) => Promise<void>
  ): Promise<void>;
}

export interface ReportedCheck {
  index: number;
  result: CheckResult;
}
