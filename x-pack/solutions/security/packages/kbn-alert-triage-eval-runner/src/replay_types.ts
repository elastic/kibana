/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Lane } from './lanes';

export const QUEUE_KINDS = [
  'cloud',
  'aggregate',
  'process',
  'file',
  'registry',
  'library',
] as const;
export type QueueKind = (typeof QUEUE_KINDS)[number];

export const SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export type Severity = (typeof SEVERITIES)[number];

export type ReplayTruth = 'attack' | 'benign';

export interface Arrival {
  id: string;
  atMs: number;
  ruleId: string;
  severity: Severity;
  riskScore: number;
  kind: QueueKind;
  keyId: string;
  truth: ReplayTruth;
  recordId?: string;
  lane?: Lane;
}

export interface Rng {
  next: () => number;
  int: (bound: number) => number;
  normal: () => number;
}
