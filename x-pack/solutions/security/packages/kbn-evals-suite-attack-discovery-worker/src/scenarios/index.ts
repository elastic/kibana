/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AUDIT_SCENARIOS, type AuditScenario } from '@kbn/evals-suite-attack-discovery';
import { baitFalsePositiveScenario } from './bait_false_positive';
import { multiHostIntrusionScenario } from './multi_host_intrusion';
import { positiveChainLargeBatchScenario } from './positive_chain_large_batch';
import { seededFalsePositiveScenario } from './seeded_false_positive';
import { twoHostSameLureScenario } from './two_host_same_lure';

export const WORKER_AUDIT_SCENARIOS: readonly AuditScenario[] = [
  ...AUDIT_SCENARIOS,
  baitFalsePositiveScenario,
  seededFalsePositiveScenario,
  positiveChainLargeBatchScenario,
  multiHostIntrusionScenario,
  twoHostSameLureScenario,
];
