/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from 'zod/v4';
import { isoDateTime } from '../iso_datetime';
import type { JsonSchema } from './types';
import { applyPattern } from './re2_pattern';
import type { UnsupportedPatternMode } from './re2_pattern';

const applyStringConstraints = <T extends z._ZodString>(
  zs: T,
  schema: JsonSchema,
  unsupportedPattern?: UnsupportedPatternMode
): T => {
  let result = zs;
  if (schema.minLength !== undefined) {
    result = result.min(schema.minLength) as T;
  }
  if (schema.maxLength !== undefined) {
    // Abort so an oversized value never reaches the pattern check.
    result = result.max(schema.maxLength, { abort: true }) as T;
  }
  if (schema.pattern) {
    result = applyPattern(result, schema.pattern, unsupportedPattern);
  }
  return result;
};

export function parseString(
  schema: JsonSchema,
  unsupportedPattern?: UnsupportedPatternMode
): z.ZodType {
  // z.url() returns ZodURL, not ZodString, so it can't share the format switch below.
  if (schema.format === 'uri') {
    return applyStringConstraints(z.url(), schema, unsupportedPattern);
  }

  let zs = applyStringConstraints(z.string(), schema, unsupportedPattern);

  if (schema.format) {
    switch (schema.format) {
      case 'email':
        zs = zs.email();
        break;
      case 'uuid':
        zs = zs.uuid();
        break;
      case 'date-time':
        return applyStringConstraints(isoDateTime(), schema, unsupportedPattern);
      case 'date':
        zs = zs.date();
        break;
      case 'time':
        zs = zs.time();
        break;
      // Other formats are ignored (no built-in Zod validation)
    }
  }

  return zs;
}
