/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { convertCamelCasedKeysToSnakeCase } from '@kbn/presentation-publishing';
import { transformSourceOut } from './transform_source_out';
import { transformStyleOut } from './transform_style_out';
import type { StoredLayer } from '../../server';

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
      transformed.sourceDescriptor = transformSourceOut(
        transformed.sourceDescriptor
      ) as typeof transformed.sourceDescriptor;
    }
    if ('joins' in transformed && Array.isArray(transformed.joins)) {
      transformed.joins = transformed.joins.map((join) =>
        join.right ? { ...join, right: transformSourceOut(join.right) as typeof join.right } : join
      );
    }
    return transformed;
  });
}
