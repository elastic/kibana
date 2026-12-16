/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import { WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID } from '@kbn/workflows';
import { spaceTest as test } from '../fixtures';
import { getDummyWorkflowYaml } from '../fixtures/workflows';

test.describe('Workflow access dialog', { tag: tags.stateful.classic }, () => {
  let workflowId: string | undefined;
  let ownerHeaders: Record<string, string>;
  let owner: { username: string; displayName: string; profileId: string };
  let viewer: { username: string; displayName: string };
  const apiHeaders = {
    'kbn-xsrf': 'scout',
    'x-elastic-internal-origin': 'kibana',
    'elastic-api-version': '2023-10-31',
  };

  test.beforeAll(async ({ apiClient, scoutSpace, samlAuth }) => {
    await scoutSpace.uiSettings.set({ [WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID]: true });
    // Resolve real identities from the live session — local SAML synthesizes
    // `elastic_<role>` / `test <role>`, while Cloud authenticates real QA accounts.
    // getUserData also activates each profile so it appears in the access picker.
    const {
      username: ownerUsername,
      full_name: ownerFullName,
      email: ownerEmail,
    } = await samlAuth.session.getUserData('editor');
    const ownerProfile = await apiClient.get('internal/security/user_profile', {
      headers: { ...apiHeaders, ...(await samlAuth.asInteractiveUser('editor')).cookieHeader },
    });
    expect(ownerProfile.statusCode, JSON.stringify(ownerProfile.body)).toBe(200);
    owner = {
      username: ownerUsername,
      displayName: ownerFullName || ownerEmail || ownerUsername,
      profileId: ownerProfile.body.uid,
    };
    const {
      username: viewerUsername,
      full_name: viewerFullName,
      email: viewerEmail,
    } = await samlAuth.session.getUserData('viewer');
    viewer = {
      username: viewerUsername,
      displayName: viewerFullName || viewerEmail || viewerUsername,
    };
  });

  test.beforeEach(async () => {
    workflowId = undefined;
  });

  test.afterEach(async ({ apiClient, scoutSpace, esClient }) => {
    if (workflowId) {
      await esClient.indices.refresh({
        index: ['.workflows-executions*', '.workflows-step-executions*'],
        expand_wildcards: ['open', 'hidden'],
        allow_no_indices: true,
        ignore_unavailable: true,
      });
      const response = await apiClient.delete(
        `s/${scoutSpace.id}/api/workflows/workflow/${workflowId}?force=true&acknowledgeAclLoss=true`,
        {
          headers: {
            ...ownerHeaders,
            'kbn-xsrf': 'scout',
            'elastic-api-version': '2023-10-31',
          },
        }
      );
      expect(response.statusCode, JSON.stringify(response.body)).toBe(200);
    }
  });

  test.afterAll(async ({ scoutSpace }) => {
    await scoutSpace.uiSettings.unset(WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID);
    await scoutSpace.savedObjects.cleanStandardList();
  });

  test('saves private and public access through the shared form', async ({
    page,
    pageObjects,
    browserAuth,
    samlAuth,
  }, testInfo) => {
    test.setTimeout(120_000);
    ownerHeaders = (await samlAuth.asInteractiveUser('editor')).cookieHeader;
    await browserAuth.loginAsPrivilegedUser();
    const editor = pageObjects.workflowEditor;
    await editor.gotoNewWorkflow();
    await expect(page.testSubj.locator('~shareTopNavButton')).toHaveCount(0);
    await editor.setYamlEditorValue(getDummyWorkflowYaml('Shared access form'));
    await editor.saveWorkflow();
    workflowId = new URL(page.url()).pathname.split('/').at(-1);
    if (!workflowId || workflowId === 'create') throw new Error('Workflow was not created');
    await editor.gotoWorkflow(workflowId);
    await editor.openAccessDialog();
    await expect(page.getByRole('heading', { name: 'Access control', exact: true })).toBeVisible();
    await expect(editor.accessMode).toContainText('Public');
    await expect(page.getByText('Owner (you)', { exact: true })).toBeVisible();
    await expect(page.getByText(owner.displayName, { exact: true })).toBeVisible();
    expect(
      (await page.checkA11y({ include: ['[aria-labelledby="workflowAccessTitle"]'] })).violations
    ).toStrictEqual([]);
    await editor.setAccessMode('private');
    await editor.addAccessUser(viewer.displayName);
    await editor.setAccessRole(viewer.username, 'executor');
    await page.testSubj.click('workflowAccessSave');
    await expect(
      page.getByText(
        'Selected users must have the Workflows privileges required for their access roles in this space.',
        { exact: true }
      )
    ).toBeVisible();
    await editor.setAccessRole(viewer.username, 'viewer');
    await expect(page.getByText('Owner (you)', { exact: true })).toBeVisible();
    expect(
      (await page.checkA11y({ include: ['[aria-labelledby="workflowAccessTitle"]'] })).violations
    ).toStrictEqual([]);
    await page.screenshot({
      path: testInfo.outputPath('workflow_access.png'),
      animations: 'disabled',
    });
    await editor.saveAccess();
    await editor.gotoWorkflow(workflowId);
    await editor.openAccessDialog();
    await expect(editor.accessMode).toContainText('Private');
    await expect(editor.accessRole(viewer.username)).toContainText('Viewer');
    await editor.setAccessMode('public');
    await editor.saveAccess();
    await editor.gotoWorkflow(workflowId);
    await editor.openAccessDialog();
    await expect(editor.accessMode).toContainText('Public');
  });

  for (const enabled of [true, false]) {
    test(`lets an executor test a saved workflow with enabled=${enabled}`, async ({
      apiClient,
      browserAuth,
      pageObjects,
      page,
      scoutSpace,
      samlAuth,
    }) => {
      test.setTimeout(120_000);
      const editor = pageObjects.workflowEditor;
      ownerHeaders = (await samlAuth.asInteractiveUser('admin')).cookieHeader;
      const created = await apiClient.post(`s/${scoutSpace.id}/api/workflows/workflow`, {
        headers: { ...apiHeaders, ...ownerHeaders },
        body: {
          yaml: getDummyWorkflowYaml('Executor access').replace(
            'enabled: true',
            `enabled: ${enabled}`
          ),
        },
      });
      expect(created.statusCode, JSON.stringify(created.body)).toBe(200);
      workflowId = created.body.id;
      if (!workflowId) throw new Error('Workflow was not created');
      const shared = await apiClient.put(
        `s/${scoutSpace.id}/internal/workflows/${workflowId}/access_control`,
        {
          headers: { ...apiHeaders, ...ownerHeaders },
          body: {
            access_mode: 'private',
            entries: [{ type: 'user', id: owner.profileId, role: 'executor' }],
          },
        }
      );
      expect(shared.statusCode, JSON.stringify(shared.body)).toBe(200);
      await browserAuth.loginAsPrivilegedUser();
      await editor.gotoWorkflow(workflowId);
      await expect(editor.saveButton).toBeDisabled();
      await editor.hoverDisabledAccessButton();
      await expect(page.testSubj.locator('~shareTopNavButton')).toBeDisabled();
      await expect(
        page.getByText('Only the workflow owner and administrators can manage access.', {
          exact: true,
        })
      ).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(editor.runButton).toBeEnabled();
      await editor.executeWorkflowFromBottomBar({ message: 'Executor run' });
      await pageObjects.workflowExecution.waitForExecutionStatus('completed', 60000);
      const saved = await page.request.get(
        `${new URL(page.url()).origin}/s/${scoutSpace.id}/api/workflows/workflow/${workflowId}`,
        { headers: { 'elastic-api-version': '2023-10-31' } }
      );
      expect(saved.status()).toBe(200);
      expect(await saved.json()).toMatchObject({
        enabled,
        permissions: { execute: true, edit: false },
      });
      await expect
        .poll(async () => {
          const history = await page.request.get(
            `${new URL(page.url()).origin}/s/${
              scoutSpace.id
            }/api/workflows/workflow/${workflowId}/executions`,
            { headers: { 'elastic-api-version': '2023-10-31' } }
          );
          expect(history.status()).toBe(200);
          return (await history.json()).results.map(({ status }: { status: string }) => status);
        })
        .toStrictEqual(['completed']);
    });
  }
});
