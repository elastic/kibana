/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const investigatingLabel = (): string =>
  i18n.translate('xpack.nightshiftIsomer.investigation.investigatingLabel', {
    defaultMessage: 'Investigating…',
  });

export const updatedLabel = (): string =>
  i18n.translate('xpack.nightshiftIsomer.investigation.updatedLabel', {
    defaultMessage: 'Updated',
  });

export const moreLabel = (count: number): string =>
  i18n.translate('xpack.nightshiftIsomer.investigation.moreLabel', {
    defaultMessage: '+{count} more',
    values: { count },
  });

export const affectedLabel = (): string =>
  i18n.translate('xpack.nightshiftIsomer.investigation.affectedLabel', {
    defaultMessage: 'Affected:',
  });

export const pendingActionsLabel = (count: number): string =>
  i18n.translate('xpack.nightshiftIsomer.investigation.pendingActionsLabel', {
    defaultMessage: '{count, plural, one {# action needs review} other {# actions need review}}',
    values: { count },
  });

export const openInvestigationLabel = (): string =>
  i18n.translate('xpack.nightshiftIsomer.investigation.openInvestigationLabel', {
    defaultMessage: 'Open investigation',
  });
