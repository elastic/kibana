/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DATADOG_ALERT_TRANSLATION_WORKFLOW_ID,
  DYNATRACE_ALERT_TRANSLATION_WORKFLOW_ID,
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

  it.each([
    { triggerId: 'datadog.alert', workflowId: DATADOG_ALERT_TRANSLATION_WORKFLOW_ID },
    { triggerId: 'dynatrace.alert', workflowId: DYNATRACE_ALERT_TRANSLATION_WORKFLOW_ID },
  ])(
    'installs only the $triggerId workflow globally when just that trigger is registered',
    async ({ triggerId, workflowId }) => {
      const managedWorkflowsClient = {
        install: jest.fn().mockResolvedValue(undefined),
        ready: jest.fn().mockResolvedValue(undefined),
      };
      const workflowsExtensions = {
        getTriggerDefinition: jest
          .fn()
          .mockImplementation((id: string) => (id === triggerId ? { id } : undefined)),
        initManagedWorkflowsClient: jest.fn().mockResolvedValue(managedWorkflowsClient),
      } as unknown as WorkflowsExtensionsServerPluginStart;

      await installAlertingV2ManagedWorkflows(workflowsExtensions);

      expect(workflowsExtensions.initManagedWorkflowsClient).toHaveBeenCalledWith(
        ALERTING_V2_MANAGED_WORKFLOW_OWNER
      );
      expect(managedWorkflowsClient.install).toHaveBeenCalledTimes(1);
      expect(managedWorkflowsClient.install).toHaveBeenCalledWith(workflowId, {
        spaceId: GLOBAL_WORKFLOW_SPACE_ID,
      });
      expect(managedWorkflowsClient.ready).toHaveBeenCalledTimes(1);
    }
  );

  it('installs every inbound alert workflow when all of their triggers are registered', async () => {
    const managedWorkflowsClient = {
      install: jest.fn().mockResolvedValue(undefined),
      ready: jest.fn().mockResolvedValue(undefined),
    };
    const workflowsExtensions = {
      getTriggerDefinition: jest.fn().mockImplementation((id: string) => ({ id })),
      initManagedWorkflowsClient: jest.fn().mockResolvedValue(managedWorkflowsClient),
    } as unknown as WorkflowsExtensionsServerPluginStart;

    await installAlertingV2ManagedWorkflows(workflowsExtensions);

    expect(managedWorkflowsClient.install.mock.calls).toEqual([
      [DATADOG_ALERT_TRANSLATION_WORKFLOW_ID, { spaceId: GLOBAL_WORKFLOW_SPACE_ID }],
      [DYNATRACE_ALERT_TRANSLATION_WORKFLOW_ID, { spaceId: GLOBAL_WORKFLOW_SPACE_ID }],
    ]);
    expect(managedWorkflowsClient.ready).toHaveBeenCalledTimes(1);
  });

  it('marks the owner ready without installing when no inbound alert trigger is registered', async () => {
    const managedWorkflowsClient = {
      install: jest.fn(),
      ready: jest.fn().mockResolvedValue(undefined),
    };
    const workflowsExtensions = {
      getTriggerDefinition: jest.fn().mockReturnValue(undefined),
      initManagedWorkflowsClient: jest.fn().mockResolvedValue(managedWorkflowsClient),
    } as unknown as WorkflowsExtensionsServerPluginStart;

    await installAlertingV2ManagedWorkflows(workflowsExtensions);

    expect(managedWorkflowsClient.install).not.toHaveBeenCalled();
    expect(managedWorkflowsClient.ready).toHaveBeenCalledTimes(1);
  });
});
