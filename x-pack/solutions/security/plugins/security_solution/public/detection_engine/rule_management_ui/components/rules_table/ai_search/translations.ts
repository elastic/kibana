/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type {
  RuleAiSearchErrorReason,
  RuleAiSearchGateReason,
} from '../../../../../../common/api/detection_engine/rule_management';
import {
  RULE_AI_SEARCH_MAX_FILTERED_RULES,
  RULE_AI_SEARCH_TIMEOUT_MS,
} from '../../../../../../common/detection_engine/rule_management/ai_search';

const TIMEOUT_SECONDS = RULE_AI_SEARCH_TIMEOUT_MS / 1000;

export const GATE_REASONS: Record<RuleAiSearchGateReason, string> = {
  feature_flag_off: i18n.translate(
    'xpack.securitySolution.detectionEngine.rules.aiSearch.reason.featureFlagOff',
    { defaultMessage: 'AI search is not available in this deployment.' }
  ),
  license: i18n.translate('xpack.securitySolution.detectionEngine.rules.aiSearch.reason.license', {
    defaultMessage:
      'AI search needs an Enterprise license, or the Security Complete tier on Serverless.',
  }),
  ai_features_off: i18n.translate(
    'xpack.securitySolution.detectionEngine.rules.aiSearch.reason.aiFeaturesOff',
    { defaultMessage: 'The "Use AI features" setting is off in this space.' }
  ),
  service_accounts_off: i18n.translate(
    'xpack.securitySolution.detectionEngine.rules.aiSearch.reason.serviceAccountsOff',
    { defaultMessage: 'Service accounts are not available in this deployment.' }
  ),
  models_missing: i18n.translate(
    'xpack.securitySolution.detectionEngine.rules.aiSearch.reason.modelsMissing',
    {
      defaultMessage:
        'The embedding or the rerank model of the Elastic Inference Service is not available.',
    }
  ),
};

export const AI_SEARCH_BUTTON = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.buttonLabel',
  { defaultMessage: 'AI search' }
);

export const AI_SEARCH_OFF_TOOLTIP = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.offTooltip',
  { defaultMessage: 'Search by meaning with AI' }
);

export const AI_SEARCH_ON_TOOLTIP = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.onTooltip',
  { defaultMessage: 'AI search is on. Click to search by keyword.' }
);

export const AI_SEARCH_PLACEHOLDER = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.placeholder',
  { defaultMessage: 'Describe what the rule detects, in any language' }
);

export const SEARCH_ERROR_REASONS: Record<RuleAiSearchErrorReason, string> = {
  ...GATE_REASONS,
  not_enabled: i18n.translate(
    'xpack.securitySolution.detectionEngine.rules.aiSearch.reason.notEnabled',
    { defaultMessage: 'AI search is off in this space. An admin can turn it on in Rule settings.' }
  ),
  first_sync_running: i18n.translate(
    'xpack.securitySolution.detectionEngine.rules.aiSearch.reason.firstSyncRunning',
    {
      defaultMessage:
        'The first sync or a rebuild of AI search in this space has not finished. Try again later.',
    }
  ),
  too_many_filtered_rules: i18n.translate(
    'xpack.securitySolution.detectionEngine.rules.aiSearch.reason.tooManyFilteredRules',
    {
      defaultMessage:
        'The filters keep more than {maxRules, number} rules. Add a filter, or search without AI.',
      values: { maxRules: RULE_AI_SEARCH_MAX_FILTERED_RULES },
    }
  ),
  index_failed: i18n.translate(
    'xpack.securitySolution.detectionEngine.rules.aiSearch.reason.indexFailed',
    {
      defaultMessage:
        'The search of the rule texts failed or took more than {seconds} seconds. Try again later.',
      values: { seconds: TIMEOUT_SECONDS },
    }
  ),
  rerank_failed: i18n.translate(
    'xpack.securitySolution.detectionEngine.rules.aiSearch.reason.rerankFailed',
    {
      defaultMessage:
        'The rerank model failed or took more than {seconds} seconds. Try again later.',
      values: { seconds: TIMEOUT_SECONDS },
    }
  ),
};

export const SEARCH_ERROR_TITLE = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.searchError.title',
  { defaultMessage: 'AI search cannot run' }
);

export const SEARCH_WITHOUT_AI_BUTTON = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.searchError.searchWithoutAiButton',
  { defaultMessage: 'Search without AI' }
);
