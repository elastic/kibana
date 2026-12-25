/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CorpusRecord } from './schema';

export const attackRecord = (overrides: Partial<CorpusRecord> = {}): CorpusRecord => ({
  id: 'attack-1',
  scenarioId: 'scenario-attack',
  truth: 'attack',
  provenance: 'authored',
  split: 'test',
  kind: 'okta',
  rule: {
    source: 'custom',
    uuid: 'rule-1',
    name: 'Okta Admin Role Assigned to User',
    description: 'Detects an admin role assigned outside change windows.',
    type: 'query',
    query: 'event.dataset: okta.system and event.action: "user.account.privilege.grant"',
    mitre: [{ tactic: 'Privilege Escalation', technique: 'Valid Accounts' }],
  },
  alert: { 'user.name': 'mallory', 'user.target.name': 'mallory', 'source.ip': '192.0.2.10' },
  variant: { kind: 'base', changedIndicators: [] },
  derivedFromContext: false,
  contextTruncated: false,
  provisional: false,
  origin: 'test',
  ...overrides,
});

export const twinRecord = (overrides: Partial<CorpusRecord> = {}): CorpusRecord => ({
  ...attackRecord(),
  id: 'twin-1',
  scenarioId: 'scenario-twin',
  truth: 'benign',
  alert: { 'user.name': 'it-admin', 'user.target.name': 'new-hire', 'source.ip': '192.0.2.10' },
  variant: {
    kind: 'routine_admin',
    baseScenarioId: 'scenario-attack',
    changedIndicators: ['user.name', 'user.target.name'],
    twinClass: 'hard',
  },
  ...overrides,
});
