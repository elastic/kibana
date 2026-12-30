/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import typeDetect from 'type-detect';
import { internals } from '../internals';
import { META_FIELD_X_OAS_INTEGER } from '../oas_meta_fields';
import type { TypeOptions } from './type';
import { Type } from './type';

export type NumberOptions = TypeOptions<number> & {
  meta?: {
    /** Document this number as an integer in OpenAPI without changing runtime validation. */
    integer?: boolean;
  };
  min?: number;
  max?: number;
  /**
   * When set to true, will accept unsafe numbers (integers > 2^53).
   * Otherwise, unsafe numbers will fail validation.
   * Default: `false`
   */
  unsafe?: boolean;
};

export class NumberType extends Type<number> {
  constructor(options: NumberOptions = {}) {
    options = { ...options };
    super(() => {
      let schema = internals.number();
      if (options.min !== undefined) {
        schema = schema.min(options.min);
      }
      if (options.max !== undefined) {
        schema = schema.max(options.max);
      }
      if (options.unsafe === true) {
        schema = schema.unsafe(true);
      }
      if (options.meta?.integer) {
        schema = schema.meta({ [META_FIELD_X_OAS_INTEGER]: true });
      }
      return schema;
    }, options);
  }

  protected handleError(type: string, { limit, value }: Record<string, any>) {
    switch (type) {
      case 'any.required':
      case 'number.base':
        return `expected value of type [number] but got [${typeDetect(value)}]`;
      case 'number.min':
        return `Value must be equal to or greater than [${limit}].`;
      case 'number.max':
        return `Value must be equal to or lower than [${limit}].`;
    }
  }
}
