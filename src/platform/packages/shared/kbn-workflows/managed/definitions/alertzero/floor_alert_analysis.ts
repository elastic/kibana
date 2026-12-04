/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  ALERTZERO_INTERNAL_WORKFLOW_MANAGEMENT,
  ALERTZERO_MANAGED_WORKFLOW_PLUGIN_ID,
} from './constants';
import type { ManagedWorkflowDefinition } from '../../types';
import { readManagedWorkflowYaml } from '../read_managed_workflow_yaml';

export const ALERTZERO_FLOOR_ALERT_ANALYSIS_WORKFLOW_ID = 'system-security-floor-alert-analysis';

/**
 * The classification step of the Alert Triage sweep: the Worker-only reduction of the standalone
 * Alert Analysis workflow. Installed once globally and called by the batch through
 * `workflow.execute`. It reads no Security Solution setting.
 *
 * Not billable, like the original: the metering service records every execution, child runs
 * included, with `is_billable` from the workflow's own flag, so this meters as it does today.
 */
export const ALERTZERO_FLOOR_ALERT_ANALYSIS_WORKFLOW = {
  billable: false,
  id: ALERTZERO_FLOOR_ALERT_ANALYSIS_WORKFLOW_ID,
  management: ALERTZERO_INTERNAL_WORKFLOW_MANAGEMENT,
  pluginId: ALERTZERO_MANAGED_WORKFLOW_PLUGIN_ID,
  version: 1,
  get yaml() {
    return readManagedWorkflowYaml(__dirname, 'floor_alert_analysis.yaml');
  },
} as const satisfies ManagedWorkflowDefinition;
