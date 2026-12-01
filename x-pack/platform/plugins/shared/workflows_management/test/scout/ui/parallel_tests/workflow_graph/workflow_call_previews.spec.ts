/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import { ExecutionStatus, WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID } from '@kbn/workflows';
import { spaceTest as test } from '../../fixtures';
import { cleanupWorkflowsAndRules } from '../../fixtures/cleanup';

const EXECUTION_TEST_TIMEOUT_MS = 120_000;

const childYaml = (stepName: string) => `name: Preview child
enabled: true
triggers:
  - type: manual
steps:
  - name: ${stepName}
    type: wait
    with:
      duration: 1ms
`;

const parentYaml = (childId: string) => `name: Preview parent
enabled: true
triggers:
  - type: manual
steps:
  - name: call_child
    type: workflow.execute
    with:
      workflow-id: "${childId}"
    on-failure:
      fallback:
        - name: recover
          type: wait
          with:
            duration: 1ms
  - name: after_call
    type: wait
    with:
      duration: 1ms
`;

test.describe('Workflow call previews', { tag: [...tags.stateful.classic] }, () => {
  test.beforeAll(async ({ scoutSpace }) => {
    await scoutSpace.uiSettings.set({ [WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID]: true });
  });

  test.afterAll(async ({ scoutSpace, apiServices }) => {
    await scoutSpace.uiSettings.unset(WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID);
    await cleanupWorkflowsAndRules({ scoutSpace, apiServices });
  });

  test('shows the saved child in the builder and the executed snapshot in history', async ({
    apiServices,
    browserAuth,
    page,
    pageObjects,
  }) => {
    test.setTimeout(EXECUTION_TEST_TIMEOUT_MS);
    const originalChild = 'historical_step';
    const updatedChild = 'current_step';
    const child = await apiServices.workflows.create(childYaml(originalChild));
    const parent = await apiServices.workflows.create(parentYaml(child.id));
    const { workflowExecutionId } = await apiServices.workflows.run(parent.id, {});
    await apiServices.workflows.waitForStatus({
      workflowExecutionId,
      status: ExecutionStatus.COMPLETED,
      until: (execution) =>
        execution.stepExecutions.some(
          (step) => step.stepId === 'call_child' && typeof step.state?.executionId === 'string'
        ),
    });
    await apiServices.workflows.update(child.id, { yaml: childYaml(updatedChild) });

    await browserAuth.loginAsPrivilegedUser();
    const { workflowEditor, workflowGraphAuthoring: graph, workflowExecution } = pageObjects;
    const disclosure = graph.workflowCallToggle('call_child');
    const currentStep = graph.workflowCallChild('call_child', updatedChild);
    const historicalStep = graph.workflowCallChild('call_child', originalChild);

    await test.step('opens the current saved child read-only from the parent graph', async () => {
      await workflowEditor.gotoWorkflow(parent.id);
      await workflowEditor.switchToGraphView();
      await expect(disclosure).toHaveAttribute('aria-expanded', 'false');
      await expect(currentStep).toHaveCount(0);

      await disclosure.press('Enter');
      await expect(disclosure).toBeFocused();
      await expect(currentStep).toBeVisible();
      await expect(historicalStep).toHaveCount(0);
      await expect(currentStep.getByTestId('workflowGraphNodeMenuButton')).toHaveCount(0);
      await expect(page.testSubj.locator('workflowGraphEdgeFailureLabel')).toBeVisible();
      await expect(page.testSubj.locator('workflowGraphNode-after-call')).toBeVisible();
    });

    await test.step('opens the historical child with its recorded status', async () => {
      await workflowExecution.gotoOverview(parent.id, workflowExecutionId);
      await expect(disclosure).toHaveAttribute('aria-expanded', 'false');
      await disclosure.press('Enter');
      await expect(disclosure).toHaveAttribute('aria-expanded', 'true');
      await expect(disclosure).toBeFocused();
      await expect(historicalStep).toBeVisible();
      await expect(historicalStep).toHaveAttribute('aria-label', /status: completed/);
      await expect(currentStep).toHaveCount(0);
    });
  });
});
