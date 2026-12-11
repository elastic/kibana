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
 * Throws a retryable 503 `ALERTING_NOT_READY` unless every resource is ready, without waiting:
 * initialization can retry for minutes, which a request must not sit through.
 */
export const assertResourcesReady = (
  resourceManager: Pick<ResourceManagerContract, 'isReady'>,
  keys: readonly string[]
): void => {
  if (keys.every((key) => resourceManager.isReady(key))) {
    return;
  }

  throw Boom.serverUnavailable('Alerting is not ready yet. Retry the request later.', {
    code: ALERTING_ERROR_CODES.ALERTING_NOT_READY,
  });
};
