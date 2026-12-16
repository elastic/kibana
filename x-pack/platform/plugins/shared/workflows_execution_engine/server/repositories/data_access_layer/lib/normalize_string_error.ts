/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { SerializedError } from '@kbn/workflows';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const parseStringError = (rawError: string): SerializedError => {
  try {
    const parsed: unknown = JSON.parse(rawError);
    if (isRecord(parsed) && typeof parsed.message === 'string') {
      return {
        ...parsed,
        type: typeof parsed.type === 'string' && parsed.type.length > 0 ? parsed.type : 'Error',
        message: parsed.message,
      } as SerializedError;
    }
  } catch {
    // Plain-text error string (not JSON).
  }

  return { type: 'Error', message: rawError };
};

/**
 * Normalizes a string `error` field (from a pre-TP `error: text` mapping) back
 * into a `SerializedError` object on read. Returns the original document
 * untouched when `error` is not a string.
 */
export function normalizeStringError<T extends object>(document: T): T {
  const rawError = (document as { error?: unknown }).error;
  if (typeof rawError !== 'string') {
    return document;
  }

  if (rawError.length === 0) {
    return {
      ...document,
      error: undefined,
    };
  }

  return {
    ...document,
    error: parseStringError(rawError),
  };
}

/** Normalizes string `error` fields on each search hit's `_source`. */
export function normalizeStringErrorInHits<T extends object>(
  response: estypes.SearchResponse<T>
): estypes.SearchResponse<T> {
  if (!response?.hits?.hits) {
    return response;
  }
  for (const hit of response.hits.hits) {
    if (hit._source) {
      hit._source = normalizeStringError(hit._source);
    }
  }
  return response;
}
