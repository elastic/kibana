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

/**
 * The managed workflow that creates a proposal: it is the parent of the proposal's own run (the
 * review node), through `context.parentWorkflowId` / `context.parentWorkflowExecutionId`. This
 * copy is for the browser, which cannot import `@kbn/workflows/managed` (it reads YAML from disk);
 * server code imports `ALERTZERO_CREATE_PROPOSAL_WORKFLOW_ID` from there, and a server test pins
 * this copy to it.
 */
export const TRAIL_PROPOSAL_CREATION_WORKFLOW_ID = 'system-create-alertzero-proposal' as const;

/**
 * The managed workflow of the proposal action that closes the proposal's alerts as false positives.
 * A browser copy, for the same reason as above; a server test pins it to
 * `ALERTZERO_ACTION_CLOSE_ALERTS_FP_WORKFLOW_ID`.
 */
export const TRAIL_CLOSE_ALERTS_ACTION_WORKFLOW_ID =
  'system-alertzero-action-close-alerts-fp' as const;

/** The longest workflow id, trigger or execution id the server copies from an execution onto a node. */
export const TRAIL_EXECUTION_TEXT_MAX_LENGTH = 128;

export const buildTrailBatchUrl = (batchExecutionId: string): string =>
  `${ALERTZERO_TRAILS_URL}/batch/${encodeURIComponent(batchExecutionId)}`;

export const buildTrailAlertUrl = (alertId: string): string =>
  `${ALERTZERO_TRAILS_URL}/alert/${encodeURIComponent(alertId)}`;
