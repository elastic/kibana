/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KbnClient, ScoutLogger } from '@kbn/scout';
import { measurePerformanceAsync } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import type {
  ListPolicyExecutionHistoryResponse,
  PolicyExecutionOutcome,
} from '@kbn/alerting-v2-schemas';
import { COMMON_HEADERS, POLL_INTERVAL_MS, POLL_TIMEOUT_MS } from '../constants';
import { getListExecutionHistoryUrl } from '../urls';

export interface WaitForPolicyExecutionParams {
  policyId: string;
  ruleId: string;
  outcome: PolicyExecutionOutcome;
}

/**
 * Test-time client for the action policy execution history API.
 */
export interface ExecutionHistoryApiService {
  /** Polls the list API until it returns an execution of `policyId` for `ruleId` with `outcome`. */
  waitForPolicyExecution: (params: WaitForPolicyExecutionParams) => Promise<void>;
}

export const getExecutionHistoryApiService = ({
  log,
  kbnClient,
}: {
  log: ScoutLogger;
  kbnClient: KbnClient;
}): ExecutionHistoryApiService => ({
  waitForPolicyExecution: ({ policyId, ruleId, outcome }) =>
    measurePerformanceAsync(log, 'executionHistory.waitForPolicyExecution', async () => {
      const hasExecution = async (): Promise<boolean> => {
        const response = await kbnClient.request<ListPolicyExecutionHistoryResponse>({
          method: 'GET',
          path: getListExecutionHistoryUrl({
            rule_ids: [ruleId],
            outcomes: [outcome],
            per_page: 100,
          }),
          headers: COMMON_HEADERS,
          retries: 0,
        });
        return response.data.items.some(
          (item) => item.policy.id === policyId && item.rules.some(({ id }) => id === ruleId)
        );
      };

      await expect
        .poll(hasExecution, { timeout: POLL_TIMEOUT_MS, intervals: [POLL_INTERVAL_MS] })
        .toBe(true);
    }),
});
