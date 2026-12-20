/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isPlainObject } from 'lodash';
import { hasTopHits } from './remove_acl_from_top_hits';
import { FIELD_PATH_MAP_KEYS, FIELD_PATH_VALUE_KEYS } from './validation';

const NAMESPACE_FIELDS = ['namespace', 'namespaces'];
// The repository does not rewrite `range` keys, so they are only checked here.
const FIELD_MAP_KEYS = [...FIELD_PATH_MAP_KEYS, 'range'];

// Only bare (`namespaces`) and type-prefixed (`dashboard.namespaces`) root fields are blocked;
// `{type}.attributes.namespace` is a type's own attribute and stays allowed.
const isNamespaceField = (fieldPath: string): boolean => {
  const segments = fieldPath.split('.');
  return segments.length <= 2 && NAMESPACE_FIELDS.includes(segments.at(-1) ?? '');
};

const collectFieldPaths = (value: unknown, parentKey?: string): string[] => {
  if (Array.isArray(value)) {
    return value.flatMap((item) => collectFieldPaths(item, parentKey));
  }
  if (!isPlainObject(value)) {
    return [];
  }
  const isFieldMap = parentKey !== undefined && FIELD_MAP_KEYS.includes(parentKey);
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) => [
    ...(isFieldMap ? [key] : []),
    ...(FIELD_PATH_VALUE_KEYS.includes(key) && typeof child === 'string' ? [child] : []),
    ...collectFieldPaths(child, key),
  ]);
};

/**
 * Returns why the given `_find` HTTP aggregations are rejected, or `undefined` when they are allowed.
 */
export const getUnsupportedFindAggsReason = (aggs: unknown): string | undefined => {
  if (hasTopHits(aggs)) {
    return 'Invalid aggregation: top_hits aggregations are not supported by this API';
  }
  const namespaceField = collectFieldPaths(aggs).find(isNamespaceField);
  return namespaceField
    ? `Invalid aggregation: aggregating on [${namespaceField}] is not supported by this API`
    : undefined;
};
