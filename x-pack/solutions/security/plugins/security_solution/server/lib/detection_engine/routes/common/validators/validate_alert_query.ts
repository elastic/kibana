/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import * as i18n from '../../signals/translations';

export const MAX_ALERT_QUERY_SIZE_BYTES = 64 * 1024;
export const MAX_ALERT_QUERY_DEPTH = 10;

const exceedsDepth = (value: unknown, depth: number): boolean => {
  if (typeof value !== 'object' || value === null) return false;
  if (depth > MAX_ALERT_QUERY_DEPTH) return true;
  return Object.values(value).some((child) => exceedsDepth(child, depth + 1));
};

/**
 * Returns an error message when the query is too deeply nested or too large, otherwise `undefined`.
 * The depth check runs first and stops early, so the size check never serializes a hostile structure.
 */
export const validateAlertQuery = (query: Record<string, unknown>): string | undefined => {
  if (exceedsDepth(query, 1)) {
    return i18n.ALERT_QUERY_TOO_DEEP_VALIDATION_ERROR(MAX_ALERT_QUERY_DEPTH);
  }
  if (Buffer.byteLength(JSON.stringify(query)) > MAX_ALERT_QUERY_SIZE_BYTES) {
    return i18n.ALERT_QUERY_TOO_LARGE_VALIDATION_ERROR(MAX_ALERT_QUERY_SIZE_BYTES);
  }
};

/** True when the body selects alerts with exactly one of `ids` or `query`. */
export const hasExactlyOneAlertSelector = (body: object): boolean =>
  'ids' in body !== 'query' in body;
