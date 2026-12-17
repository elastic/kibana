/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DATADOG_ALERT_TRANSLATION_WORKFLOW_ID,
  GRAFANA_ALERT_TRANSLATION_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import { GLOBAL_WORKFLOW_SPACE_ID } from '@kbn/workflows/server';
import type {
  WorkflowsExtensionsServerPluginSetup,
  WorkflowsExtensionsServerPluginStart,
} from '@kbn/workflows-extensions/server';

export const ALERTING_V2_MANAGED_WORKFLOW_OWNER = 'alertingVTwo';
/** Managed workflows installed only when the connector event trigger they subscribe to is registered. */
const TRIGGERED_MANAGED_WORKFLOWS = [
  { triggerId: 'datadog.alert', workflowId: DATADOG_ALERT_TRANSLATION_WORKFLOW_ID },
  { triggerId: 'grafana.alert', workflowId: GRAFANA_ALERT_TRANSLATION_WORKFLOW_ID },
] as const;

export const registerAlertingV2ManagedWorkflowOwner = (
  workflowsExtensions: WorkflowsExtensionsServerPluginSetup
): void => {
  workflowsExtensions.registerManagedWorkflowOwner(ALERTING_V2_MANAGED_WORKFLOW_OWNER);
};

export const installAlertingV2ManagedWorkflows = async (
  workflowsExtensions: WorkflowsExtensionsServerPluginStart
): Promise<void> => {
  const managedWorkflowsClient = await workflowsExtensions.initManagedWorkflowsClient(
    ALERTING_V2_MANAGED_WORKFLOW_OWNER
  );

  for (const { triggerId, workflowId } of TRIGGERED_MANAGED_WORKFLOWS) {
    if (workflowsExtensions.getTriggerDefinition(triggerId)) {
      await managedWorkflowsClient.install(workflowId, {
        spaceId: GLOBAL_WORKFLOW_SPACE_ID,
      });
    }
  }

  await managedWorkflowsClient.ready();
};
