/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Permission to retry once, and how long to wait before doing it. */
export interface RetryGrant {
  waitMs: number;
}

/** Asks for one retry, for a reason, and gets nothing once the budget is spent. */
export type TakeRetry = (reason: string) => RetryGrant | undefined;

export interface RetryBudgetSummary {
  size: number;
  /** The reason of each retry that was granted, in order. */
  used: readonly string[];
  /** The reason of each retry that was asked for after the budget was spent. */
  denied: readonly string[];
}

export interface RetryBudget {
  take: TakeRetry;
  summary: () => RetryBudgetSummary;
}

/**
 * One pool of retries for a whole run, so an outage that fails many questions at once cannot
 * multiply what the run spends. It is a share of the questions, with a floor, and each retry waits
 * longer than the one before, because the later ones are more likely to be one outage.
 */
export const createRetryBudget = ({
  questions,
  share = 0.1,
  minimum = 2,
  baseWaitMs = 20_000,
  maxWaitMs = 160_000,
}: {
  questions: number;
  share?: number;
  minimum?: number;
  baseWaitMs?: number;
  maxWaitMs?: number;
}): RetryBudget => {
  const size = Math.max(minimum, Math.ceil(questions * share));
  const used: string[] = [];
  const denied: string[] = [];
  return {
    take: (reason) => {
      if (used.length >= size) {
        denied.push(reason);
        return undefined;
      }
      used.push(reason);
      return { waitMs: Math.min(baseWaitMs * 2 ** (used.length - 1), maxWaitMs) };
    },
    summary: () => ({ size, used: [...used], denied: [...denied] }),
  };
};
