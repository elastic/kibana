/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { ALERTING_ERROR_CODES } from '../../errors/error_codes';
import type { ResourceManagerContract } from './resource_manager';

/**
 * Returns when every resource is ready, without waiting: initialization can retry for minutes,
 * which a request must not sit through. Throws the error of a failed resource, or a retryable
 * 503 `ALERTING_NOT_READY` while a resource is still initializing.
 */
export const assertResourcesReady = (
  resourceManager: Pick<ResourceManagerContract, 'isReady' | 'getInitializationError'>,
  keys: readonly string[]
): void => {
  const notReady = keys.filter((key) => !resourceManager.isReady(key));
  if (notReady.length === 0) {
    return;
  }

  for (const key of notReady) {
    const error = resourceManager.getInitializationError(key);
    if (error) {
      throw error;
    }
  }

  throw Boom.serverUnavailable('Alerting is not ready yet. Retry the request later.', {
    code: ALERTING_ERROR_CODES.ALERTING_NOT_READY,
  });
};
