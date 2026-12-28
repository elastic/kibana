/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsqlQueryResponse, FieldValue } from '@elastic/elasticsearch/lib/api/types';
import type {
  Alert,
  AlertSuppressionRow,
  LastNotifiedRecord,
  AlreadyNotifiedRecord,
  SeriesSuppressionRow,
} from '../types';

/** A dispatchable alert events query row; `alert_url` is added when the row is parsed. */
export type DispatchableAlertEventRow = Omit<Alert, 'alert_url'>;

export const createDispatchableAlertEventsResponse = (
  alerts: DispatchableAlertEventRow[]
): EsqlQueryResponse => {
  return {
    columns: [
      { name: 'last_event_timestamp', type: 'date' },
      { name: 'rule_id', type: 'keyword' },
      { name: 'source', type: 'keyword' },
      { name: 'space_id', type: 'keyword' },
      { name: 'group_hash', type: 'keyword' },
      { name: 'alert_id', type: 'keyword' },
      { name: 'alert_status', type: 'keyword' },
      { name: 'severity', type: 'keyword' },
      { name: 'routing.tags', type: 'keyword' },
    ],
    values: alerts.map((alert) => [
      alert.last_event_timestamp,
      alert.rule_id,
      alert.source,
      alert.space_id,
      alert.group_hash,
      alert.alert_id,
      alert.alert_status,
      alert.severity ?? null,
      // A multi-value keyword comes back as an array, which `FieldValue` does not list.
      (alert.routing?.tags ?? null) as FieldValue,
    ]),
  };
};

export const createAlertSuppressionsResponse = (
  suppressions: AlertSuppressionRow[] = []
): EsqlQueryResponse => {
  return {
    columns: [
      { name: 'rule_id', type: 'keyword' },
      { name: 'group_hash', type: 'keyword' },
      { name: 'alert_id', type: 'keyword' },
      { name: 'should_suppress', type: 'boolean' },
      { name: 'last_ack_action', type: 'keyword' },
      { name: 'last_lifecycle_action', type: 'keyword' },
      { name: 'source', type: 'keyword' },
      { name: 'space_id', type: 'keyword' },
    ],
    values: suppressions.map((suppression) => [
      suppression.rule_id,
      suppression.group_hash,
      suppression.alert_id,
      suppression.should_suppress,
      suppression.last_ack_action ?? null,
      suppression.last_lifecycle_action ?? null,
      suppression.source,
      suppression.space_id,
    ]),
  };
};

export const createSeriesSuppressionsResponse = (
  suppressions: SeriesSuppressionRow[] = []
): EsqlQueryResponse => {
  return {
    columns: [
      { name: 'rule_id', type: 'keyword' },
      { name: 'group_hash', type: 'keyword' },
      { name: 'should_suppress', type: 'boolean' },
      { name: 'last_snooze_action', type: 'keyword' },
      { name: 'source', type: 'keyword' },
      { name: 'space_id', type: 'keyword' },
    ],
    values: suppressions.map((suppression) => [
      suppression.rule_id,
      suppression.group_hash,
      suppression.should_suppress,
      suppression.last_snooze_action ?? null,
      suppression.source,
      suppression.space_id,
    ]),
  };
};

export interface AlertDataRow {
  alert_id: string;
  data_json: string | null;
}

export const createAlertDataResponse = (rows: AlertDataRow[]): EsqlQueryResponse => {
  return {
    columns: [
      { name: 'alert_id', type: 'keyword' },
      { name: 'data_json', type: 'keyword' },
    ],
    values: rows.map((row) => [row.alert_id, row.data_json]),
  };
};

export const createLastNotifiedTimestampsResponse = (
  records: LastNotifiedRecord[] = []
): EsqlQueryResponse => {
  return {
    columns: [
      { name: 'action_group_id', type: 'keyword' },
      { name: 'last_notified', type: 'date' },
      { name: 'alert_status', type: 'keyword' },
    ],
    values: records.map((r) => [r.action_group_id, r.last_notified, r.alert_status ?? null]),
  };
};

export const createAlreadyNotifiedResponse = (
  records: AlreadyNotifiedRecord[] = []
): EsqlQueryResponse => {
  return {
    columns: [
      { name: 'action_group_id', type: 'keyword' },
      { name: 'alert_id', type: 'keyword' },
      { name: 'notified_through', type: 'date' },
    ],
    values: records.map((r) => [r.action_group_id, r.alert_id, r.notified_through]),
  };
};
