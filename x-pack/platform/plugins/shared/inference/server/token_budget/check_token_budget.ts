/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import { createInferenceTokenBudgetExceededError } from '@kbn/inference-common';
import { parseTokenBudgets, type TokenBudgetsSettingValue } from './parse_token_budgets';
import type { TokenBudgetService, TokenBudgetStatus } from './token_budget_service';

export interface TokenBudgetScope {
  featureId?: string;
  parentFeatureId?: string;
}

export type TokenBudgetCheck = (scope: TokenBudgetScope) => Promise<void>;

interface TokenBudgetDependencies {
  service: TokenBudgetService;
  spaceId: string;
  getBudgets: () => Promise<TokenBudgetsSettingValue>;
  isTrackingEnabled: () => Promise<boolean>;
  logger: Logger;
}

const getErrorMessage = (error: Error | string): string =>
  typeof error === 'string' ? error : error.message;

/**
 * Returns the status of every budget that applies to the scope, or an empty list when none does or
 * when usage cannot be measured. Budgets fail open: a broken setting, tracking being off or a
 * failed usage query never blocks a call.
 */
export const getApplicableTokenBudgetStatuses = async ({
  scope: { featureId, parentFeatureId },
  service,
  spaceId,
  getBudgets,
  isTrackingEnabled,
  logger,
}: TokenBudgetDependencies & { scope: TokenBudgetScope }): Promise<TokenBudgetStatus[]> => {
  const budgetKeys = [
    ...new Set([parentFeatureId, featureId].filter((key): key is string => Boolean(key))),
  ];
  if (budgetKeys.length === 0) {
    return [];
  }

  let budgets: Map<string, number>;
  try {
    budgets = parseTokenBudgets(await getBudgets());
  } catch (error) {
    logger.warn(`Ignoring invalid daily token budgets: ${getErrorMessage(error)}`);
    return [];
  }

  const applicable = budgetKeys.flatMap((budgetKey) => {
    const limit = budgets.get(budgetKey);
    return limit === undefined ? [] : [{ budgetKey, limit }];
  });
  if (applicable.length === 0) {
    return [];
  }

  if (!(await isTrackingEnabled())) {
    logger.warn(
      `Daily token budgets are set in space "${spaceId}" but token usage tracking is off, so they are not enforced`
    );
    return [];
  }

  const results = await Promise.allSettled(
    applicable.map(({ budgetKey, limit }) => service.getStatus({ spaceId, budgetKey, limit }))
  );
  return results.flatMap((result) => {
    if (result.status === 'fulfilled') {
      return [result.value];
    }
    logger.warn(`Failed to read token usage for a daily budget: ${getErrorMessage(result.reason)}`);
    return [];
  });
};

/**
 * Creates the check run before each LLM call. It throws a token budget exceeded error when the
 * daily budget of the calling feature or its parent feature has been reached in the space.
 */
export const createTokenBudgetCheck =
  (dependencies: TokenBudgetDependencies): TokenBudgetCheck =>
  async (scope) => {
    const statuses = await getApplicableTokenBudgetStatuses({ ...dependencies, scope });
    const exceeded = statuses.find((status) => status.exceeded);
    if (exceeded) {
      throw createInferenceTokenBudgetExceededError({
        spaceId: exceeded.spaceId,
        budgetKey: exceeded.budgetKey,
        limit: exceeded.limit,
        used: exceeded.used,
        resetsAt: exceeded.resetsAt,
      });
    }
  };
