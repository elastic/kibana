/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

// Kept beside the purge task, not in `routes/error_messages.ts`, so `purge/` does not import from
// `routes/`. The ids still follow the plugin's `routes.*` namespace.

export const getPurgeAlreadyRunningMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.purgeAlreadyRunning', {
    defaultMessage: 'A knowledge purge is already running in this space.',
  });

export const getPurgeNotFoundMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.purgeNotFound', {
    defaultMessage: 'There is no recent knowledge purge in this space.',
  });

export const getPurgeNoCredentialsMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.purgeNoCredentials', {
    defaultMessage: 'The purge could not run because it has no user credentials.',
  });

export const getPurgeFailedMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.purgeFailed', {
    defaultMessage: 'The purge failed. Check the Kibana server log for the cause.',
  });

export const getPurgeStoppedMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.purgeStopped', {
    defaultMessage:
      'The purge stopped before it finished. Some knowledge may already have been deleted: preview the cutoff again and purge what is left.',
  });
