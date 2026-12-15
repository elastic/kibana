/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isBoom } from '@hapi/boom';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { SavedObjectError } from '@kbn/core-saved-objects-common';

import { FleetErrorWithStatusCode, isESClientError } from '../errors';

function getRequestStatusCode(error: Error): number | undefined {
  const esStatusCode = isESClientError(error) ? error.meta.statusCode : undefined;
  const boomStatusCode = isBoom(error) ? error.output.statusCode : undefined;

  // Saved Objects distinguishes a missing object from Elasticsearch/index unavailability.
  return esStatusCode === 404 ? (boomStatusCode ?? esStatusCode) : (esStatusCode ?? boomStatusCode);
}

export function rethrowPolicyLookupError(
  kind: 'agent' | 'package'
): (error: Error | SavedObjectError) => never {
  return (error) => {
    if (error instanceof Error && SavedObjectsErrorHelpers.isNotFoundError(error)) {
      throw error;
    }

    const statusCode = error instanceof Error ? getRequestStatusCode(error) : error.statusCode;
    // A backend authentication failure must not trigger a Kibana client logout.
    const responseStatusCode =
      typeof statusCode === 'number' &&
      Number.isInteger(statusCode) &&
      statusCode >= 400 &&
      statusCode < 600 &&
      statusCode !== 401
        ? statusCode
        : 500;

    throw new FleetErrorWithStatusCode(`Failed to retrieve ${kind} policy`, responseStatusCode);
  };
}
