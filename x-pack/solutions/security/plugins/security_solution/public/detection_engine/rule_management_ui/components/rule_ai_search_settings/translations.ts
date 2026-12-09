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

export const STATUS_SYNC = (indexed: number, total: number) =>
  i18n.translate('xpack.securitySolution.detectionEngine.rules.aiSearch.settings.statusSync', {
    defaultMessage:
      'On. Sync: {indexed} of {total} rules indexed. AI search is available when the sync ends.',
    values: { indexed, total },
  });

export const STATUS_SYNC_STARTING = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.statusSyncStarting',
  { defaultMessage: 'On. The sync is starting.' }
);

export const LAST_SYNC_STALE = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.lastSyncStale',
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
