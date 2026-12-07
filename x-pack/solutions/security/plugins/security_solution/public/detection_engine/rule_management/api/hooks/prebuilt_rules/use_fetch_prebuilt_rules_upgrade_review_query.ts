/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { useCallback } from 'react';
import type { UseQueryOptions } from '@kbn/react-query';
import { useQuery, useQueryClient } from '@kbn/react-query';

import {
  api_detection_engine_prebuilt_rules_urls_REVIEW_RULE_UPGRADE_URL as REVIEW_RULE_UPGRADE_URL,
  type ReviewRuleUpgradeRequestBody,
  type api_detection_engine_prebuilt_rules_ReviewRuleUpgradeResponseBody as ReviewRuleUpgradeResponseBody,
} from '@kbn/security-solution-detection-common';
import { reviewRuleUpgrade } from '../../api';
import { DEFAULT_QUERY_OPTIONS } from '../constants';
import { retryOnRateLimitedError } from './retry_on_rate_limited_error';
import { cappedExponentialBackoff } from './capped_exponential_backoff';

export const REVIEW_RULE_UPGRADE_QUERY_KEY = ['POST', REVIEW_RULE_UPGRADE_URL];

export const useFetchPrebuiltRulesUpgradeReviewQuery = (
  request: ReviewRuleUpgradeRequestBody,
  options?: UseQueryOptions<ReviewRuleUpgradeResponseBody>
) => {
  return useQuery<ReviewRuleUpgradeResponseBody>(
    [...REVIEW_RULE_UPGRADE_QUERY_KEY, request],
    async ({ signal }) => {
      const response = await reviewRuleUpgrade({ signal, request });
      return response;
    },
    {
      ...DEFAULT_QUERY_OPTIONS,
      ...options,
      retry: retryOnRateLimitedError,
      retryDelay: cappedExponentialBackoff,
    }
  );
};

/**
 * We should use this hook to invalidate the prebuilt rules to upgrade cache. For
 * example, rule mutations that affect rule set size, like upgrading a rule,
 * should lead to cache invalidation.
 *
 * @returns A rules cache invalidation callback
 */
export const useInvalidateFetchPrebuiltRulesUpgradeReviewQuery = () => {
  const queryClient = useQueryClient();

  return useCallback(() => {
    queryClient.invalidateQueries(REVIEW_RULE_UPGRADE_QUERY_KEY, {
      refetchType: 'active',
    });
  }, [queryClient]);
};
