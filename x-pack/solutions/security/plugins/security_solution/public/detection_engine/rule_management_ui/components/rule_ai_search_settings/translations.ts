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
  { defaultMessage: 'Indexing failed. AI search tries again in 10 minutes.' }
);

export const MANAGE_PRIVILEGE_REQUIRED = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.managePrivilegeRequired',
  {
    defaultMessage:
      'Only an administrator with the manage_security privilege can turn AI search on or off.',
  }
);

export const READY = i18n.translate(
  'xpack.securitySolution.detectionEngine.rules.aiSearch.settings.ready',
  { defaultMessage: 'Ready' }
);
