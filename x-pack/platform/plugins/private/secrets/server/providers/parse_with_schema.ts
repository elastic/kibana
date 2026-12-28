/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ValidationError } from '@kbn/config-schema';
import type { Type } from '@kbn/config-schema';
import { SecretValidationError } from '@kbn/secrets';

/** Checks a value against a schema, and throws `SecretValidationError` naming what was checked when it does not match. */
export const parseWithSchema = <T>({
  schema,
  value,
  what,
}: {
  schema: Type<T>;
  value: unknown;
  /** Names the value in the error message, such as `AWS SSM provider config`. */
  what: string;
}): T => {
  try {
    return schema.validate(value);
  } catch (error) {
    if (error instanceof ValidationError) {
      throw new SecretValidationError(`Invalid ${what}: ${error.message}`);
    }
    throw error;
  }
};
