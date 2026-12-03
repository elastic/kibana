/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import Boom from '@hapi/boom';

import { UIAM_ERROR_CODES } from '@kbn/core-security-server';

/**
 * UIAM codes after which a fresh token from the original credential succeeds. An ephemeral token
 * presented with the deprecated second factor (a shared secret) stops working five minutes after
 * it was first issued, well before its own expiry, and is renewed the same way.
 */
const EXPIRED_CODES: ReadonlySet<string | undefined> = new Set([
  UIAM_ERROR_CODES.TOKEN_EXPIRED,
  UIAM_ERROR_CODES.TOKEN_EPHEMERAL_DEPRECATED_SECOND_FACTOR_EXPIRED,
]);

/** Detects expired native ES or UIAM access tokens, not other authentication errors. */
export const isTokenExpiredError = (error: Error, grant = false): boolean => {
  if (Boom.isBoom(error)) {
    // UIAM keeps its parsed JSON body here, which can be `null`.
    const payload = error.output.payload as { error?: { code?: string } } | null;
    return error.output.statusCode === 401 && EXPIRED_CODES.has(payload?.error?.code);
  }

  if (!(error instanceof errors.ResponseError)) {
    return false;
  }

  const details = error.body?.error;
  if (error.statusCode === 401) {
    return (
      details?.reason === 'token expired' ||
      EXPIRED_CODES.has(details?.caused_by?.authentication_error_code)
    );
  }
  return (
    grant &&
    error.statusCode === 403 &&
    details?.reason === 'Failed to authenticate api key grant' &&
    details?.caused_by?.type === 'security_exception' &&
    (details.caused_by.reason === 'token expired' ||
      EXPIRED_CODES.has(details.caused_by.caused_by?.authentication_error_code))
  );
};
