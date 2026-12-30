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
import { graphNodeId } from '../../fixtures/page_objects/workflow_graph_authoring_page';
import {
  getExecutionFallbackContinueWorkflowYaml,
  getExecutionHighlightWorkflowYaml,
} from '../../fixtures/workflows';

const EXECUTION_TEST_TIMEOUT_MS = 120_000;

/** The id of the edge between two nodes (`<source>:<target>`) and of a branch edge's target. */
const edgeId = (source: string, target: string): string =>
  `${graphNodeId(source)}:${graphNodeId(target)}`;

/**
 * The executions tab shows which path a run took. A manual run on a workflow with two triggers
 * must light only the manual one, the taken `if` branch (edge and label), and the edge that leaves
 * a step whose `if:` guard was false.
 */
test.describe('Workflow graph execution highlighting', { tag: [...tags.stateful.classic] }, () => {
  const workflowIdsWithRuns: string[] = [];

  test.beforeAll(async ({ scoutSpace }) => {
    await scoutSpace.uiSettings.set({ [WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID]: true });
  });

  test.afterAll(async ({ scoutSpace, apiServices }) => {
    await scoutSpace.uiSettings.unset(WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID);
    await Promise.all(workflowIdsWithRuns.map((id) => apiServices.workflows.hardDelete(id)));
    await cleanupWorkflowsAndRules({ scoutSpace, apiServices });
  });

  test('lights the trigger that fired and the path the run took', async ({
    page,
    apiServices,
    browserAuth,
    pageObjects,
  }) => {
    test.setTimeout(EXECUTION_TEST_TIMEOUT_MS);
    const { created } = await apiServices.workflows.bulkCreate([
      getExecutionHighlightWorkflowYaml('Graph execution highlight'),
    ]);
    const workflowId = created[0].id;
    workflowIdsWithRuns.push(workflowId);
    const { workflowExecutionId } = await apiServices.workflows.run(workflowId, {});
    await apiServices.workflows.waitForTermination({ workflowExecutionId });

    await browserAuth.loginAsPrivilegedUser();
    await pageObjects.workflowExecution.gotoOverview(workflowId, workflowExecutionId);
    await expect(pageObjects.workflowEditor.graphCanvas).toBeVisible();

    await test.step('only the trigger that fired is lit', async () => {
      await expect(page.testSubj.locator('workflowGraphNode-manual')).toHaveAttribute(
        'data-execution-status',
        'completed'
      );
      await expect(page.testSubj.locator('workflowGraphNode-scheduled')).not.toHaveAttribute(
        'data-execution-status',
        /.+/
      );
      await expect(
        page.testSubj.locator(`workflowGraphEdge-${edgeId('manual', 'decide')}`)
      ).toHaveAttribute('data-traversed', 'true');
      await expect(
        page.testSubj.locator(`workflowGraphEdge-${edgeId('scheduled', 'decide')}`)
      ).toHaveAttribute('data-traversed', 'false');
    });

    await test.step('the taken branch is lit, edge and label, and the other is not', async () => {
      await expect(
        page.testSubj.locator(`workflowGraphEdge-${edgeId('decide', 'failing_http')}-then`)
      ).toHaveAttribute('data-traversed', 'true');
      await expect(
        page.testSubj.locator(`workflowGraphEdge-${edgeId('decide', 'else_log')}-else`)
      ).toHaveAttribute('data-traversed', 'false');
      await expect(
        page.locator('[data-test-subj="workflowGraphEdgeLabel"][data-label="true"]')
      ).toHaveAttribute('data-traversed', 'true');
      await expect(
        page.locator('[data-test-subj="workflowGraphEdgeLabel"][data-label="false"]')
      ).toHaveAttribute('data-traversed', 'false');
    });

    await test.step('the edge after a step whose guard was false is lit', async () => {
      await expect(
        page.testSubj.locator(`workflowGraphEdge-${edgeId('guarded', 'final_log')}`)
      ).toHaveAttribute('data-traversed', 'true');
    });

    await test.step('the step whose guard was false is marked as skipped, the others are not', async () => {
      await expect(
        page.testSubj.locator(`workflowGraphNode-${graphNodeId('guarded')}`)
      ).toHaveAttribute('data-skipped', 'true');
      await expect(
        page.testSubj.locator(`workflowGraphNode-${graphNodeId('final_log')}`)
      ).not.toHaveAttribute('data-skipped', /.+/);
    });

    await test.step('the path out of a step that failed but continued is drawn as continued', async () => {
      await expect(
        page.locator('[data-test-subj="workflowGraphEdgeLabel"][data-label="continued"]')
      ).toHaveAttribute('data-continued', 'true');
      await expect(
        page.testSubj.locator(`workflowGraphEdge-${edgeId('guarded', 'final_log')}`)
      ).toHaveAttribute('data-continued', 'false');
    });
  });

  test('shows a step with a fallback and continue as continuing from the step, not from the fallback', async ({
    page,
    apiServices,
    browserAuth,
    pageObjects,
  }) => {
    test.setTimeout(EXECUTION_TEST_TIMEOUT_MS);
    const { created } = await apiServices.workflows.bulkCreate([
      getExecutionFallbackContinueWorkflowYaml('Graph execution fallback and continue'),
    ]);
    const workflowId = created[0].id;
    workflowIdsWithRuns.push(workflowId);
    const { workflowExecutionId } = await apiServices.workflows.run(workflowId, {});
    await apiServices.workflows.waitForTermination({ workflowExecutionId });

    await browserAuth.loginAsPrivilegedUser();
    await pageObjects.workflowExecution.gotoOverview(workflowId, workflowExecutionId);
    await expect(pageObjects.workflowEditor.graphCanvas).toBeVisible();

    await test.step('the fallback that ran is lit as a side branch', async () => {
      await expect(
        page.testSubj.locator(`workflowGraphEdge-${edgeId('flaky_http', 'fallback_log')}`)
      ).toHaveAttribute('data-traversed', 'true');
      await expect(
        page.testSubj.locator(`workflowGraphNode-${graphNodeId('fallback_log')}`)
      ).toHaveAttribute('data-execution-status', 'completed');
    });

    await test.step('the run goes on from the failed step: that edge is the continued one', async () => {
      const fromStep = page.testSubj.locator(
        `workflowGraphEdge-${edgeId('flaky_http', 'after_flaky')}`
      );
      await expect(fromStep).toHaveAttribute('data-continued', 'true');
      await expect(fromStep).toHaveAttribute('data-traversed', 'false');
      await expect(
        page.locator('[data-test-subj="workflowGraphEdgeLabel"][data-label="continued"]')
      ).toHaveAttribute('data-continued', 'true');
    });

    await test.step('the way out of the fallback is not lit as a second route', async () => {
      const fromFallback = page.testSubj.locator(
        `workflowGraphEdge-${edgeId('fallback_log', 'after_flaky')}`
      );
      await expect(fromFallback).toHaveAttribute('data-traversed', 'false');
      await expect(fromFallback).toHaveAttribute('data-continued', 'false');
    });
  });
});
