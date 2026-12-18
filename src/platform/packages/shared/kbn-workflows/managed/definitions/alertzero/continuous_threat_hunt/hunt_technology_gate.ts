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
 * Untagged child invoked by Hunt Watch's tagged Worker
 * (`hunt_continuous_threat_hunt.yaml`) via `workflow.execute`, ahead of
 * `find_or_create_investigation`. Calls the `technology_gate` internal route and returns
 * `unknown` for any failure to decide, so the report hunts as usual. Its execution is the
 * record of why a report was skipped. Owns no trigger of its own, so enablement is `enforced`
 * (a disabled child would silently break its parent).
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
