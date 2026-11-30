/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALERTZERO_INTERNAL_URL } from '../constants';

export const ALERTZERO_TRAILS_URL = `${ALERTZERO_INTERNAL_URL}/trails` as const;
export const ALERTZERO_TRAILS_SUMMARY_URL = `${ALERTZERO_TRAILS_URL}/summary` as const;
export const ALERTZERO_TRAIL_BATCH_URL =
  `${ALERTZERO_TRAILS_URL}/batch/{batch_execution_id}` as const;
export const ALERTZERO_TRAIL_ALERT_URL = `${ALERTZERO_TRAILS_URL}/alert/{alert_id}` as const;

/** Managed workflow ids and the classification step id the trail builders read executions of. */
export const TRAIL_BATCH_WORKFLOW_ID = 'system-security-floor-alert-triage-batch' as const;
/**
 * The managed workflow that creates a proposal: it is the parent of the proposal's own run (the
 * review node), through `context.parentWorkflowId` / `context.parentWorkflowExecutionId`.
 */
export const TRAIL_PROPOSAL_CREATION_WORKFLOW_ID = 'system-create-alertzero-proposal' as const;
export const TRAIL_CLASSIFY_STEP_ID = 'classify_alerts' as const;

/** The longest workflow id, trigger or execution id the server copies from an execution onto a node. */
export const TRAIL_EXECUTION_TEXT_MAX_LENGTH = 128;

export const buildTrailBatchUrl = (batchExecutionId: string): string =>
  `${ALERTZERO_TRAILS_URL}/batch/${encodeURIComponent(batchExecutionId)}`;

export const buildTrailAlertUrl = (alertId: string): string =>
  `${ALERTZERO_TRAILS_URL}/alert/${encodeURIComponent(alertId)}`;
