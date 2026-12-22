/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALERT_ANALYSIS_FIELDS } from '@kbn/workflows/managed';
import type { CorpusRecord } from '@kbn/alert-triage-testbed';
import type { drawArrivals } from '@kbn/alert-triage-eval-runner';

export type Arrival = ReturnType<typeof drawArrivals>[number];

export const RUN_TAG_PREFIX = 'e2e-run:';

export const runTagOf = (runId: string): string => `${RUN_TAG_PREFIX}${runId}`;

export const WORKER_READ_FIELDS: readonly string[] = [
  ...new Set([...ALERT_ANALYSIS_FIELDS, 'host.id', 'host.name', 'user.name', 'process.executable']),
];

export interface BuildAlertOptions {
  record: CorpusRecord;
  arrival: Arrival;
  runId: string;
  timestamp: string;
  spaceId?: string;
}

export interface BuiltAlert {
  id: string;
  document: Record<string, unknown>;
  absentFields: string[];
}

export const buildAlertDocument = ({
  record,
  arrival,
  runId,
  timestamp,
  spaceId = 'default',
}: BuildAlertOptions): BuiltAlert => {
  const id = `${runId}-${arrival.id}`;
  const document: Record<string, unknown> = {
    ...record.alert,
    '@timestamp': timestamp,
    'kibana.space_ids': [spaceId],
    'kibana.alert.uuid': id,
    'kibana.alert.rule.uuid': arrival.ruleId,
    'kibana.alert.rule.name': record.rule.name,
    'kibana.alert.workflow_status': 'open',
    'kibana.alert.workflow_tags': [runTagOf(runId)],
    'kibana.alert.severity': arrival.severity,
    'kibana.alert.risk_score': arrival.riskScore,
  };
  const absentFields = WORKER_READ_FIELDS.filter((field) => !(field in document));
  return { id, document, absentFields };
};
