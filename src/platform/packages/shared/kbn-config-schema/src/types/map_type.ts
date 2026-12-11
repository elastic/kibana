/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import typeDetect from 'type-detect';
import { SchemaTypeError, SchemaTypesError } from '../errors';
import { internals } from '../internals';
import {
  META_FIELD_X_OAS_GET_ADDITIONAL_PROPERTIES,
  META_FIELD_X_OAS_MAX_PROPERTIES,
  META_FIELD_X_OAS_MIN_PROPERTIES,
} from '../oas_meta_fields';
import type { TypeOptions, ExtendsDeepOptions, UnknownOptions } from './type';
import { Type } from './type';

export type MapOfOptions<K, V> = TypeOptions<Map<K, V>> &
  UnknownOptions & {
    /** Minimum number of entries the input must have. */
    minSize?: number;
    /** Maximum number of entries the input can have. Checked before validating any entry. */
    maxSize?: number;
  };

export class MapOfType<K, V> extends Type<Map<K, V>> {
  private readonly keyType: Type<K>;
  private readonly valueType: Type<V>;
  private readonly mapOptions: MapOfOptions<K, V>;

  constructor(keyType: Type<K>, valueType: Type<V>, options: MapOfOptions<K, V> = {}) {
    options = { ...options };
    const defaultValue = options.defaultValue;
    super(
      () => {
        const { minSize, maxSize } = options;
        let schema = internals.map();

        if (maxSize !== undefined) {
          schema = schema.max(maxSize).meta({ [META_FIELD_X_OAS_MAX_PROPERTIES]: maxSize });
        }

        if (minSize !== undefined) {
          schema = schema.min(minSize).meta({ [META_FIELD_X_OAS_MIN_PROPERTIES]: minSize });
        }

        schema = schema.entries(keyType.getSchema(), valueType.getSchema()).meta({
          [META_FIELD_X_OAS_GET_ADDITIONAL_PROPERTIES]: () => valueType.getSchema(),
        });

        // Only set stripUnknown if we have an explicit value of unknowns
        const { unknowns } = options;
        if (unknowns) {
          schema = schema.options({ stripUnknown: { objects: unknowns === 'ignore' } });
        }
        return schema;
      },
      {
        ...options,
        // Joi clones default values with `Hoek.clone`, and there is bug in cloning
        // of Map/Set/Promise/Error: https://github.com/hapijs/hoek/issues/228.
        // The only way to avoid cloning and hence the bug is to use function for
        // default value instead.
        defaultValue: defaultValue instanceof Map ? () => defaultValue : defaultValue,
      }
    );
    this.keyType = keyType;
    this.valueType = valueType;
    this.mapOptions = options;
  }

  public extendsDeep(options: ExtendsDeepOptions) {
    return new MapOfType(
      this.keyType.extendsDeep(options),
      this.valueType.extendsDeep(options),
      this.mapOptions
    );
  }

  protected handleError(
    type: string,
    { entryKey, reason, value, limit, size }: Record<string, any>,
    path: string[]
  ) {
    switch (type) {
      case 'any.required':
      case 'map.base':
        return `expected value of type [Map] or [object] but got [${typeDetect(value)}]`;
      case 'map.parse':
        return `could not parse map value from json input`;
      case 'map.min':
        return `map size is [${size}], but cannot be smaller than [${limit}]`;
      case 'map.max':
        return `map size is [${size}], but cannot be greater than [${limit}]`;
      case 'map.key':
      case 'map.value':
        const childPathWithIndex = path.slice();
        childPathWithIndex.splice(
          path.length,
          0,
          // If `key` validation failed, let's stress that to make error more obvious.
          type === 'map.key' ? `key("${entryKey}")` : entryKey.toString(),
          // Error could have happened deep inside value/key schema and error message should
          // include full path.
          ...(reason instanceof SchemaTypeError ? reason.path : [])
        );

        return reason instanceof SchemaTypesError
          ? new SchemaTypesError(reason, childPathWithIndex, reason.errors)
          : new SchemaTypeError(reason, childPathWithIndex);
    }
  }
}
