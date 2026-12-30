/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { InvestigationQuotaLimit } from '../../types';

const getMessage = (deniedBy: InvestigationQuotaLimit): string => {
  if (deniedBy === 'automatic') {
    return i18n.translate('xpack.nightshiftInvestigations.errors.quotaDeniedAutomatic', {
      defaultMessage: 'The daily limit for automatic investigations has been reached',
    });
  }
  if (deniedBy === 'manual') {
    return i18n.translate('xpack.nightshiftInvestigations.errors.quotaDeniedManual', {
      defaultMessage: 'The daily limit for manual investigations has been reached',
    });
  }
  return i18n.translate('xpack.nightshiftInvestigations.errors.quotaDeniedAll', {
    defaultMessage: 'The daily limit for all investigations has been reached',
  });
};

const getLimitedMessage = (deniedBy: InvestigationQuotaLimit, limit: number): string => {
  if (deniedBy === 'automatic') {
    return i18n.translate('xpack.nightshiftInvestigations.errors.quotaLimitedAutomatic', {
      defaultMessage: 'The daily limit of {limit} for automatic investigations has been reached',
      values: { limit },
    });
  }
  if (deniedBy === 'manual') {
    return i18n.translate('xpack.nightshiftInvestigations.errors.quotaLimitedManual', {
      defaultMessage: 'The daily limit of {limit} for manual investigations has been reached',
      values: { limit },
    });
  }
  return i18n.translate('xpack.nightshiftInvestigations.errors.quotaLimitedAll', {
    defaultMessage: 'The daily limit of {limit} for all investigations has been reached',
    values: { limit },
  });
};

export class InvestigationQuotaDeniedError extends Error {
  public readonly statusCode = 429;

  constructor(
    public readonly deniedBy: InvestigationQuotaLimit,
    /** The configured value of the limit that denied the start, when known. */
    public readonly limit?: number
  ) {
    super(limit === undefined ? getMessage(deniedBy) : getLimitedMessage(deniedBy, limit));
    this.name = 'InvestigationQuotaDeniedError';
  }
}
