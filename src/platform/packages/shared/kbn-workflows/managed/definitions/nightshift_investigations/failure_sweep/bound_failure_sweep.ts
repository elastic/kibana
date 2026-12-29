/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { renderRunAs } from '../../../render_bound_yaml';
import type { ManagedWorkflowDefinition, ManagedWorkflowTemplateValues } from '../../../types';
import { readManagedWorkflowYaml } from '../../read_managed_workflow_yaml';

export const NIGHTSHIFT_BOUND_INVESTIGATION_FAILURE_SWEEP_WORKFLOW_ID =
  'system-nightshift-investigation-failure-sweep-bound';

export interface NightshiftBoundInvestigationFailureSweepTemplateValues extends ManagedWorkflowTemplateValues {
  serviceAccountId: string;
}

/** Renders the failure sweep YAML with `settings.run_as` set to the bound service account. */
export const renderBoundInvestigationFailureSweepYaml = ({
  serviceAccountId,
}: NightshiftBoundInvestigationFailureSweepTemplateValues): string =>
  renderRunAs(readManagedWorkflowYaml(__dirname, 'failure_sweep_workflow.yaml'), serviceAccountId);

/** The failure sweep, installed per space when Nightshift is enabled and run as the agent account. */
export const NIGHTSHIFT_BOUND_INVESTIGATION_FAILURE_SWEEP_WORKFLOW = {
  id: NIGHTSHIFT_BOUND_INVESTIGATION_FAILURE_SWEEP_WORKFLOW_ID,
  pluginId: 'nightshiftInvestigations',
  version: 1,
  billable: false,
  yamlTemplate: renderBoundInvestigationFailureSweepYaml,
  management: {
    lifecycle: 'dynamic',
    versionStrategy: 'auto',
    enablement: 'restorable',
  },
} as const satisfies ManagedWorkflowDefinition<NightshiftBoundInvestigationFailureSweepTemplateValues>;
