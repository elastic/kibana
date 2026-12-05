/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/ui';
import { tags } from '@kbn/scout';
import {
  buildAlertEvent,
  buildCreateActionPolicyData,
  buildCreateRuleData,
  buildWorkflowYaml,
  test,
} from '../fixtures';

/*
 * Setup mirrors `list_execution_history_rule_lookup.spec.ts`: a rule-scoped
 * action policy plus a disabled rule, then a seeded alert event that the
 * dispatcher turns into a fire action and an execution-history event.
 */
// The policy dispatches to a real workflow, which needs the dispatcher to mint a UIAM
// API key (`xpack.task_manager.grant_uiam_api_keys=true`). MKI sets it; the default
// local serverless config does not, so local serverless is excluded.
test.describe(
  'Execution history — smoke',
  { tag: [...tags.stateful.all, '@cloud-serverless-observability_complete'] },
  () => {
    let policyId: string;
    let policyName: string;
    let ruleId: string;
    let ruleName: string;
    let workflowId: string;

    test.beforeAll(async ({ apiServices }) => {
      const runId = Date.now();
      policyId = `eh-ui-smoke-policy-${runId}`;
      policyName = `EH UI Smoke Policy ${runId}`;
      ruleId = `eh-ui-smoke-rule-${runId}`;
      ruleName = `EH UI Smoke Rule ${runId}`;

      const workflow = await apiServices.alertingV2.workflows.create(
        buildWorkflowYaml(`eh-ui-smoke-workflow-${runId}`)
      );
      workflowId = workflow.id;

      await apiServices.alertingV2.actionPolicies.upsert(
        policyId,
        buildCreateActionPolicyData({
          name: policyName,
          description: 'Scout execution history UI smoke policy',
          destinations: [{ type: 'workflow', id: workflowId }],
        })
      );

      await apiServices.alertingV2.rules.upsert(
        ruleId,
        buildCreateRuleData({
          metadata: { name: ruleName },
          schedule: { every: '1d' },
          query: { base: 'FROM .alert-actions | WHERE rule_id == "__never_matches__"' },
          state_transition: { pending: { count: 0 }, recovering: { count: 0 } },
        })
      );
      await apiServices.alertingV2.rules.bulkDisable({ ids: [ruleId] });

      await apiServices.alertingV2.ruleEvents.seed([
        buildAlertEvent({
          rule: { id: ruleId, version: 1 },
          group_hash: `${ruleId}-series`,
          alert: { id: `${ruleId}-episode`, status: 'active' },
          status: 'breached',
          source: 'internal',
          '@timestamp': new Date().toISOString(),
        }),
      ]);

      await apiServices.alertingV2.alertActionsEvents.waitForAtLeast(1, {
        ruleId,
        actionTypes: ['fire'],
      });
      await apiServices.alertingV2.executionHistory.waitForPolicyExecution({
        policyId,
        ruleId,
        outcome: 'success',
      });
    });

    test.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsExecutionHistoryViewer();
    });

    test.afterAll(async ({ apiServices }) => {
      if (ruleId) {
        await apiServices.alertingV2.alertActionsEvents.cleanUp({ ruleId });
        await apiServices.alertingV2.ruleEvents.cleanUp({ ruleId });
        await apiServices.alertingV2.rules.delete(ruleId);
      }
      if (policyId) {
        await apiServices.alertingV2.actionPolicies.delete(policyId);
      }
      if (workflowId) {
        await apiServices.alertingV2.workflows.bulkDelete([workflowId]);
      }
    });

    test('shows action policy executions on the Action policies tab', async ({
      page,
      pageObjects,
    }) => {
      const { executionHistory } = pageObjects;
      await executionHistory.goto();

      await test.step('URL is the execution_history app path', async () => {
        expect(page.url()).toContain('/app/observability/alerting/execution-history');
      });

      await test.step('page header and tabs are visible', async () => {
        await expect(pageObjects.alertingNavigation.pageHeading('executionHistory')).toBeVisible();
        await expect(executionHistory.rulesTab).toBeVisible();
        await expect(executionHistory.actionPoliciesTab).toBeVisible();
      });

      await test.step('Action policies tab lists the dispatched execution', async () => {
        await executionHistory.openActionPoliciesTab();
        await executionHistory.search(policyName);

        // The policy can dispatch more than once under load, so assert at least one row shows the
        // dispatched outcome for this rule rather than pinning to a single row.
        const dispatchedRows = executionHistory
          .policyRows(policyName)
          .filter({ hasText: 'Dispatched' })
          .filter({ hasText: ruleName });
        await expect(dispatchedRows).not.toHaveCount(0);
      });

      await test.step('policy name opens the details flyout', async () => {
        await executionHistory.openPolicyDetails(policyName);
        await expect(executionHistory.policyDetailsFlyout).toBeVisible();
        await expect(
          executionHistory.policyDetailsFlyout.getByRole('heading', { name: policyName })
        ).toBeVisible();
        await expect(page.getByText('Failed to load workflow')).toHaveCount(0);
      });
    });
  }
);
