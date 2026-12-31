/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { z, lazySchema } from '@kbn/zod/v4';
import { type AgentName, environmentSchema } from '@kbn/apm-types';
import type { TRANSACTION_NAME, SERVICE_NAME } from '@kbn/apm-types';
import { defineRoute } from '../types';
import {
  kuerySchema,
  rangeSchema,
  probabilitySchema,
  selectionSchema,
} from '../../default_api_types';

export type BucketKey = Record<typeof TRANSACTION_NAME | typeof SERVICE_NAME, string>;

export interface TopTracesPrimaryStatsResponse {
  items: Array<{
    key: BucketKey;
    serviceName: string;
    transactionName: string;
    averageResponseTime: number | null;
    transactionsPerMinute: number;
    transactionType: string;
    impact: number;
    agentName: AgentName;
  }>;
  /**
   * With a duration selection over pre-aggregated metrics, the latency and the impact of a
   * group are estimated from its duration histogram. Absent when they are exact.
   */
  isLatencyEstimated?: boolean;
  /**
   * With a duration selection, the groups are read a bounded number of pages at a time, over
   * metrics or events: set when groups of the selection are missing from `items`. Absent when
   * it is complete, and without a duration selection.
   */
  isTruncated?: boolean;
}

export const tracesRoute = defineRoute<TopTracesPrimaryStatsResponse>()({
  endpoint: 'GET /internal/apm/traces',
  params: lazySchema(() =>
    z.object({
      query: environmentSchema
        .merge(kuerySchema)
        .merge(rangeSchema)
        .merge(probabilitySchema)
        .merge(selectionSchema),
    })
  ),
});
