/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type {
  RuleAiSearchGateReason,
  RuleAiSearchReason,
} from '../../../../../../common/detection_engine/rule_management/ai_search';

export const SETTINGS_TITLE = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.title',
  { defaultMessage: 'AI search' }
);

export const SETTINGS_SWITCH_LABEL = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.switchLabel',
  { defaultMessage: 'Search installed rules by meaning in this space' }
);

export const SETTINGS_DESCRIPTION = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.description',
  {
    defaultMessage:
      'A workflow copies the name, description, MITRE ATT&CK, integrations, and index patterns of each rule to a search index, and keeps it up to date. Changes apply immediately.',
  }
);

export const STATUS_OFF = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.statusOff',
  { defaultMessage: 'Off.' }
);

export const STATUS_READY = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.statusReady',
  { defaultMessage: 'On. The AI option is available in the rules search box.' }
);

export const STATUS_FIRST_COPY = (indexed: number, total: number) =>
  i18n.translate('xpack.securitySolution.detectionEngine.rules.aiSearch.settings.statusFirstCopy', {
    defaultMessage:
      'On. Copying rules to the search index: {indexed} of {total}. The AI option appears when the copy is complete.',
    values: { indexed, total },
  });

export const STATUS_FIRST_COPY_STARTING = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.statusFirstCopyStarting',
  { defaultMessage: 'On. The first copy of the rules is starting.' }
);

export const LAST_COMPARE_STALE = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.lastCompareStale',
  {
    defaultMessage:
      'The last complete compare is older than 1 hour. Open the workflow history to see why it did not run.',
  }
);

export const REBUILD_BUTTON = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.rebuildButton',
  { defaultMessage: 'Rebuild' }
);

export const REBUILD_HELP = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.rebuildHelp',
  {
    defaultMessage:
      'Deletes the search index of this space and copies all rules again. The AI option is not available until the copy is complete.',
  }
);

export const VIEW_WORKFLOW = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.viewWorkflow',
  { defaultMessage: 'View workflow' }
);

export const SERVICE_ACCOUNTS_DISABLED = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.serviceAccountsDisabled',
  { defaultMessage: 'Service accounts are not available in this deployment.' }
);

export const SERVICE_ACCOUNT_UNUSABLE = (name: string) =>
  i18n.translate(
    'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.serviceAccountUnusable',
    {
      defaultMessage:
        'The service account "{name}" exists but Kibana cannot run as it. Enable it in Stack Management, Service accounts.',
      values: { name },
    }
  );

export const SERVICE_ACCOUNT_DESCRIPTION = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.serviceAccountDescription',
  {
    defaultMessage:
      'Runs the workflows that keep the AI search index of installed detection rules up to date.',
  }
);

export const ENABLE_ERROR = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.enableError',
  { defaultMessage: 'Could not turn AI search on' }
);

export const DISABLE_ERROR = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.disableError',
  { defaultMessage: 'Could not turn AI search off' }
);

export const REBUILD_ERROR = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.rebuildError',
  { defaultMessage: 'Could not start the rebuild' }
);

const GATE_REASONS: Record<RuleAiSearchGateReason, string> = {
  feature_flag_off: i18n.translate(
    'xpack.securitySolution.detectionEngine.rules.aiSearch.reason.featureFlagOff',
    { defaultMessage: 'AI search is not turned on in this deployment.' }
  ),
  license: i18n.translate('xpack.securitySolution.detectionEngine.rules.aiSearch.reason.license', {
    defaultMessage:
      'AI search requires an Enterprise license, or the Security Complete tier on Serverless.',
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

export const GATE_REASON = (reason: RuleAiSearchGateReason): string => GATE_REASONS[reason];

const SEARCH_REASONS: Record<Exclude<RuleAiSearchReason, RuleAiSearchGateReason>, string> = {
  not_enabled: i18n.translate(
    'xpack.securitySolution.detectionEngine.rules.aiSearch.reason.notEnabled',
    { defaultMessage: 'AI search is off in this space.' }
  ),
  first_copy_incomplete: i18n.translate(
    'xpack.securitySolution.detectionEngine.rules.aiSearch.reason.firstCopyIncomplete',
    { defaultMessage: 'The rules are still being copied to the search index.' }
  ),
  too_many_filtered_rules: i18n.translate(
    'xpack.securitySolution.detectionEngine.rules.aiSearch.reason.tooManyFilteredRules',
    { defaultMessage: 'The filters keep more than 10,000 rules.' }
  ),
  index_failed: i18n.translate(
    'xpack.securitySolution.detectionEngine.rules.aiSearch.reason.indexFailed',
    { defaultMessage: 'The search index did not answer.' }
  ),
  rerank_failed: i18n.translate(
    'xpack.securitySolution.detectionEngine.rules.aiSearch.reason.rerankFailed',
    { defaultMessage: 'The rerank model did not answer, so less relevant rules can also show.' }
  ),
};

export const SEARCH_REASON = (reason: RuleAiSearchReason): string =>
  reason in GATE_REASONS
    ? GATE_REASONS[reason as RuleAiSearchGateReason]
    : SEARCH_REASONS[reason as Exclude<RuleAiSearchReason, RuleAiSearchGateReason>];

export const AI_SEARCH_SWITCH = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.switchLabel',
  { defaultMessage: 'AI search' }
);

export const AI_SEARCH_PLACEHOLDER = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.placeholder',
  { defaultMessage: 'Describe what the rules should detect, then press Enter' }
);

export const AI_RESULTS_TITLE = (count: number) =>
  i18n.translate('xpack.securitySolution.detectionEngine.rules.aiSearch.resultsTitle', {
    defaultMessage:
      'AI search: {count, plural, one {# relevant rule} other {# relevant rules}}, best match first.',
    values: { count },
  });

export const AI_RESULTS_PARTIAL = (reason: string) =>
  i18n.translate('xpack.securitySolution.detectionEngine.rules.aiSearch.resultsPartial', {
    defaultMessage: 'AI search ran without the relevance cut. {reason}',
    values: { reason },
  });

export const AI_FALLBACK_TITLE = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.fallbackTitle',
  { defaultMessage: 'AI search was not available. These are the results of the keyword search.' }
);
