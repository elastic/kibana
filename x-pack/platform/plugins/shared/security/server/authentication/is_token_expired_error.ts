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
 * UIAM codes for a token that a new one from the same credential replaces. UIAM accepts an
 * ephemeral token presented with a deprecated second factor (a shared secret or forwarded client
 * SANs) for at most five minutes after issue, then rejects it with its own code instead of
 * TOKEN_EXPIRED, even when the token itself has not expired yet.
 */
const UIAM_TOKEN_EXPIRED_CODES: ReadonlySet<string | undefined> = new Set([
  UIAM_ERROR_CODES.TOKEN_EXPIRED,
  UIAM_ERROR_CODES.TOKEN_EPHEMERAL_DEPRECATED_SECOND_FACTOR_EXPIRED,
]);

/** Detects expired native ES or UIAM access tokens, not other authentication errors. */
export const isTokenExpiredError = (error: Error, grant = false): boolean => {
  if (Boom.isBoom(error)) {
    // UIAM keeps its parsed JSON body here, which can be `null`.
    const payload = error.output.payload as { error?: { code?: string } } | null;
    return error.output.statusCode === 401 && UIAM_TOKEN_EXPIRED_CODES.has(payload?.error?.code);
  }

  if (!(error instanceof errors.ResponseError)) {
    return false;
  }

  const details = error.body?.error;
  if (error.statusCode === 401) {
    return (
      details?.reason === 'token expired' ||
      UIAM_TOKEN_EXPIRED_CODES.has(details?.caused_by?.authentication_error_code)
    );
  }
  return (
    grant &&
    error.statusCode === 403 &&
    details?.reason === 'Failed to authenticate api key grant' &&
    details?.caused_by?.type === 'security_exception' &&
    (details.caused_by.reason === 'token expired' ||
      UIAM_TOKEN_EXPIRED_CODES.has(details.caused_by.caused_by?.authentication_error_code))
  );
};
