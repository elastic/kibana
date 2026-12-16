/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createFailError } from '@kbn/dev-cli-errors';

const messageOf = (reason: unknown): string =>
  reason instanceof Error ? reason.message : String(reason);

/** Runs every task, then reports failures after the whole batch has settled. */
export const all = async (tasks: ReadonlyArray<Promise<void>>): Promise<void> => {
  const results = await Promise.allSettled(tasks);
  const failures = results.flatMap((result) =>
    result.status === 'rejected' ? [result.reason] : []
  );
  if (failures.length === 0) {
    return;
  }
  if (failures.length === 1) {
    throw failures[0];
  }
  throw createFailError(failures.map(messageOf).join('\n'));
};
