/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CorpusRecord } from '@kbn/alert-triage-testbed';
import type { Arrival } from './alert_document';

export const recordOf = (overrides: Partial<CorpusRecord> = {}): CorpusRecord => ({
  id: 'record-1',
  scenarioId: 'scenario-1',
  truth: 'benign',
  provenance: 'llm-drafted',
  split: 'dev',
  kind: 'aws',
  rule: {
    source: 'custom',
    uuid: 'corpus-rule',
    name: 'Synthetic key rule',
    description: 'A synthetic rule for tests.',
    type: 'query',
    mitre: [],
  },
  alert: {
    '@timestamp': '2020-01-01T00:00:00.000Z',
    'kibana.alert.workflow_tags': ['from-preview'],
    'kibana.alert.severity': 'critical',
    'kibana.alert.risk_score': 99,
    'user.name': 'synthetic-user',
    'host.name': 'synthetic-host',
    'cloud.provider': 'aws',
  },
  variant: { kind: 'base', changedIndicators: [] },
  derivedFromContext: false,
  contextTruncated: false,
  provisional: false,
  origin: 'test',
  ...overrides,
});

export const arrivalOf = (overrides: Partial<Arrival> = {}): Arrival => ({
  id: 'arrival-1',
  atMs: 3 * 60 * 60 * 1000,
  ruleId: 'profile-rule',
  severity: 'medium',
  riskScore: 47,
  kind: 'cloud',
  keyId: 'key-1',
  truth: 'benign',
  recordId: 'record-1',
  ...overrides,
});
