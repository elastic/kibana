/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TokenUsage } from '../pricing/price_usage';

/** Token usage attributed to one AI index, one workflow and one connector over the queried period. */
export interface UsageRecord extends TokenUsage {
  aiIndexId: string;
  workflowId: string;
  /** Unset when the producer did not report which connector it called. */
  connectorId?: string;
  /**
   * False on the copies of one usage that a source attributes to further AI indices, so that
   * summing every record for the space counts that usage once. Defaults to true.
   */
  countsTowardSpace?: boolean;
}

export interface SpendSourceQuery {
  spaceId: string;
  /** Inclusive. */
  from: Date;
  /** Exclusive. */
  to: Date;
  /**
   * The space's AI indices with the periods their workflows were attached. Runs only count
   * inside a period; a missing `attachedAt` starts it at `from` and a missing `removedAt`
   * ends it at `to`. A workflow attached to several AI indices counts on each.
   */
  aiIndices: ReadonlyArray<{
    id: string;
    automations: ReadonlyArray<{ workflowId: string; attachedAt?: Date; removedAt?: Date }>;
  }>;
}

/**
 * Reports how many tokens one kind of work spent, per AI index, workflow and connector. Sources read
 * the ledger their producer already keeps (workflow executions) rather than a dedicated
 * spend index.
 */
export interface SpendSource {
  id: string;
  getUsage: (query: SpendSourceQuery) => Promise<UsageRecord[]>;
}
