/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DATADOG_ALERT_TRANSLATION_WORKFLOW_ID,
  NEW_RELIC_ALERT_TRANSLATION_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import { GLOBAL_WORKFLOW_SPACE_ID } from '@kbn/workflows/server';
import type {
  WorkflowsExtensionsServerPluginSetup,
  WorkflowsExtensionsServerPluginStart,
} from '@kbn/workflows-extensions/server';
import {
  ALERTING_V2_MANAGED_WORKFLOW_OWNER,
  installAlertingV2ManagedWorkflows,
  registerAlertingV2ManagedWorkflowOwner,
} from './managed_workflows';

describe('alerting v2 managed workflows', () => {
  it('registers the alerting v2 plugin as an owner', () => {
    const workflowsExtensions = {
      registerManagedWorkflowOwner: jest.fn(),
    } as unknown as WorkflowsExtensionsServerPluginSetup;

    registerAlertingV2ManagedWorkflowOwner(workflowsExtensions);

    expect(workflowsExtensions.registerManagedWorkflowOwner).toHaveBeenCalledWith(
      ALERTING_V2_MANAGED_WORKFLOW_OWNER
    );
  });

  const createWorkflowsExtensions = (registeredTriggerIds: readonly string[]) => {
    const managedWorkflowsClient = {
      install: jest.fn().mockResolvedValue(undefined),
      ready: jest.fn().mockResolvedValue(undefined),
    };
    const workflowsExtensions = {
      getTriggerDefinition: jest.fn((triggerId: string) =>
        registeredTriggerIds.includes(triggerId) ? { id: triggerId } : undefined
      ),
      initManagedWorkflowsClient: jest.fn().mockResolvedValue(managedWorkflowsClient),
    } as unknown as WorkflowsExtensionsServerPluginStart;

    return { managedWorkflowsClient, workflowsExtensions };
  };

  it('installs the Datadog and New Relic workflows globally when both triggers are registered', async () => {
    const { managedWorkflowsClient, workflowsExtensions } = createWorkflowsExtensions([
      'datadog.alert',
      'new_relic.alert',
    ]);

    await installAlertingV2ManagedWorkflows(workflowsExtensions);

    expect(workflowsExtensions.initManagedWorkflowsClient).toHaveBeenCalledWith(
      ALERTING_V2_MANAGED_WORKFLOW_OWNER
    );
    expect(managedWorkflowsClient.install).toHaveBeenCalledTimes(2);
    expect(managedWorkflowsClient.install).toHaveBeenCalledWith(
      DATADOG_ALERT_TRANSLATION_WORKFLOW_ID,
      { spaceId: GLOBAL_WORKFLOW_SPACE_ID }
    );
    expect(managedWorkflowsClient.install).toHaveBeenCalledWith(
      NEW_RELIC_ALERT_TRANSLATION_WORKFLOW_ID,
      { spaceId: GLOBAL_WORKFLOW_SPACE_ID }
    );
    expect(managedWorkflowsClient.ready).toHaveBeenCalledTimes(1);
  });

  it('installs only the New Relic workflow when only new_relic.alert is registered', async () => {
    const { managedWorkflowsClient, workflowsExtensions } = createWorkflowsExtensions([
      'new_relic.alert',
    ]);

    await installAlertingV2ManagedWorkflows(workflowsExtensions);

    expect(managedWorkflowsClient.install).toHaveBeenCalledTimes(1);
    expect(managedWorkflowsClient.install).toHaveBeenCalledWith(
      NEW_RELIC_ALERT_TRANSLATION_WORKFLOW_ID,
      { spaceId: GLOBAL_WORKFLOW_SPACE_ID }
    );
    expect(managedWorkflowsClient.ready).toHaveBeenCalledTimes(1);
  });

  it('marks the owner ready without installing when no inbound alert trigger is registered', async () => {
    const { managedWorkflowsClient, workflowsExtensions } = createWorkflowsExtensions([]);

    await installAlertingV2ManagedWorkflows(workflowsExtensions);

    expect(managedWorkflowsClient.install).not.toHaveBeenCalled();
    expect(managedWorkflowsClient.ready).toHaveBeenCalledTimes(1);
  });
});
