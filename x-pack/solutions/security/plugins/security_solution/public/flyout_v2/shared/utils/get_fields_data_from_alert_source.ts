/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { GetFieldsData } from '../hooks/use_get_fields_data';
import { ecsSliceToFlattenedDocument } from './ecs_slice_to_flattened_document';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Collects one-level flat keys such as `host.name` from `_source`, which is how a
 * `logsdb_columnar` index returns documents. Deeper keys such as `host.os.name` are left out.
 */
const collectFlatSlice = (
  source: Record<string, unknown>,
  prefix: string,
  nested: Record<string, unknown> | undefined
): Record<string, unknown> => {
  const slice: Record<string, unknown> = {};
  const keyPrefix = `${prefix}.`;
  for (const key of Object.keys(source)) {
    if (key.startsWith(keyPrefix)) {
      const field = key.slice(keyPrefix.length);
      if (field !== '' && !field.includes('.') && !(nested && field in nested)) {
        slice[field] = source[key];
      }
    }
  }
  return slice;
};

/**
 * Builds a {@link GetFieldsData} reader from alert/event `_source` so entity insight resolution
 * (`resolveHostNameForEntityInsightsWithFallback`, etc.) can read `host.name`, `user.name`, and
 * `@timestamp` the same way as document-details insights do via indexed fields.
 *
 * `host` and `user` are read from a nested object and from one-level flat keys (`host.name`).
 * When both shapes carry the same field, the nested object wins.
 */
export const createGetFieldsDataFromAlertSource = (
  source: Record<string, unknown> | undefined
): GetFieldsData => {
  const flat: Record<string, string> = {};

  if (isRecord(source)) {
    for (const prefix of ['host', 'user']) {
      const nested = isRecord(source[prefix])
        ? (source[prefix] as Record<string, unknown>)
        : undefined;
      Object.assign(
        flat,
        ecsSliceToFlattenedDocument(prefix, collectFlatSlice(source, prefix, nested)),
        ecsSliceToFlattenedDocument(prefix, nested)
      );
    }
    const ts = source['@timestamp'];
    if (typeof ts === 'string') {
      flat['@timestamp'] = ts;
    }
  }

  return (field: string) => flat[field] ?? undefined;
};
