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

export const NIGHTSHIFT_AUTO_SETUP_WORKFLOW_ID = 'system-nightshift-auto-setup';

/**
 * Analyzes the cluster read-only and suggests Nightshift automations, alert rules and
 * investigation limits. Its executions are the auto-setup state: `workflow.output` carries the
 * suggestions.
 */
export const NIGHTSHIFT_AUTO_SETUP_WORKFLOW = {
  id: NIGHTSHIFT_AUTO_SETUP_WORKFLOW_ID,
  pluginId: 'nightshiftInvestigations',
  version: 1,
  billable: false,
  get yaml() {
    return readManagedWorkflowYaml(__dirname, 'auto_setup_workflow.yaml');
  },
  management: {
    lifecycle: 'static',
    versionStrategy: 'auto',
    enablement: 'enforced',
  },
} as const satisfies ManagedWorkflowDefinition;
