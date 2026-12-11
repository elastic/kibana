/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock, type MockedLogger } from '@kbn/logging-mocks';
import { InferenceTaskErrorCode, isInferenceTokenBudgetExceededError } from '@kbn/inference-common';
import { createTokenBudgetCheck, getApplicableTokenBudgetStatuses } from './check_token_budget';
import type { TokenBudgetService, TokenBudgetStatus } from './token_budget_service';
import type { TokenBudgetsSettingValue } from './parse_token_budgets';

const RESETS_AT = '2026-12-09T00:00:00.000Z';

describe('token budget check', () => {
  let logger: MockedLogger;
  let usedByKey: Record<string, number>;
  let getStatus: jest.MockedFunction<TokenBudgetService['getStatus']>;
  let budgets: TokenBudgetsSettingValue;
  let trackingEnabled: boolean;

  const getDependencies = () => ({
    service: { getStatus } as unknown as TokenBudgetService,
    spaceId: 'security',
    getBudgets: async () => budgets,
    isTrackingEnabled: async () => trackingEnabled,
    logger,
  });

  beforeEach(() => {
    logger = loggerMock.create();
    usedByKey = {};
    budgets = '{"alertzero_parent": 1000}';
    trackingEnabled = true;
    getStatus = jest.fn(async ({ spaceId, budgetKey, limit }): Promise<TokenBudgetStatus> => {
      const used = usedByKey[budgetKey] ?? 0;
      return { spaceId, budgetKey, limit, used, resetsAt: RESETS_AT, exceeded: used >= limit };
    });
  });

  describe('createTokenBudgetCheck', () => {
    it('allows a call under the budget', async () => {
      usedByKey.alertzero_parent = 999;
      const check = createTokenBudgetCheck(getDependencies());

      await expect(
        check({ featureId: 'alertzero_alert_triage', parentFeatureId: 'alertzero_parent' })
      ).resolves.toBeUndefined();
    });

    it('throws a token budget exceeded error once the parent feature budget is reached', async () => {
      usedByKey.alertzero_parent = 1000;
      const check = createTokenBudgetCheck(getDependencies());

      const error = await check({
        featureId: 'alertzero_alert_triage',
        parentFeatureId: 'alertzero_parent',
      }).catch((e) => e);

      expect(isInferenceTokenBudgetExceededError(error)).toBe(true);
      expect(error.code).toBe(InferenceTaskErrorCode.tokenBudgetExceeded);
      expect(error.meta).toEqual({
        status: 429,
        spaceId: 'security',
        budgetKey: 'alertzero_parent',
        limit: 1000,
        used: 1000,
        resetsAt: RESETS_AT,
      });
    });

    it('enforces a budget set on the feature id', async () => {
      budgets = { alertzero_alert_triage: 10 };
      usedByKey.alertzero_alert_triage = 10;
      const check = createTokenBudgetCheck(getDependencies());

      await expect(
        check({ featureId: 'alertzero_alert_triage', parentFeatureId: 'alertzero_parent' })
      ).rejects.toThrow('Daily token budget for "alertzero_alert_triage"');
    });

    it('does nothing for a feature without a budget', async () => {
      usedByKey.agent_builder = 1_000_000;
      const check = createTokenBudgetCheck(getDependencies());

      await expect(check({ featureId: 'agent_builder' })).resolves.toBeUndefined();
      expect(getStatus).not.toHaveBeenCalled();
    });

    it('does nothing for a call without a feature id', async () => {
      const check = createTokenBudgetCheck(getDependencies());

      await expect(check({})).resolves.toBeUndefined();
      expect(getStatus).not.toHaveBeenCalled();
    });
  });

  describe('fails open', () => {
    it('when token usage tracking is off', async () => {
      trackingEnabled = false;
      usedByKey.alertzero_parent = 5000;
      const check = createTokenBudgetCheck(getDependencies());

      await expect(check({ parentFeatureId: 'alertzero_parent' })).resolves.toBeUndefined();
      expect(getStatus).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('tracking is off'));
    });

    it('when the setting is invalid', async () => {
      budgets = '{"alertzero_parent": -1}';
      const check = createTokenBudgetCheck(getDependencies());

      await expect(check({ parentFeatureId: 'alertzero_parent' })).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Ignoring invalid daily token budgets')
      );
    });

    it('when usage cannot be read', async () => {
      getStatus.mockRejectedValue(new Error('search failed'));
      const check = createTokenBudgetCheck(getDependencies());

      await expect(check({ parentFeatureId: 'alertzero_parent' })).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('search failed'));
    });
  });

  describe('getApplicableTokenBudgetStatuses', () => {
    it('returns the status of every budget that applies', async () => {
      budgets = { alertzero_parent: 1000, alertzero_alert_triage: 100 };
      usedByKey = { alertzero_parent: 400, alertzero_alert_triage: 100 };

      const statuses = await getApplicableTokenBudgetStatuses({
        ...getDependencies(),
        scope: { featureId: 'alertzero_alert_triage', parentFeatureId: 'alertzero_parent' },
      });

      expect(statuses).toEqual([
        expect.objectContaining({ budgetKey: 'alertzero_parent', used: 400, exceeded: false }),
        expect.objectContaining({ budgetKey: 'alertzero_alert_triage', used: 100, exceeded: true }),
      ]);
    });
  });
});
