/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IBoundWorkflowValues } from '../../../define_bound_workflow';
import { renderRunAs } from '../../../render_bound_yaml';
import type { ManagedWorkflowDefinition } from '../../../types';
import { readManagedWorkflowYaml } from '../../read_managed_workflow_yaml';

export const NIGHTSHIFT_BOUND_SLACK_COMMAND_WORKFLOW_ID = 'system-nightshift-slack-command-bound';

/**
 * Starts an investigation from the Slack `/investigate` command, installed per space next to the
 * bound investigation entry point. It has no unbound copy: the investigation runs as the account.
 */
export const NIGHTSHIFT_BOUND_SLACK_COMMAND_WORKFLOW = {
  id: NIGHTSHIFT_BOUND_SLACK_COMMAND_WORKFLOW_ID,
  pluginId: 'nightshiftInvestigations',
  version: 1,
  billable: false,
  yamlTemplate: ({ serviceAccountId }: IBoundWorkflowValues): string =>
    renderRunAs(
      readManagedWorkflowYaml(__dirname, 'slack_command_workflow.yaml'),
      serviceAccountId
    ),
  management: {
    lifecycle: 'dynamic',
    versionStrategy: 'auto',
    enablement: 'restorable',
  },
} as const satisfies ManagedWorkflowDefinition<IBoundWorkflowValues>;
