/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectError } from '@kbn/core-saved-objects-common';
import type { Logger } from '@kbn/logging';

import { FleetErrorWithStatusCode } from '../errors';

export function createPolicyLookupItemError(
  kind: 'agent' | 'package',
  id: string,
  error: SavedObjectError,
  logger: Logger
): FleetErrorWithStatusCode<SavedObjectError> {
  const { statusCode } = error;
  logger.error(`Failed to retrieve ${kind} policy [${id}]: ${statusCode} ${error.message}`);
  const responseStatusCode =
    Number.isInteger(statusCode) && statusCode >= 400 && statusCode < 600 ? statusCode : 500;

  return new FleetErrorWithStatusCode(error.message, responseStatusCode, error);
}
