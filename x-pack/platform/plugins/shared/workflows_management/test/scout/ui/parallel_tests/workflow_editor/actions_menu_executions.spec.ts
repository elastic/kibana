/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import { WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID } from '@kbn/workflows';
import { spaceTest as test } from '../../fixtures';
import { cleanupWorkflowsAndRules } from '../../fixtures/cleanup';
import { getListTestWorkflowYaml } from '../../fixtures/workflows';

const WORKFLOW_NAME = 'Actions Menu Executions Tab';

test.describe(
  'Workflow editor actions menu on the executions tab',
  {
    tag: [
      ...tags.stateful.classic,
      ...tags.serverless.observability.complete,
      ...tags.serverless.security.complete,
    ],
  },
  () => {
    test.beforeAll(async ({ scoutSpace }) => {
      await scoutSpace.uiSettings.set({
        [WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID]: true,
      });
    });

    test.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsPrivilegedUser();
    });

    test.afterAll(async ({ scoutSpace, apiServices }) => {
      await scoutSpace.uiSettings.unset(WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID);
      await cleanupWorkflowsAndRules({ scoutSpace, apiServices });
    });

    test('shows the actions menu only while the workflow is editable', async ({
      page,
      pageObjects,
      apiServices,
    }) => {
      const { created } = await apiServices.workflows.bulkCreate([
        getListTestWorkflowYaml({
          name: WORKFLOW_NAME,
          description: 'Verify the actions menu is hidden in read-only mode',
          enabled: true,
        }),
      ]);
      const workflowId = created[0].id;

      await test.step('opens the actions menu on the editable workflow tab', async () => {
        await pageObjects.workflowEditor.gotoWorkflow(workflowId);
        // With the experimental features on the graph is the default view, and the actions menu
        // drives the YAML editor, so the bar only offers it there. The chosen view is remembered
        // for the later navigations of this test.
        await pageObjects.workflowEditor.expandBottomBar();
        await pageObjects.workflowEditor.switchToYamlView();
        await pageObjects.workflowEditor.openActionsMenu();
        await expect(pageObjects.workflowEditor.actionsMenuSearch).toBeVisible();
      });

      await test.step('keeps the actions menu while only the execution list is open', async () => {
        await pageObjects.workflowEditor.gotoWorkflowExecutions(workflowId);
        await expect(pageObjects.workflowEditor.readOnlyBadge).toBeHidden();
        await pageObjects.workflowEditor.openActionsMenu();
        await expect(pageObjects.workflowEditor.actionsMenuSearch).toBeVisible();
      });

      await test.step('hides the actions menu while a run is selected', async () => {
        await apiServices.workflows.run(workflowId, {});
        await pageObjects.workflowEditor.gotoWorkflowExecutions(workflowId);
        const runs = page.testSubj.locator('workflowExecutionListItem');
        await expect(runs).toHaveCount(1);
        await runs.click();
        await expect(pageObjects.workflowEditor.readOnlyBadge).toBeVisible();

        await pageObjects.workflowEditor.expandBottomBar();
        await expect(pageObjects.workflowEditor.actionsMenuButton).toBeHidden();
      });
    });
  }
);
