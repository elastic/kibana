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

// One-level flat keys such as `host.name`, which is how a `logsdb_columnar` index returns documents.
const collectFlatSlice = (
  source: Record<string, unknown>,
  prefix: string
): Record<string, unknown> => {
  const keyPrefix = `${prefix}.`;
  return Object.fromEntries(
    Object.entries(source)
      .filter(([key]) => key.startsWith(keyPrefix) && !key.includes('.', keyPrefix.length))
      .map(([key, value]) => [key.slice(keyPrefix.length), value])
  );
};

/**
 * Builds a {@link GetFieldsData} reader from alert/event `_source` so entity insight resolution
 * (`resolveHostNameForEntityInsightsWithFallback`, etc.) can read `host.name`, `user.name`, and
 * `@timestamp` the same way as document-details insights do via indexed fields. A flat key
 * (`host.name`) wins over the nested object, as it does in the entity store EUID reader.
 */
export const createGetFieldsDataFromAlertSource = (
  source: Record<string, unknown> | undefined
): GetFieldsData => {
  const flat: Record<string, string> = {};

  if (isRecord(source)) {
    for (const prefix of ['host', 'user'] as const) {
      const nested = source[prefix];
      Object.assign(
        flat,
        ecsSliceToFlattenedDocument(prefix, isRecord(nested) ? nested : undefined),
        ecsSliceToFlattenedDocument(prefix, collectFlatSlice(source, prefix))
      );
    }
    const ts = source['@timestamp'];
    if (typeof ts === 'string') {
      flat['@timestamp'] = ts;
    }
  }

  return (field: string) => flat[field] ?? undefined;
};
