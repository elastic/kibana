/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const HOW_DETECTION_WORKS_TITLE = i18n.translate(
  'xpack.nightshift.detectionOnboarding.howDetectionWorksTitle',
  { defaultMessage: 'How does detection work?' }
);

export const LEARNS_TITLE = i18n.translate('xpack.nightshift.detectionOnboarding.learnsTitle', {
  defaultMessage: 'Rules learn how your system normally works',
});

export const LEARNS_DESCRIPTION = i18n.translate(
  'xpack.nightshift.detectionOnboarding.learnsDescription',
  {
    defaultMessage:
      'Elastic nightshift builds rules from your telemetry and keeps them current as your system changes.',
  }
);

export const PRIORITIZES_TITLE = i18n.translate(
  'xpack.nightshift.detectionOnboarding.prioritizesTitle',
  { defaultMessage: 'Rule matches become signals' }
);

export const PRIORITIZES_DESCRIPTION = i18n.translate(
  'xpack.nightshift.detectionOnboarding.prioritizesDescription',
  {
    defaultMessage:
      'When rules match unusual behavior, they create signals that capture what changed.',
  }
);

export const INVESTIGATES_TITLE = i18n.translate(
  'xpack.nightshift.detectionOnboarding.investigatesTitle',
  { defaultMessage: 'Related signals become events' }
);

export const INVESTIGATES_DESCRIPTION = i18n.translate(
  'xpack.nightshift.detectionOnboarding.investigatesDescription',
  {
    defaultMessage:
      'Elastic nightshift correlates related signals into events worth investigating.',
  }
);

export const SELECT_SOURCES_TITLE = i18n.translate(
  'xpack.nightshift.detectionOnboarding.selectSourcesTitle',
  { defaultMessage: 'Select data sources to analyze' }
);

export const LOCKED_TITLE = i18n.translate('xpack.nightshift.detectionOnboarding.lockedTitle', {
  defaultMessage: 'Detection setup requires manage and configure access',
});

export const LOCKED_DESCRIPTION = i18n.translate(
  'xpack.nightshift.detectionOnboarding.lockedDescription',
  {
    defaultMessage:
      'A user with nightshift manage access and the Manage engines privilege has to set up detection for this space. Ask them to add a source.',
  }
);

export const NO_SOURCES_TITLE = i18n.translate(
  'xpack.nightshift.detectionOnboarding.noSourcesTitle',
  { defaultMessage: 'No sources configured' }
);

export const NO_SOURCES_DESCRIPTION = i18n.translate(
  'xpack.nightshift.detectionOnboarding.noSourcesDescription',
  {
    defaultMessage:
      'Detection is stopped because this space has no sources. Only earlier results are shown.',
  }
);

export const ADD_SOURCE_LABEL = i18n.translate(
  'xpack.nightshift.detectionOnboarding.addSourceLabel',
  { defaultMessage: 'Add a source' }
);

export const HISTORY_LOOKUP_ERROR_TITLE = i18n.translate(
  'xpack.nightshift.detectionOnboarding.historyLookupErrorTitle',
  { defaultMessage: 'Could not check for earlier detection results' }
);

export const HISTORY_LOOKUP_ERROR_DESCRIPTION = i18n.translate(
  'xpack.nightshift.detectionOnboarding.historyLookupErrorDescription',
  {
    defaultMessage:
      'Detection is stopped because this space has no sources. The current view remains available while the history check is unavailable.',
  }
);

export const HISTORY_LOOKUP_RETRY_LABEL = i18n.translate(
  'xpack.nightshift.detectionOnboarding.historyLookupRetryLabel',
  { defaultMessage: 'Try again' }
);
