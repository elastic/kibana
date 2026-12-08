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
} from '../../../../../../common/detection_engine/rule_management/ai_search';

export const SETTINGS_TITLE = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.title',
  { defaultMessage: 'AI search' }
);

export const SETTINGS_SWITCH_LABEL = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.switchLabel',
  { defaultMessage: 'Search installed rules with AI in this space' }
);

export const SETTINGS_DESCRIPTION = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.description',
  {
    defaultMessage:
      'A workflow copies the name, description, MITRE ATT&CK, integrations, and index patterns of each rule to a search index every 10 minutes. The Elastic Inference Service reads these texts and each search. Changes apply immediately.',
  }
);

export const STATUS_OFF = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.statusOff',
  { defaultMessage: 'Off.' }
);

export const STATUS_READY = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.statusReady',
  { defaultMessage: 'On. AI search is available in the rules search box.' }
);

export const STATUS_FIRST_SYNC = (indexed: number, total: number) =>
  i18n.translate('xpack.securitySolution.detectionEngine.rules.aiSearch.settings.statusFirstSync', {
    defaultMessage:
      'On. First sync: {indexed} of {total} rules indexed. AI search is available when the first sync ends.',
    values: { indexed, total },
  });

export const STATUS_FIRST_SYNC_STARTING = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.statusFirstSyncStarting',
  { defaultMessage: 'On. The first sync is starting.' }
);

export const LAST_COMPARE_STALE = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.lastCompareStale',
  {
    defaultMessage:
      'The last sync is older than 1 hour. Open the workflow runs to see why it did not run.',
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
      'Deletes the search index of this space and indexes all rules again. AI search is not available until it ends.',
  }
);

export const VIEW_WORKFLOW = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.viewWorkflow',
  { defaultMessage: 'View workflow runs' }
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

export const GATE_REASON = (reason: RuleAiSearchGateReason): string => GATE_REASONS[reason];

export const AI_SEARCH_SWITCH = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.switchLabel',
  { defaultMessage: 'AI search' }
);

export const AI_SEARCH_PLACEHOLDER = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.placeholder',
  { defaultMessage: 'Describe what the rules should detect, then press Enter' }
);

const SEARCH_ERROR_REASONS: Record<Exclude<RuleAiSearchErrorReason, RuleAiSearchGateReason>, string> =
  {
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
          'The filters keep more than 10,000 rules. Add a filter, or search without AI.',
      }
    ),
    index_failed: i18n.translate(
      'xpack.securitySolution.detectionEngine.rules.aiSearch.reason.indexFailed',
      {
        defaultMessage:
          'The search of the rule texts failed or took more than 5 seconds. Try again later.',
      }
    ),
    rerank_failed: i18n.translate(
      'xpack.securitySolution.detectionEngine.rules.aiSearch.reason.rerankFailed',
      {
        defaultMessage:
          'The rerank model failed or took more than 5 seconds. Try again later.',
      }
    ),
  };

export const SEARCH_ERROR_REASON = (reason: RuleAiSearchErrorReason): string =>
  reason in GATE_REASONS
    ? GATE_REASONS[reason as RuleAiSearchGateReason]
    : SEARCH_ERROR_REASONS[reason as Exclude<RuleAiSearchErrorReason, RuleAiSearchGateReason>];

export const SEARCH_ERROR_TITLE = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.searchError.title',
  { defaultMessage: 'AI search cannot run' }
);

export const SEARCH_WITHOUT_AI_BUTTON = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.searchError.searchWithoutAiButton',
  { defaultMessage: 'Search without AI' }
);
