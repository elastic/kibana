/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { HUNT_LIBRARY_TELEMETRY_EVENTS, type HuntLibraryTelemetryEventPayloads } from './telemetry';

const HUNT_ID = 'aws_iam_cross_account_assume_role_creation';

export const HUNT_LIBRARY_EVENT_FIXTURES: HuntLibraryTelemetryEventPayloads = {
  [HUNT_LIBRARY_TELEMETRY_EVENTS.HuntSessionPreserved]: {
    added_count: 2,
    evidence_count: 2,
    hunt_id: HUNT_ID,
  },
  [HUNT_LIBRARY_TELEMETRY_EVENTS.HuntEvidenceAppended]: {
    added_count: 1,
    evidence_count: 3,
    hunt_id: HUNT_ID,
  },
  [HUNT_LIBRARY_TELEMETRY_EVENTS.HuntContinued]: { hunt_id: HUNT_ID },
  [HUNT_LIBRARY_TELEMETRY_EVENTS.HuntInvestigationCreated]: {
    hunt_id: HUNT_ID,
    trigger: 'manual',
  },
};
