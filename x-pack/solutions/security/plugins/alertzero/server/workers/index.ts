/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { alertTriageServerDefinition } from '../alert_triage/worker_server';
import { PROPOSAL_DECISION_MEMORY_FLAG } from '../feature_flags';
import { continuousThreatHuntServerDefinition } from '../services/watches/hunt/worker_server';
import type { WorkerServerDefinition } from './types';

/** One entry per Worker that declares steps or flags. */
export const WORKER_SERVER_DEFINITIONS: readonly WorkerServerDefinition[] = [
  alertTriageServerDefinition,
  continuousThreatHuntServerDefinition,
];

export const ALERTZERO_FEATURE_FLAGS = [
  PROPOSAL_DECISION_MEMORY_FLAG,
  ...WORKER_SERVER_DEFINITIONS.flatMap(({ featureFlags = [] }) => featureFlags),
];

export type { WorkerServerContext, WorkerServerDefinition, WorkerStepDefinition } from './types';
