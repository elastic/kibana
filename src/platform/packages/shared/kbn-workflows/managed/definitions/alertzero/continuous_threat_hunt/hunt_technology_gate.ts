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

export const ALERTZERO_HUNT_TECHNOLOGY_GATE_WORKFLOW_ID = 'system-security-hunt-technology-gate';

/**
 * Untagged child invoked by Hunt Watch's Worker ahead of `find_or_create_investigation`. Calls
 * the `technology_gate` route and returns `unknown` on any failure, so the report hunts as usual.
 * Enablement is `enforced` since a disabled child would break its parent.
 */
export const ALERTZERO_HUNT_TECHNOLOGY_GATE_WORKFLOW = {
  billable: true,
  id: ALERTZERO_HUNT_TECHNOLOGY_GATE_WORKFLOW_ID,
  management: ALERTZERO_INTERNAL_WORKFLOW_MANAGEMENT,
  pluginId: ALERTZERO_MANAGED_WORKFLOW_PLUGIN_ID,
  version: 1,
  get yaml() {
    return readManagedWorkflowYaml(__dirname, 'hunt_technology_gate.yaml');
  },
} as const satisfies ManagedWorkflowDefinition;
