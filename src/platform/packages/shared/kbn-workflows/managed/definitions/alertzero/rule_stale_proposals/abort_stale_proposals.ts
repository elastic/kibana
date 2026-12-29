/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ManagedWorkflowDefinition } from '../../../types';
import { readManagedWorkflowYaml } from '../../read_managed_workflow_yaml';
import {
  ALERTZERO_INTERNAL_WORKFLOW_MANAGEMENT,
  ALERTZERO_MANAGED_WORKFLOW_PLUGIN_ID,
} from '../constants';

export const ALERTZERO_RULE_ABORT_STALE_PROPOSALS_WORKFLOW_ID =
  'system-security-rule-abort-stale-proposals';

// Only the Coverage and Tuning sweeps start it, so a disabled copy would silently break both.
export const ALERTZERO_RULE_ABORT_STALE_PROPOSALS_WORKFLOW = {
  billable: true,
  id: ALERTZERO_RULE_ABORT_STALE_PROPOSALS_WORKFLOW_ID,
  management: ALERTZERO_INTERNAL_WORKFLOW_MANAGEMENT,
  pluginId: ALERTZERO_MANAGED_WORKFLOW_PLUGIN_ID,
  version: 1,
  get yaml() {
    return readManagedWorkflowYaml(__dirname, 'abort_stale_proposals.yaml');
  },
} as const satisfies ManagedWorkflowDefinition;
