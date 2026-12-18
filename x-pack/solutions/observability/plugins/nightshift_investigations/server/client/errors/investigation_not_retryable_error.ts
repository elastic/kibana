/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

/** Thrown when an investigation's latest run did not fail, so there is nothing to retry. */
export class InvestigationNotRetryableError extends Error {
  constructor(investigationId: string) {
    super(
      i18n.translate('xpack.nightshiftInvestigations.errors.investigationNotRetryable', {
        defaultMessage:
          'Investigation "{investigationId}" has no failed run to retry. Only an open investigation whose latest run failed, timed out or was cancelled can be retried.',
        values: { investigationId },
      })
    );
    this.name = 'InvestigationNotRetryableError';
  }
}
