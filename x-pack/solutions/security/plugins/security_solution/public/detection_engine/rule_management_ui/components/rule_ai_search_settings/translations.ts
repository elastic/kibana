/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const SETTINGS_TITLE = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.title',
  { defaultMessage: 'AI search' }
);

export const SETTINGS_DESCRIPTION = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.description',
  { defaultMessage: 'Search rules by meaning, in any language.' }
);

export const SETTINGS_SWITCH_LABEL = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.switchLabel',
  { defaultMessage: 'Turn on AI search in this space' }
);

export const INDEXING = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.indexing',
  { defaultMessage: 'Indexing rules' }
);

export const INDEXING_FAILED = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.indexingFailed',
  { defaultMessage: 'Indexing failed. AI search tries again soon.' }
);

export const SYNC_FAILED = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.syncFailed',
  { defaultMessage: 'The last sync stopped on an error. AI search tries again soon.' }
);

export const SYNCING = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.syncing',
  { defaultMessage: 'Syncing rules' }
);

export const READY = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.ready',
  { defaultMessage: 'Ready' }
);

export const ENABLED_BY = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.enabledBy',
  { defaultMessage: 'Turned on by' }
);

export const LAST_SYNC = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.lastSync',
  { defaultMessage: 'Last sync' }
);

export const lastSyncDetails = ({
  seconds,
  written,
  timeUpdated,
  modelCalls,
}: {
  seconds: string;
  written: number;
  timeUpdated: number;
  modelCalls: number;
}) =>
  i18n.translate('xpack.securitySolution.detectionEngine.rules.aiSearch.settings.lastSyncDetails', {
    defaultMessage:
      '{seconds} s, {written, plural, one {# rule} other {# rules}} indexed, {timeUpdated, plural, one {# rule} other {# rules}} updated, {modelCalls, plural, one {# model call} other {# model calls}}',
    values: { seconds, written, timeUpdated, modelCalls },
  });

export const LAST_SYNC_ERROR = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.lastSyncError',
  { defaultMessage: 'Error of the last sync' }
);

export const FULL_SYNC = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.fullSync',
  { defaultMessage: 'Full sync' }
);

export const fullSyncProgress = (rulesRead: number) =>
  i18n.translate(
    'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.fullSyncProgress',
    {
      defaultMessage: 'In progress, {rulesRead, plural, one {# rule} other {# rules}} read',
      values: { rulesRead },
    }
  );

export const NEXT_SYNC = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.nextSync',
  { defaultMessage: 'Next sync' }
);

export const failedRulesTitle = (count: number) =>
  i18n.translate(
    'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.failedRulesTitle',
    {
      defaultMessage:
        '{count, plural, one {# rule is} other {# rules are}} not in AI search. Each sync tries again.',
      values: { count },
    }
  );

export const failedRule = ({
  id,
  error,
  attempts,
}: {
  id: string;
  error: string;
  attempts: number;
}) =>
  i18n.translate('xpack.securitySolution.detectionEngine.rules.aiSearch.settings.failedRule', {
    defaultMessage: '{id}: {error} ({attempts, plural, one {# attempt} other {# attempts}})',
    values: { id, error, attempts },
  });

export const SYNC_NOW = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.syncNow',
  { defaultMessage: 'Sync now' }
);

export const SYNC_IN_PROGRESS = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.syncInProgress',
  { defaultMessage: 'A sync runs now. You can start a full sync when it ends.' }
);

export const SYNC_STARTED = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.syncStarted',
  { defaultMessage: 'A full sync of the rules started.' }
);

export const SYNC_START_FAILED = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.syncStartFailed',
  { defaultMessage: 'Could not start the sync' }
);
