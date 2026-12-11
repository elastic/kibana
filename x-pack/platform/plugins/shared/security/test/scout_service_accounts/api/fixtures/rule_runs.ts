/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KbnClient } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

// How long to wait for Task Manager to accept a run request, and then for that run to finish.
const RUN_SOON_TIMEOUT_MS = 30_000;
const RULE_RUN_TIMEOUT_MS = 120_000;
/** A test's timeout for each rule run it waits for, with room for the test's other steps. */
export const RULE_RUN_TEST_TIMEOUT_MS = RUN_SOON_TIMEOUT_MS + RULE_RUN_TIMEOUT_MS + 30_000;

export interface RuleRun {
  status: string;
  num_active_alerts: number;
}

/**
 * Runs the rule now and returns its first successful run.
 *
 * `_run_soon` answers 204 when it schedules the run, and 200 with a message when it doesn't: for
 * example while the run that started when the rule was created is still finishing, or when its
 * update conflicts with Task Manager's. That run can log its result before the run is requested,
 * so this asks again until Task Manager accepts, instead of waiting for a run that never comes.
 */
export const runRule = async (kbnClient: KbnClient, ruleId: string): Promise<RuleRun> => {
  const dateStart = new Date().toISOString();
  await expect
    .poll(
      async () => {
        const { status } = await kbnClient.request({
          method: 'POST',
          path: `/internal/alerting/rule/${ruleId}/_run_soon`,
        });
        return status;
      },
      { timeout: RUN_SOON_TIMEOUT_MS, message: `Rule ${ruleId} was not scheduled to run` }
    )
    .toBe(204);

  let runs: RuleRun[] = [];
  await expect
    .poll(
      async () => {
        const { data } = await kbnClient.request<{ data: RuleRun[] }>({
          method: 'GET',
          path: `/internal/alerting/rule/${ruleId}/_execution_log`,
          query: { date_start: dateStart, per_page: 10 },
        });
        runs = data.data;
        return runs.map(({ status }) => status);
      },
      { timeout: RULE_RUN_TIMEOUT_MS, intervals: [2_000], message: `Rule ${ruleId} did not run` }
    )
    .toContain('success');

  const successfulRun = runs.find(({ status }) => status === 'success');
  if (!successfulRun) throw new Error(`Rule ${ruleId} has no successful run`);
  return successfulRun;
};
