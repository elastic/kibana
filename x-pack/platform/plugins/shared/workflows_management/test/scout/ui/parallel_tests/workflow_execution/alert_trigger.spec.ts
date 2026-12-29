/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import { waitForQuotaWindow } from '../../../common/utils/wait_for_quota_window';
import type { WorkflowsApiServicesFixture } from '../../fixtures';
import { spaceTest as test } from '../../fixtures';
import { cleanupWorkflowsAndRules } from '../../fixtures/cleanup';
import {
  ALERT_PROPAGATION_TIMEOUT,
  ALERT_TRIGGER_TEST_TIMEOUT,
  EXECUTION_TIMEOUT,
} from '../../fixtures/constants';
import {
  getCreateObsAlertRuleWorkflowYaml,
  getCreateSecurityAlertRuleWorkflowYaml,
  getPrintAlertsWorkflowYaml,
  getTestAlertsIndex,
  getTriggerAlertWorkflowYaml,
  TEST_ALERTS_INDEX_PATTERN,
} from '../../fixtures/workflows';

/**
 * Security detection alerts embed the original document, so we can assert on alert_id.
 * Generic alerting alerts (obs/ESS) contain Kibana alert metadata without original doc
 * fields — we verify the output is non-empty (the step ran) and contains alert info.
 */
const assertAlertOutputs = (
  outputs: string[],
  mockAlerts: Array<{ alert_id: string }>,
  isSecurityProject: boolean
) => {
  if (isSecurityProject) {
    for (const alertId of mockAlerts.map((a) => a.alert_id)) {
      expect(outputs.some((output) => output.includes(alertId))).toBe(true);
    }
  } else {
    for (const output of outputs) {
      expect(output).toContain('alert');
    }
  }
};

/**
 * Returns the correct "create alert rule" workflow YAML based on the project type.
 * - Security: uses the detection engine API
 * - Observability / ESS: uses the generic Kibana alerting API with .es-query rule type
 */
const getCreateAlertRuleWorkflow = (projectType: string | undefined) => {
  if (projectType === 'security') {
    return getCreateSecurityAlertRuleWorkflowYaml;
  }
  return getCreateObsAlertRuleWorkflowYaml;
};

/** The rule is created inside a workflow, so its ID has to be looked up afterwards. */
const findRuleId = async (apiServices: WorkflowsApiServicesFixture, spaceId: string) => {
  const { data } = await apiServices.alerting.rules.find({ per_page: 100 }, spaceId);
  const rules = data.data as Array<{ id: string }>;
  expect(rules).toHaveLength(1);
  return rules[0].id;
};

/**
 * Drives the alert chain without waiting on the rule's schedule: rules run at the
 * 1m minimum a default deployment allows, which would dominate the test.
 *
 * `_run_soon` reports soft failures (rule already running, task update conflict)
 * as a 200 with a message body that Scout's helper does not surface, so keep
 * kicking the rule until every target workflow has an execution. Re-running is
 * safe because both rule types de-duplicate already-seen documents.
 *
 * The rule is disabled once the alerts land so later scheduled runs cannot
 * inflate the execution counts the test asserts on.
 */
const fireAlertsAndStopRule = async ({
  apiServices,
  spaceId,
  targetWorkflowIds,
}: {
  apiServices: WorkflowsApiServicesFixture;
  spaceId: string;
  targetWorkflowIds: string[];
}) => {
  const ruleId = await findRuleId(apiServices, spaceId);

  await expect(async () => {
    await apiServices.alerting.rules.runSoon(ruleId, spaceId);

    const executionCounts = await Promise.all(
      targetWorkflowIds.map(async (workflowId) => {
        const { total } = await apiServices.workflows.getExecutions(workflowId);
        return total;
      })
    );

    expect(executionCounts.every((count) => count > 0)).toBe(true);
  }).toPass({ timeout: ALERT_PROPAGATION_TIMEOUT, intervals: [5_000] });

  await apiServices.alerting.rules.disable(ruleId, spaceId);
};

// Alert trigger tests run on Security and Observability (and ESS), but NOT on Elasticsearch/Search.
// Security uses the detection engine API; Observability uses the generic alerting API.
test.describe(
  'Workflow execution - Alert triggers',
  {
    tag: [
      ...tags.stateful.classic,
      ...tags.serverless.security.complete,
      ...tags.serverless.observability.complete,
    ],
  },
  () => {
    test.beforeEach(async ({ browserAuth }) => {
      // Custom role with extra privileges beyond the default editor:
      // 1. Write to test index (workflow indexes alert docs to trigger the rule)
      // 2. Create ingest pipelines (workflow creates add_timestamp_if_missing pipeline)
      // Detection/alerting rule creation uses kibana.request, so Kibana 'all' base privilege covers it.
      await browserAuth.loginWithCustomRole({
        elasticsearch: {
          cluster: ['manage_ingest_pipelines'],
          indices: [
            {
              names: [TEST_ALERTS_INDEX_PATTERN],
              privileges: ['write', 'read', 'view_index_metadata', 'create_index', 'delete_index'],
            },
          ],
        },
        kibana: [
          {
            base: ['all'],
            feature: {},
            spaces: ['*'],
          },
        ],
      });
    });

    test.afterEach(async ({ scoutSpace, apiServices, esClient }) => {
      await cleanupWorkflowsAndRules({ scoutSpace, apiServices });
      // The alert documents outlive the rules, so a later test in this space would
      // otherwise match them and fire unexpected workflow executions.
      await esClient.indices.delete(
        { index: getTestAlertsIndex(scoutSpace.id) },
        { ignore: [404] }
      );
    });

    test('should trigger workflow from alert', async ({
      pageObjects,
      page,
      apiServices,
      config,
      scoutSpace,
    }) => {
      test.setTimeout(ALERT_TRIGGER_TEST_TIMEOUT);
      await waitForQuotaWindow();
      const getCreateAlertRuleYaml = getCreateAlertRuleWorkflow(config.projectType);
      const alertsIndex = getTestAlertsIndex(scoutSpace.id);

      const singleWorkflowName = 'Handle single alert';
      const multipleWorkflowName = 'Handle multiple alerts';
      const createAlertRuleWorkflowName = 'Create alert rule workflow';
      const triggerAlertWorkflowName = 'Trigger alert workflow';
      const mockAlerts = [
        {
          severity: 'high',
          alert_id: 'bruteforce_login_attempt',
          description:
            'Multiple failed login attempts detected from IP 192.168.1.45 targeting admin account. 15 failures in 3 minutes exceeding threshold.',
          category: 'authentication',
          timestamp: '2023-11-15T08:23:45Z',
        },
        {
          severity: 'critical',
          alert_id: 'suspicious_data_transfer',
          description:
            'Unusual outbound data transfer of 2.3GB to unrecognized external domain detected from workstation WS-0023. Transfer occurred outside business hours.',
          category: 'data_exfiltration',
          timestamp: '2023-11-15T09:17:32Z',
        },
      ];

      // Create all 4 workflows via bulk API in a single request
      const { created } = await apiServices.workflows.bulkCreate([
        getPrintAlertsWorkflowYaml(singleWorkflowName, mockAlerts.length),
        getPrintAlertsWorkflowYaml(multipleWorkflowName, 1),
        getCreateAlertRuleYaml(createAlertRuleWorkflowName, alertsIndex),
        getTriggerAlertWorkflowYaml(triggerAlertWorkflowName, alertsIndex),
      ]);
      const [singleWorkflow, multipleWorkflow, createAlertRuleWorkflow, triggerAlertWorkflow] =
        created;

      // Navigate to alert rule creation workflow and execute
      await pageObjects.workflowEditor.gotoWorkflow(createAlertRuleWorkflow.id);
      await pageObjects.workflowEditor.executeWorkflowWithInputs({
        wf_single_alert: singleWorkflow.id,
        wf_multiple_alerts: multipleWorkflow.id,
      });

      await pageObjects.workflowExecution.waitForExecutionStatus('completed', EXECUTION_TIMEOUT);

      // Navigate to alert trigger workflow and execute (indexes docs that fire the rule)
      await pageObjects.workflowEditor.gotoWorkflow(triggerAlertWorkflow.id);
      await pageObjects.workflowEditor.executeWorkflowWithInputs({ alerts: mockAlerts });

      await pageObjects.workflowExecution.waitForExecutionStatus('completed', EXECUTION_TIMEOUT);

      const targetWorkflowIds = [singleWorkflow.id, multipleWorkflow.id];
      await fireAlertsAndStopRule({ apiServices, spaceId: scoutSpace.id, targetWorkflowIds });

      // Open each page with the final counts instead of waiting for the badge to refresh.
      await expect
        .poll(async () => (await apiServices.workflows.rawGetQuotas(targetWorkflowIds)).data, {
          timeout: ALERT_PROPAGATION_TIMEOUT,
        })
        .toMatchObject({
          [singleWorkflow.id]: [{ key: 'alert', used: mockAlerts.length }],
          [multipleWorkflow.id]: [{ key: 'alert', used: 1 }],
        });

      // Validate single-alert workflow executions (one alert per execution)
      await pageObjects.workflowEditor.gotoWorkflowExecutions(singleWorkflow.id);

      const singleWorkflowExecutions = page.testSubj.locator('workflowExecutionListItem');
      await expect(singleWorkflowExecutions).toHaveCount(mockAlerts.length, {
        timeout: ALERT_PROPAGATION_TIMEOUT,
      });
      const quota = page.testSubj.locator('workflowTriggerQuotaUsage');
      await expect(quota).toHaveText('Quota: 2 / 2 (alert)');

      // Security detection alerts embed the original document, so we can assert on alert_id.
      // Generic alerting alerts (obs/ESS) contain Kibana alert metadata without original doc fields,
      // so we only verify execution structure (counts, iterations) for those.
      const isSecurityProject = config.projectType === 'security';

      const actualSingleOutputs: string[] = [];
      for (let i = 0; i < mockAlerts.length; i++) {
        // eslint-disable-next-line playwright/no-nth-methods -- iterating over execution list items by index
        await singleWorkflowExecutions.nth(i).click();

        await pageObjects.workflowExecution.waitForExecutionStatus('completed', EXECUTION_TIMEOUT);
        await pageObjects.workflowExecution.expandStepsTree();

        // Only 1 iteration per execution (single-alert mode)
        const logEachAlertButton = await pageObjects.workflowExecution.getStep(
          'foreach_log_each_alert > Iteration #0 > log_each_alert'
        );
        await logEachAlertButton.click();

        const stepOutput = await pageObjects.workflowExecution.getStepResultJson<unknown>('output');
        actualSingleOutputs.push(JSON.stringify(stepOutput));

        await page.testSubj.click('workflowBackToExecutionsLink');
        await page.testSubj.waitForSelector('workflowExecutionList', { state: 'visible' });
      }

      assertAlertOutputs(actualSingleOutputs, mockAlerts, isSecurityProject);

      // Validate multiple-alerts workflow execution (all alerts in one execution)
      await pageObjects.workflowEditor.gotoWorkflowExecutions(multipleWorkflow.id);

      const multipleWorkflowExecutions = page.testSubj.locator('workflowExecutionListItem');
      await expect(multipleWorkflowExecutions).toHaveCount(1, {
        timeout: ALERT_PROPAGATION_TIMEOUT,
      });
      await expect(quota).toHaveText('Quota: 1 / 1 (alert)');

      await multipleWorkflowExecutions.click();

      await pageObjects.workflowExecution.waitForExecutionStatus('completed', EXECUTION_TIMEOUT);
      await pageObjects.workflowExecution.expandStepsTree();

      // 2 iterations (both alerts in single execution)
      const iterationOutputs: string[] = [];
      for (let i = 0; i < mockAlerts.length; i++) {
        const logEachAlertButton = await pageObjects.workflowExecution.getStep(
          `foreach_log_each_alert > Iteration #${i} > log_each_alert`
        );
        await logEachAlertButton.click();

        const alertOutput =
          await pageObjects.workflowExecution.getStepResultJson<unknown>('output');
        iterationOutputs.push(JSON.stringify(alertOutput));
      }

      assertAlertOutputs(iterationOutputs, mockAlerts, isSecurityProject);
    });

    test('should not trigger a disabled workflow when alert fires', async ({
      pageObjects,
      page,
      apiServices,
      config,
      scoutSpace,
    }) => {
      test.setTimeout(ALERT_TRIGGER_TEST_TIMEOUT);
      const getCreateAlertRuleYaml = getCreateAlertRuleWorkflow(config.projectType);
      const alertsIndex = getTestAlertsIndex(scoutSpace.id);

      const disabledWorkflowName = 'Disabled alert target';
      const canaryWorkflowName = 'Canary alert target';
      const createRuleWorkflowName = 'Create rule for disabled test';
      const triggerAlertWorkflowName = 'Trigger alert for disabled test';

      const mockAlerts = [
        {
          severity: 'medium',
          alert_id: 'disabled_workflow_test_alert',
          description: 'Alert that should NOT trigger a disabled workflow.',
          category: 'test',
          timestamp: '2023-12-01T00:00:00Z',
        },
      ];

      // Create four workflows: the target to be disabled, a canary that stays enabled
      // (to prove alerts actually propagated), plus rule-creation and alert-trigger helpers.
      const { created } = await apiServices.workflows.bulkCreate([
        getPrintAlertsWorkflowYaml(disabledWorkflowName),
        getPrintAlertsWorkflowYaml(canaryWorkflowName),
        getCreateAlertRuleYaml(createRuleWorkflowName, alertsIndex),
        getTriggerAlertWorkflowYaml(triggerAlertWorkflowName, alertsIndex),
      ]);
      const [disabledWorkflow, canaryWorkflow, createRuleWorkflow, triggerAlertWorkflow] = created;

      // Set up the alert rule with two actions:
      // - wf_single_alert -> the workflow we will disable
      // - wf_multiple_alerts -> the canary that stays enabled (proves alerts fired)
      await pageObjects.workflowEditor.gotoWorkflow(createRuleWorkflow.id);
      await pageObjects.workflowEditor.executeWorkflowWithInputs({
        wf_single_alert: disabledWorkflow.id,
        wf_multiple_alerts: canaryWorkflow.id,
      });
      await pageObjects.workflowExecution.waitForExecutionStatus('completed', EXECUTION_TIMEOUT);

      // Disable the target workflow from the workflows list UI
      await pageObjects.workflowList.navigate();
      await page.testSubj.waitForSelector('workflowListTable', { state: 'visible' });

      const toggleSwitch = pageObjects.workflowList.getWorkflowStateToggle(disabledWorkflowName);
      await expect(toggleSwitch).toBeChecked();
      await toggleSwitch.click();
      await page.testSubj.waitForSelector('workflowsDisableConfirmationModal', {
        state: 'visible',
      });
      await expect(
        page.testSubj.locator('workflowLinkedRulesCallout').getByRole('link')
      ).toHaveCount(1);
      await page.testSubj.click('confirmModalConfirmButton');
      await expect(toggleSwitch).not.toBeChecked();

      // Trigger alerts — the rule will fire both actions, but only the canary should execute
      await pageObjects.workflowEditor.gotoWorkflow(triggerAlertWorkflow.id);
      await pageObjects.workflowEditor.executeWorkflowWithInputs({ alerts: mockAlerts });
      await pageObjects.workflowExecution.waitForExecutionStatus('completed', EXECUTION_TIMEOUT);

      // The canary receiving an execution proves the alerts propagated.
      await fireAlertsAndStopRule({
        apiServices,
        spaceId: scoutSpace.id,
        targetWorkflowIds: [canaryWorkflow.id],
      });

      await pageObjects.workflowEditor.gotoWorkflowExecutions(canaryWorkflow.id);

      const canaryExecutions = page.testSubj.locator('workflowExecutionListItem');
      await expect(canaryExecutions).toHaveCount(1, { timeout: ALERT_PROPAGATION_TIMEOUT });

      // Now verify the disabled workflow has zero executions.
      // The canary already received its execution, so any alert-triggered execution
      // for the disabled workflow would have appeared by now.
      await pageObjects.workflowList.navigate();
      await pageObjects.workflowList
        .getWorkflowAction(disabledWorkflowName, 'editWorkflowAction')
        .click();
      await page.getByRole('button', { name: 'Executions' }).click();
      await page.testSubj.waitForSelector('workflowExecutionList', { state: 'visible' });

      const disabledExecutions = page.testSubj.locator('workflowExecutionListItem');
      await expect(disabledExecutions).toHaveCount(0);
    });
  }
);
