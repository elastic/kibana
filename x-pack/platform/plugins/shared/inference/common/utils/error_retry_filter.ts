/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  type ChatCompleteRetryConfiguration,
  isInferenceProviderError,
  isToolValidationError,
  isInferenceRequestAbortedError,
} from '@kbn/inference-common';
import { RENDER_LIMIT_ERROR_CODE } from '../prompt/mustache_render_limit_error';

const STATUS_NO_RETRY = [
  400, // Bad Request
  401, // Unauthorized
  402, // Payment Required
  403, // Forbidden
  404, // Not Found
  405, // Method Not Allowed
  406, // Not Acceptable
  407, // Proxy Authentication Required
  409, // Conflict
];

interface ErrorWithCode {
  code?: string;
  body?: { code?: string };
}

// A render-limit rejection is deterministic, so retrying only repeats the work and fails again. The
// code is read off the error or, for the non-streaming client, off the serialized HTTP body.
const isRenderLimitError = (err: Error | null | undefined): boolean => {
  const { code, body } = (err ?? {}) as ErrorWithCode;
  return (code ?? body?.code) === RENDER_LIMIT_ERROR_CODE;
};

const retryAll = (err: Error) => !isRenderLimitError(err);

const isRecoverable = (err: any) => {
  if (isRenderLimitError(err)) {
    return false;
  }
  // Resending the identical request rarely fixes malformed tool calls; callers recover
  // by sending the validation error back to the model instead.
  if (isToolValidationError(err)) {
    return false;
  }
  if (isInferenceRequestAbortedError(err)) {
    return true;
  }
  if (err?.name === 'TimeoutError') {
    return true;
  }
  if (isInferenceProviderError(err)) {
    const status = err.status;
    if (status && STATUS_NO_RETRY.includes(status)) {
      return false;
    }
    return true;
  }

  return false;
};

export const getRetryFilter = (
  retryOn: ChatCompleteRetryConfiguration['retryOn'] = 'auto'
): ((err: Error) => boolean) => {
  if (typeof retryOn === 'function') {
    return retryOn;
  }
  if (retryOn === 'all') {
    return retryAll;
  }
  return isRecoverable;
};
