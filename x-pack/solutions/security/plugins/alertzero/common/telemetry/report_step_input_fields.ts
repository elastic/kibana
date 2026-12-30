/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { MAX_REPORTED_COUNT } from '../step_types/report_worker_outcome_step';

const INTEGER_STRING = /^\d+$/;

/** Liquid renders a missing value as `''`; treat it (and `null`) as absent. */
export const toAbsent = (value: unknown): unknown =>
  value === '' || value === null ? undefined : value;

/** Also accepts the integer text a `{{ }}` template renders. */
const toCount = (value: unknown): unknown => {
  const present = toAbsent(value);
  return typeof present === 'string' && INTEGER_STRING.test(present) ? Number(present) : present;
};

/** Also accepts the `true` / `false` text a `{{ }}` template renders. */
const toFlag = (value: unknown): unknown => {
  const present = toAbsent(value);
  if (present === 'true') {
    return true;
  }
  if (present === 'false') {
    return false;
  }
  return present;
};

export const countInput = (description: string) =>
  z
    .preprocess(toCount, z.number().int().min(0).max(MAX_REPORTED_COUNT).default(0))
    .describe(description);

export const flagInput = (description: string) =>
  z.preprocess(toFlag, z.boolean().default(false)).describe(description);
