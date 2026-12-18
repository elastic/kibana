/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';

export const parseJsonString = (value: unknown): unknown => {
  if (typeof value !== 'string') {
    return value;
  }

  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
};

export const safeNumberSchema = lazySchema(() =>
  z
    .union([z.number(), z.string().trim().min(1)])
    .pipe(
      z.coerce.number<string | number>().min(Number.MIN_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER)
    )
);

export const booleanFromStringSchema = lazySchema(() =>
  z.preprocess(
    (value) =>
      typeof value === 'string' && /^(true|false)$/i.test(value)
        ? value.toLowerCase() === 'true'
        : value,
    z.boolean()
  )
);
