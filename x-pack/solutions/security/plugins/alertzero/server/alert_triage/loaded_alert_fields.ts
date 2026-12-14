/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALERT_ANALYSIS_FIELDS } from '@kbn/workflows/managed';
import { PATTERN_KEY_FIELDS } from './pattern_key';

/**
 * What `triage.loadAlerts` fetches of each alert: the fields Alert Analysis reads, the pattern keys,
 * the proposal text and the entity ids. Leaf paths only, so a large object such as `process.args`
 * never travels. The exception is the `Esql.*` columns of an ES|QL alert, which only the analysis
 * prompt shows.
 */
export const LOADED_ALERT_FIELDS: readonly string[] = [
  ...new Set([
    ...ALERT_ANALYSIS_FIELDS,
    ...PATTERN_KEY_FIELDS,
    'host.id',
    'host.name',
    'user.name',
    'process.executable',
  ]),
];

/**
 * What `loadAlertsByIds` fetches, and what `triage.loadAlerts` falls back to when a batch is over
 * its byte budget.
 */
export const LOADED_ALERT_FIELDS_WITHOUT_ESQL: readonly string[] = LOADED_ALERT_FIELDS.filter(
  (field) => field !== 'Esql.*'
);
