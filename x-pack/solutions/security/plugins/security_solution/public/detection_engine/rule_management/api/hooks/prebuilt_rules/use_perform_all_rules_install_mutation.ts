/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { UseMutationOptions } from '@kbn/react-query';
import { useMutation } from '@kbn/react-query';

import {
  type api_detection_engine_prebuilt_rules_PerformRuleInstallationResponseBody as PerformRuleInstallationResponseBody,
  api_detection_engine_prebuilt_rules_urls_PERFORM_RULE_INSTALLATION_URL as PERFORM_RULE_INSTALLATION_URL,
} from '@kbn/security-solution-detection-common';
import { performInstallAllRules } from '../../api';
import { useInvalidateFetchCoverageOverviewQuery } from '../use_fetch_coverage_overview_query';
import { useInvalidateFetchRuleManagementFiltersQuery } from '../use_fetch_rule_management_filters_query';
import { useInvalidateFetchRulesSnoozeSettingsQuery } from '../use_fetch_rules_snooze_settings_query';
import { useInvalidateFindRulesQuery } from '../use_find_rules_query';
import { retryOnRateLimitedError } from './retry_on_rate_limited_error';
import { useInvalidateFetchPrebuiltRulesInstallReviewQuery } from './use_fetch_prebuilt_rules_install_review_query';
import { useInvalidateFetchPrebuiltRulesStatusQuery } from './use_fetch_prebuilt_rules_status_query';
import { useInvalidateFetchPrebuiltRulesDeprecationReviewQuery } from './use_fetch_prebuilt_rules_deprecation_review_query';
import { cappedExponentialBackoff } from './capped_exponential_backoff';

export const PERFORM_ALL_RULES_INSTALLATION_KEY = [
  'POST',
  'ALL_RULES',
  PERFORM_RULE_INSTALLATION_URL,
];

export const usePerformAllRulesInstallMutation = (
  options?: UseMutationOptions<PerformRuleInstallationResponseBody>
) => {
  const invalidateFindRulesQuery = useInvalidateFindRulesQuery();
  const invalidateFetchRulesSnoozeSettings = useInvalidateFetchRulesSnoozeSettingsQuery();
  const invalidateFetchRuleManagementFilters = useInvalidateFetchRuleManagementFiltersQuery();
  const invalidateFetchPrebuiltRulesInstallReview =
    useInvalidateFetchPrebuiltRulesInstallReviewQuery();
  const invalidateRuleStatus = useInvalidateFetchPrebuiltRulesStatusQuery();
  const invalidateFetchCoverageOverviewQuery = useInvalidateFetchCoverageOverviewQuery();
  const invalidateFetchPrebuiltRulesDeprecationReview =
    useInvalidateFetchPrebuiltRulesDeprecationReviewQuery();

  return useMutation<PerformRuleInstallationResponseBody>(() => performInstallAllRules(), {
    ...options,
    mutationKey: PERFORM_ALL_RULES_INSTALLATION_KEY,
    onSettled: (...args) => {
      invalidateFindRulesQuery();
      invalidateFetchRulesSnoozeSettings();
      invalidateFetchRuleManagementFilters();

      invalidateFetchPrebuiltRulesInstallReview();
      invalidateRuleStatus();
      invalidateFetchCoverageOverviewQuery();
      invalidateFetchPrebuiltRulesDeprecationReview();

      if (options?.onSettled) {
        options.onSettled(...args);
      }
    },
    retry: retryOnRateLimitedError,
    retryDelay: cappedExponentialBackoff,
  });
};
