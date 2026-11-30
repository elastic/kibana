/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { TrailAlertInput } from '../group_alerts';

/** Most ids one Elasticsearch request carries; a batch holds at most 100 alerts. */
export const MAX_ALERT_IDS_PER_READ = 100;

const ALERT_FIELDS = {
  timestamp: '@timestamp',
  tags: 'kibana.alert.workflow_tags',
  status: 'kibana.alert.workflow_status',
  ruleName: 'kibana.alert.rule.name',
  severity: 'kibana.alert.severity',
} as const;

export interface AlertDocument {
  alert: TrailAlertInput;
  /** The alert's `@timestamp` as an ISO string; `undefined` when absent or unparsable. */
  timestamp?: string;
}

/** A dotted field, whether `_source` stores it flat (`a.b.c`) or nested (`{ a: { b: { c } } }`). */
const readField = (source: Record<string, unknown>, field: string): unknown => {
  if (field in source) return source[field];
  return field
    .split('.')
    .reduce<unknown>(
      (value, key) =>
        typeof value === 'object' && value !== null && !Array.isArray(value)
          ? (value as Record<string, unknown>)[key]
          : undefined,
      source
    );
};

const toTags = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.filter((tag): tag is string => typeof tag === 'string');
  return typeof value === 'string' ? [value] : [];
};

const toIsoTimestamp = (value: unknown): string | undefined => {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? undefined : new Date(time).toISOString();
};

const optionalString = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

/**
 * Reads alerts by id from the space's alerts index with the caller's own (request-scoped)
 * client. An alert that is not found, or is not visible to the caller, is absent from the result.
 * Results follow the order of `ids`.
 */
export const readAlertDocuments = async (
  esClient: ElasticsearchClient,
  spaceId: string,
  ids: string[]
): Promise<AlertDocument[]> => {
  const uniqueIds = [...new Set(ids)];
  const found = new Map<string, AlertDocument>();

  for (let start = 0; start < uniqueIds.length; start += MAX_ALERT_IDS_PER_READ) {
    const chunk = uniqueIds.slice(start, start + MAX_ALERT_IDS_PER_READ);
    const response = await esClient.search<Record<string, unknown>>({
      index: `.alerts-security.alerts-${spaceId}`,
      size: chunk.length,
      query: { ids: { values: chunk } },
      _source: Object.values(ALERT_FIELDS),
    });

    for (const { _id, _source = {} } of response.hits.hits) {
      if (_id === undefined) continue;
      found.set(_id, {
        alert: {
          id: _id,
          tags: toTags(readField(_source, ALERT_FIELDS.tags)),
          ruleName: optionalString(readField(_source, ALERT_FIELDS.ruleName)),
          severity: optionalString(readField(_source, ALERT_FIELDS.severity)),
        },
        timestamp: toIsoTimestamp(readField(_source, ALERT_FIELDS.timestamp)),
      });
    }
  }

  return uniqueIds.flatMap((id) => {
    const document = found.get(id);
    return document ? [document] : [];
  });
};

export const readAlerts = async (
  esClient: ElasticsearchClient,
  spaceId: string,
  ids: string[]
): Promise<TrailAlertInput[]> =>
  (await readAlertDocuments(esClient, spaceId, ids)).map(({ alert }) => alert);
