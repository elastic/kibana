/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ZodError, z } from '@kbn/zod/v4';

const MAX_ERRORS = 5;

export function stringifyZodError(err: ZodError<any>) {
  const errorMessages: string[] = [];

  const queue: QueuedIssue[] = err.issues.map((issue) => ({ issue, parentPath: [] }));

  // Recursively traverse all issues
  while (queue.length > 0) {
    const { issue, parentPath } = queue.shift()!;
    const path = [...parentPath, ...issue.path];

    // If the issue is an invalid union, we need to traverse all issues in the
    // "errors" array. Their paths are relative to the union, so the union's path
    // is carried along. When errors is empty (e.g. no matching discriminator in a
    // discriminated union), use the issue's own message instead.
    if (issue.code === 'invalid_union' && issue.errors.length > 0) {
      queue.push(
        ...issue.errors.flat().map((childIssue) => ({ issue: childIssue, parentPath: path }))
      );

      continue;
    }

    errorMessages.push(stringifyIssue(path, issue.message));
  }

  const extraErrorCount = errorMessages.length - MAX_ERRORS;

  if (extraErrorCount > 0) {
    errorMessages.splice(MAX_ERRORS);
    errorMessages.push(`and ${extraErrorCount} more`);
  }

  return errorMessages.join(', ');
}

interface QueuedIssue {
  issue: z.core.$ZodIssue;
  parentPath: PropertyKey[];
}

function stringifyIssue(path: PropertyKey[], message: string) {
  if (path.length === 0) {
    return message;
  }

  return `${path.map(String).join('.')}: ${message}`;
}
