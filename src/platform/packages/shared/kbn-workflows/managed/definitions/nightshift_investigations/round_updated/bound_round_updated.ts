/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import ROUND_UPDATED_WORKFLOW_YAML from './round_updated_workflow.yaml';
import { renderRunAs } from '../../../render_bound_yaml';
import type { ManagedWorkflowDefinition, ManagedWorkflowTemplateValues } from '../../../types';

export const NIGHTSHIFT_BOUND_ROUND_UPDATED_WORKFLOW_ID = 'system-nightshift-round-updated';

export interface NightshiftBoundRoundUpdatedTemplateValues extends ManagedWorkflowTemplateValues {
  serviceAccountId: string;
}

export const NIGHTSHIFT_BOUND_ROUND_UPDATED_WORKFLOW = {
  id: NIGHTSHIFT_BOUND_ROUND_UPDATED_WORKFLOW_ID,
  pluginId: 'nightshiftInvestigations',
  version: 1,
  billable: false,
  yamlTemplate: ({ serviceAccountId }: NightshiftBoundRoundUpdatedTemplateValues) =>
    renderRunAs(ROUND_UPDATED_WORKFLOW_YAML, serviceAccountId),
  management: {
    lifecycle: 'dynamic',
    versionStrategy: 'auto',
    enablement: 'restorable',
  },
} as const satisfies ManagedWorkflowDefinition<NightshiftBoundRoundUpdatedTemplateValues>;
