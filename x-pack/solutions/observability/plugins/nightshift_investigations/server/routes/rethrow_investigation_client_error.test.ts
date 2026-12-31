/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isBoom } from '@hapi/boom';
import {
  NightshiftModelBlockedError,
  NightshiftModelNotFoundError,
  NightshiftNoModelAvailableError,
} from '@kbn/significant-events-schema';
import {
  InvalidNotificationDestinationError,
  InvestigationNotFoundError,
  InvestigationNotRetryableError,
  InvestigationQuotaDeniedError,
  InvestigationUnavailableError,
} from '../client/errors';
import { rethrowInvestigationClientError } from './rethrow_investigation_client_error';

const mapStatusCode = (error: Error): number => {
  try {
    rethrowInvestigationClientError(error);
  } catch (mappedError) {
    if (isBoom(mappedError)) {
      return mappedError.output.statusCode;
    }
    throw mappedError;
  }
};

describe('rethrowInvestigationClientError', () => {
  it.each([
    [
      'InvalidNotificationDestinationError',
      new InvalidNotificationDestinationError('Unsupported notification type'),
      400,
    ],
    ['InvestigationNotFoundError', new InvestigationNotFoundError('investigation-1'), 404],
    ['InvestigationNotRetryableError', new InvestigationNotRetryableError('investigation-1'), 409],
    ['InvestigationUnavailableError', new InvestigationUnavailableError('Unavailable'), 503],
    ['InvestigationQuotaDeniedError', new InvestigationQuotaDeniedError('all'), 429],
    ['NightshiftModelNotFoundError', new NightshiftModelNotFoundError('missing-model'), 400],
    [
      'NightshiftModelBlockedError',
      new NightshiftModelBlockedError('blocked-model', 'default-model'),
      400,
    ],
    ['NightshiftNoModelAvailableError', new NightshiftNoModelAvailableError('investigation'), 400],
    [
      'InvestigationsForbiddenError',
      Object.assign(new Error('Missing manage_investigations'), {
        name: 'InvestigationsForbiddenError',
      }),
      403,
    ],
    [
      'InvestigationAttachmentInvalidRequestError',
      Object.assign(new Error('Too many subjects'), {
        name: 'InvestigationAttachmentInvalidRequestError',
      }),
      400,
    ],
    [
      'InvestigationAttachmentConflictError',
      Object.assign(new Error('Concurrent update'), {
        name: 'InvestigationAttachmentConflictError',
      }),
      409,
    ],
  ])('maps %s to the expected HTTP status', (_name, error, statusCode) => {
    expect(mapStatusCode(error)).toBe(statusCode);
  });
});
