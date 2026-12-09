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

export const READY = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.ready',
  { defaultMessage: 'Ready' }
);

export const REBUILD_BUTTON = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.rebuildButton',
  { defaultMessage: 'Rebuild index' }
);

export const REBUILD_TOOLTIP = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.rebuildTooltip',
  { defaultMessage: 'Indexes all rules again. AI search is not available until it ends.' }
);

export const REBUILD_ERROR = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.rebuildError',
  { defaultMessage: 'Could not start the rebuild' }
);
