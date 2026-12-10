/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { STATUS_CODES } from 'http';
import { errors } from '@elastic/elasticsearch';
import type { BoostRequestFailure } from '../../common/types';

const getErrorReason = (body: unknown): string | undefined => {
  if (typeof body !== 'object' || body === null || !('error' in body)) {
    return undefined;
  }
  const { error } = body;
  return typeof error === 'object' &&
    error !== null &&
    'reason' in error &&
    typeof error.reason === 'string'
    ? error.reason
    : undefined;
};

/** Describes a failed request about a rule or profile: its response's status and Elasticsearch's reason. */
export const describeEsError = (name: string, error: unknown): BoostRequestFailure => {
  if (error instanceof errors.ResponseError) {
    const { statusCode } = error;
    return {
      name,
      status:
        statusCode === undefined
          ? undefined
          : `${statusCode} ${STATUS_CODES[statusCode] ?? ''}`.trim(),
      reason: getErrorReason(error.body) || error.message,
    };
  }
  return { name, reason: error instanceof Error ? error.message : String(error) };
};
