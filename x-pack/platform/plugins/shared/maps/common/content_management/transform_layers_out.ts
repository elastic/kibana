/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { convertCamelCasedKeysToSnakeCase } from '@kbn/presentation-publishing';
import { SOURCE_TYPES } from '../constants';
import type { ESQLSourceDescriptor } from '../descriptor_types';
import { transformStyleOut } from './transform_style_out';
import { isMapsOwnedSource } from './is_maps_owned_source';
import type { StoredLayer } from '../../server';

// Query state contains Elasticsearch DSL. Keys must be returned as stored.
const SKIP_SNAKE_CASE_KEYS = ['query', 'whereQuery'] as const;

export function transformLayersOut(layers: StoredLayer[]) {
  return layers.map((layer) => {
    const transformed = { ...layer };
    if ('style' in layer) {
      const style = transformStyleOut(layer.type, layer.style);
      if (style) {
        (transformed as { style?: unknown }).style = style;
      } else {
        delete (transformed as { style?: unknown }).style;
      }
    }
    if ('sourceDescriptor' in transformed && transformed.sourceDescriptor) {
      const source = transformed.sourceDescriptor as { type?: string };
      if (source.type === SOURCE_TYPES.ESQL) {
        const { columns, dataViewId, ...restOfSource } = source as ESQLSourceDescriptor & {
          columns?: unknown;
          dataViewId?: string;
        };
        transformed.sourceDescriptor = restOfSource;
      }
      if (isMapsOwnedSource(transformed.sourceDescriptor)) {
        transformed.sourceDescriptor = convertCamelCasedKeysToSnakeCase(
          transformed.sourceDescriptor,
          SKIP_SNAKE_CASE_KEYS
        ) as typeof transformed.sourceDescriptor;
      }
    }
    if ('joins' in transformed && Array.isArray(transformed.joins)) {
      transformed.joins = transformed.joins.map((join) =>
        join.right && isMapsOwnedSource(join.right)
          ? {
              ...join,
              right: convertCamelCasedKeysToSnakeCase(
                join.right,
                SKIP_SNAKE_CASE_KEYS
              ) as typeof join.right,
            }
          : join
      );
    }
    return transformed;
  });
}
