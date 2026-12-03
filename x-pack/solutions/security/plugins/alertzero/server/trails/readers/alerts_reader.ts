/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TRAIL_EVIDENCE_BOUNDS, TRAIL_EVIDENCE_FIELDS } from '@kbn/alertzero-common';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { TrailAlertInput } from '../group_alerts';
import { cutText } from './cut_text';

/** Most ids one Elasticsearch request carries; a batch holds at most 100 alerts. */
export const MAX_ALERT_IDS_PER_READ = 100;

const ALERT_FIELDS = {
  timestamp: '@timestamp',
  tags: 'kibana.alert.workflow_tags',
  status: 'kibana.alert.workflow_status',
  ruleName: 'kibana.alert.rule.name',
  ruleId: 'kibana.alert.rule.uuid',
  severity: 'kibana.alert.severity',
} as const;

export interface AlertDocument {
  alert: TrailAlertInput;
  /** The alert's `@timestamp` as an ISO string; `undefined` when absent or unparsable. */
  timestamp?: string;
  /**
   * The curated evidence fields the alert has, in display order, each value cut to the cap. Set only
   * when the read asked for them with `evidenceFields`.
   */
  evidenceFields?: Array<{ key: string; value: string }>;
}

export interface ReadAlertDocumentsOptions {
  /** Also read the curated ECS fields of `TRAIL_EVIDENCE_FIELDS`; off by default. */
  evidenceFields?: boolean;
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
 * A curated field's text: a non-empty string, or the non-empty strings of an array joined with
 * ", " (ECS keeps `event.category` and similar fields as arrays). Any other value type is skipped.
 */
const toEvidenceText = (value: unknown): string | undefined => {
  const text = Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.length > 0).join(', ')
    : value;
  return typeof text === 'string' && text.length > 0 ? text : undefined;
};

/** The curated fields the alert holds as text, each value cut to the cap (a cut value ends in a marker). */
const toEvidenceFields = (source: Record<string, unknown>): Array<{ key: string; value: string }> =>
  TRAIL_EVIDENCE_FIELDS.flatMap(({ key, field }) => {
    const text = toEvidenceText(readField(source, field));
    return text === undefined
      ? []
      : [{ key, value: cutText(text, TRAIL_EVIDENCE_BOUNDS.maxValueLength) }];
  }).slice(0, TRAIL_EVIDENCE_BOUNDS.maxFieldsPerAlert);

/**
 * Reads alerts by id from the space's alerts index with the caller's own (request-scoped)
 * client. An alert that is not found, or is not visible to the caller, is absent from the result.
 * Results follow the order of `ids`.
 */
export const readAlertDocuments = async (
  esClient: ElasticsearchClient,
  spaceId: string,
  ids: string[],
  { evidenceFields = false }: ReadAlertDocumentsOptions = {}
): Promise<AlertDocument[]> => {
  const sourceFields = [
    ...Object.values(ALERT_FIELDS),
    ...(evidenceFields ? TRAIL_EVIDENCE_FIELDS.map(({ field }) => field) : []),
  ];
  const uniqueIds = [...new Set(ids)];
  const found = new Map<string, AlertDocument>();

  for (let start = 0; start < uniqueIds.length; start += MAX_ALERT_IDS_PER_READ) {
    const chunk = uniqueIds.slice(start, start + MAX_ALERT_IDS_PER_READ);
    const response = await esClient.search<Record<string, unknown>>({
      index: `.alerts-security.alerts-${spaceId}`,
      size: chunk.length,
      query: { ids: { values: chunk } },
      _source: sourceFields,
    });

    for (const { _id, _source = {} } of response.hits.hits) {
      if (_id === undefined) continue;
      found.set(_id, {
        alert: {
          id: _id,
          tags: toTags(readField(_source, ALERT_FIELDS.tags)),
          ruleName: optionalString(readField(_source, ALERT_FIELDS.ruleName)),
          ruleId: optionalString(readField(_source, ALERT_FIELDS.ruleId)),
          severity: optionalString(readField(_source, ALERT_FIELDS.severity)),
        },
        timestamp: toIsoTimestamp(readField(_source, ALERT_FIELDS.timestamp)),
        ...(evidenceFields ? { evidenceFields: toEvidenceFields(_source) } : {}),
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
