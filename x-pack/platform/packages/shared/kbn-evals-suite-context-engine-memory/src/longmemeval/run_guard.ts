/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RetryBudgetSummary, TakeRetry } from './retry_budget';
import { createRetryBudget } from './retry_budget';

export interface RunGuardSummary {
  budget: RetryBudgetSummary;
  consecutiveFailures: number;
  /** Why the run stopped starting questions, when it did. */
  stopReason?: string;
}

/**
 * What a run needs to survive a bad environment: a retry budget, and a way to stop when enough has
 * failed that more work would only be wasted. The run stops starting questions when several fail in
 * a row, or when a retry is wanted after the budget is spent. Questions in flight finish, the rest
 * are skipped at no cost.
 */
export interface RunGuard {
  takeRetry: TakeRetry;
  /** Call after each attempt at a question, with how it ended. */
  recordAttempt: (outcome: { ok: boolean; reason?: string }) => void;
  stopReason: () => string | undefined;
  summary: () => RunGuardSummary;
}

export const createRunGuard = ({
  questions,
  maxConsecutiveFailures = 3,
  ...budgetOptions
}: {
  questions: number;
  maxConsecutiveFailures?: number;
} & Omit<Parameters<typeof createRetryBudget>[0], 'questions'>): RunGuard => {
  const budget = createRetryBudget({ questions, ...budgetOptions });
  let consecutiveFailures = 0;
  let stopReason: string | undefined;

  const stop = (reason: string) => {
    stopReason = stopReason ?? reason;
  };

  return {
    takeRetry: (reason) => {
      if (stopReason !== undefined) {
        return undefined;
      }
      const grant = budget.take(reason);
      if (!grant) {
        stop(`the retry budget of ${budget.summary().size} was spent (${reason})`);
      }
      return grant;
    },
    recordAttempt: ({ ok, reason }) => {
      if (ok) {
        consecutiveFailures = 0;
        return;
      }
      consecutiveFailures++;
      if (consecutiveFailures >= maxConsecutiveFailures) {
        stop(
          `${consecutiveFailures} questions in a row failed${reason ? `, the last with: ${reason}` : ''}`
        );
      }
    },
    stopReason: () => stopReason,
    summary: () => ({ budget: budget.summary(), consecutiveFailures, stopReason }),
  };
};
