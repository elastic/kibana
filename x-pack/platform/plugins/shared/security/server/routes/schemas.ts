/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod';
import { BooleanFromString } from '@kbn/zod-helpers/v4';

export { jsonFromString } from '@kbn/security-plugin-types-server';

export const booleanSchema = BooleanFromString.or(
  z
    .string()
    .max(64)
    .regex(/^\s*(?:true|false)\s*$/i)
    .transform((value) => value.trim().toLowerCase() === 'true')
).meta({ type: 'boolean', anyOf: undefined });

export const numberSchema = (min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER) =>
  z
    .union([
      z.number(),
      z
        .string()
        .max(64)
        .regex(/^\s*[+-]?(?:(?:\d+(?:\.\d*)?)|(?:\.\d+))(?:e[+-]?\d+)?\s*$/i),
    ])
    .pipe(z.coerce.number<string | number>().min(min).max(max))
    .meta({ type: 'number', anyOf: undefined });
