/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod';

/** Preserves config-schema's support for JSON strings in structured request fields. */
export const jsonFromString = <Schema extends z.ZodType>(schema: Schema) =>
  z.preprocess((value) => {
    if (typeof value !== 'string') {
      return value;
    }

    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }, schema);

/**
 * Preserves config-schema's coercion of the strings `'true'` and `'false'` (case-insensitive,
 * surrounding whitespace ignored) to booleans. Any other value reaches `schema` unchanged, so it is
 * rejected as before.
 */
export const booleanFromString = (schema: z.ZodBoolean = z.boolean()) =>
  z.preprocess((value) => {
    if (typeof value === 'string') {
      const normalized = value.trim().toLowerCase();
      if (normalized === 'true') {
        return true;
      }
      if (normalized === 'false') {
        return false;
      }
    }

    return value;
  }, schema);
