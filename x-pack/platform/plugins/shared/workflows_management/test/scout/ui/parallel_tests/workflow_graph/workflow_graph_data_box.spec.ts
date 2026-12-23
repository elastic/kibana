/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage } from '@kbn/scout';
import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import { WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID } from '@kbn/workflows';
import type { WorkflowsApiServicesFixture } from '../../fixtures';
import { spaceTest as test } from '../../fixtures';
import { cleanupWorkflowsAndRules } from '../../fixtures/cleanup';
import type { WorkflowsPageObjects } from '../../fixtures/page_objects';

/** A Slack step, the usual example of a step with a connector id, which the form can switch to Data. */
const slackWorkflowYaml = (name: string, connectorIdLine: string) => `
name: ${name}
enabled: false
triggers:
  - type: manual
steps:
  - name: notify
    type: slack
${connectorIdLine}    with:
      message: hello
`;

const CONNECTOR_ID = 'connector-id';

/**
 * The Fixed | Data switch of a field, and the box behind "Data": a text input in which a reference is a chip and the
 * text around it is typed in place, whatever the value is (empty, one reference, or text around references).
 */
test.describe(
  'Workflow graph step form — the Data side of a field',
  { tag: [...tags.stateful.classic] },
  () => {
    test.beforeAll(async ({ scoutSpace }) => {
      await scoutSpace.uiSettings.set({ [WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID]: true });
    });

    test.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsPrivilegedUser();
    });

    test.afterAll(async ({ scoutSpace, apiServices }) => {
      await scoutSpace.uiSettings.unset(WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID);
      await cleanupWorkflowsAndRules({ scoutSpace, apiServices });
    });

    /** Seeds the workflow, opens it on the graph and opens the form of its `notify` step. */
    const openNotifyStep = async (
      {
        apiServices,
        page,
        pageObjects,
      }: {
        apiServices: WorkflowsApiServicesFixture;
        page: ScoutPage;
        pageObjects: WorkflowsPageObjects;
      },
      name: string,
      connectorIdLine: string
    ) => {
      const { created } = await apiServices.workflows.bulkCreate([
        slackWorkflowYaml(name, connectorIdLine),
      ]);
      const editor = pageObjects.workflowEditor;
      await editor.gotoWorkflow(created[0].id);
      await editor.switchToGraphView();
      await page.testSubj.locator('workflowGraphNode-notify').click();
      await expect(pageObjects.workflowGraphAuthoring.stepConfigPanel).toBeVisible();
    };

    test('an empty connector id on Data takes typing, and keeps what was typed', async ({
      apiServices,
      page,
      pageObjects,
    }) => {
      const { workflowEditor: editor, workflowGraphAuthoring: authoring } = pageObjects;
      await openNotifyStep({ apiServices, page, pageObjects }, 'Data box empty', '');

      await authoring.stepField(`${CONNECTOR_ID}-source-data`).click();
      await authoring.stepField(CONNECTOR_ID).click();
      await page.keyboard.type('abc');

      await expect.poll(() => editor.getYamlEditorValue()).toContain('connector-id: abc');

      // Leaving the field shows the text, not an empty box.
      await page.testSubj.locator('workflowStepConfigPanelTypeSubtitle').click();
      await expect(authoring.stepField(CONNECTOR_ID)).toContainText('abc');
    });

    test('a connector id that is one reference takes text typed after it', async ({
      apiServices,
      page,
      pageObjects,
    }) => {
      const { workflowEditor: editor, workflowGraphAuthoring: authoring } = pageObjects;
      await openNotifyStep(
        { apiServices, page, pageObjects },
        'Data box one reference',
        '    connector-id: "{{ a }}"\n'
      );

      const field = authoring.stepField(CONNECTOR_ID);
      await expect(field.getByTestId('workflowReferenceChip')).toHaveCount(1);
      // A click beside the chip (it is short, and the box is wider than this) puts the caret after it.
      await field.click({ position: { x: 250, y: 12 } });
      await page.keyboard.press('End');
      await page.keyboard.type(' zz');

      await expect.poll(() => editor.getYamlEditorValue()).toContain('connector-id: "{{ a }} zz"');
    });

    test('the picker button replaces the whole value with what is picked', async ({
      apiServices,
      page,
      pageObjects,
    }) => {
      const { workflowEditor: editor, workflowGraphAuthoring: authoring } = pageObjects;
      await openNotifyStep(
        { apiServices, page, pageObjects },
        'Data box picker',
        '    connector-id: "{{ a }} a"\n'
      );

      await authoring.stepField(`${CONNECTOR_ID}-pick`).click();
      await page.testSubj.locator('workflowDataReferenceRow-event.spaceId').click();

      await expect
        .poll(() => editor.getYamlEditorValue())
        .toContain('connector-id: "{{ event.spaceId }}"');
      expect(await editor.getYamlEditorValue()).not.toContain('{{ a }}');
    });

    test('a connector id with text around its reference is on Data each time the step is opened', async ({
      apiServices,
      page,
      pageObjects,
    }) => {
      const { workflowGraphAuthoring: authoring } = pageObjects;
      await openNotifyStep(
        { apiServices, page, pageObjects },
        'Data box reopened',
        '    connector-id: "{{ a }} a"\n'
      );
      const data = authoring.stepField(`${CONNECTOR_ID}-source-data`);
      const fixed = authoring.stepField(`${CONNECTOR_ID}-source-fixed`);

      await expect(data).toHaveAttribute('aria-pressed', 'true');
      await expect(fixed).toHaveAttribute('aria-pressed', 'false');

      // A click on the canvas outside the panel and the nodes closes it; the step opens again as it was.
      await page.testSubj.locator('workflowGraphCanvas').click({ position: { x: 24, y: 420 } });
      await expect(authoring.stepConfigPanel).toBeHidden();
      await page.testSubj.locator('workflowGraphNode-notify').click();
      await expect(authoring.stepConfigPanel).toBeVisible();

      await expect(data).toHaveAttribute('aria-pressed', 'true');
      await expect(fixed).toHaveAttribute('aria-pressed', 'false');
      await expect(
        authoring.stepField(CONNECTOR_ID).getByTestId('workflowReferenceChip')
      ).toHaveCount(1);
    });
  }
);
