/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import { test } from '../fixtures';

const formYaml = (accountId: string) => `name: Conditional form
enabled: true
settings:
  run_as: ${JSON.stringify(accountId)}
triggers:
  - type: form
    title: Report an issue
    description: Tell us what broke
    inputs:
      properties:
        summary:
          type: string
          title: Summary
          minLength: 3
        kind:
          type: string
          title: Kind
          enum: [ui, api]
      required: [summary, kind]
    ui:
      kind:
        ui:widget: radio
steps:
  - name: echo
    type: console
    with:
      message: "{{ form.inputs.summary }}"
`;

test.describe('Workflow form', { tag: tags.stateful.classic }, () => {
  test('an anonymous visitor fills the form and submits it', async ({
    apiServices,
    browser,
    kbnClient,
    kbnUrl,
    scoutSpace,
    serviceAccount,
  }) => {
    const workflow = await apiServices.workflows.create(formYaml(serviceAccount.id));
    const formApi = `/s/${scoutSpace.id}/internal/workflows/workflow/${workflow.id}/forms/default`;
    const headers = { 'elastic-api-version': '1' };
    try {
      await kbnClient.request({
        method: 'PUT',
        path: `${formApi}/access`,
        headers,
        body: { access: { level: 'secret_link' } },
      });
      const { data: published } = await kbnClient.request<{
        url: string;
        status: { online: boolean; reasons: string[] };
      }>({ method: 'GET', path: formApi, headers });
      expect(published.status).toStrictEqual({ online: true, reasons: [] });

      // A new context has no Kibana session, like a visitor who got the link.
      const context = await browser.newContext();
      try {
        const visitor = await context.newPage();
        await visitor.goto(kbnUrl.get(published.url));

        await expect(visitor.getByRole('heading', { name: 'Report an issue' })).toBeVisible();
        await expect(visitor.getByTestId('workflowFormNotice')).toContainText('not Elastic');

        await visitor.getByLabel('Summary').fill('ab');
        await visitor.getByTestId('workflowFormSubmit').click();
        // A filled field keeps its own message. Only the empty choice is "required".
        await expect(visitor.getByText('This field is required')).toHaveCount(1);
        await expect(visitor.getByLabel('Summary')).toHaveAttribute('aria-invalid', 'true');

        await visitor.getByLabel('Summary').fill('Login fails');
        await visitor.getByLabel('ui').check();
        await visitor.getByTestId('workflowFormSubmit').click();

        await expect(visitor.getByTestId('workflowFormSubmitted')).toBeVisible();

        const executionsPath = `/s/${scoutSpace.id}/api/workflows/workflow/${workflow.id}/executions`;
        let executionId: string | undefined;
        await expect
          .poll(async () => {
            const { data } = await kbnClient.request<{ results: Array<{ id: string }> }>({
              method: 'GET',
              path: executionsPath,
            });
            executionId = data.results[0]?.id;
            return data.results.length;
          })
          .toBe(1);
        const { data: execution } = await kbnClient.request<{
          context?: { form?: unknown };
        }>({ method: 'GET', path: `/s/${scoutSpace.id}/api/workflows/executions/${executionId}` });
        expect(execution.context?.form).toStrictEqual({
          inputs: { summary: 'Login fails', kind: 'ui' },
        });
      } finally {
        await context.close();
      }
    } finally {
      // A run still in flight blocks the delete, so stop it first.
      await kbnClient.request({
        method: 'POST',
        path: `/s/${scoutSpace.id}/api/workflows/workflow/${workflow.id}/executions/cancel`,
      });
      await apiServices.workflows.hardDelete(workflow.id);
    }
  });

  test('the Share form modal copies the link and rotates it', async ({
    apiServices,
    browserAuth,
    kbnClient,
    page,
    pageObjects,
    scoutSpace,
    serviceAccount,
  }) => {
    const workflow = await apiServices.workflows.create(formYaml(serviceAccount.id));
    try {
      await kbnClient.request({
        method: 'PUT',
        path: `/s/${scoutSpace.id}/internal/workflows/workflow/${workflow.id}/forms/default/access`,
        headers: { 'elastic-api-version': '1' },
        body: { access: { level: 'secret_link' } },
      });
      await browserAuth.loginAsAdmin();
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
      await pageObjects.workflowEditor.gotoWorkflow(workflow.id);

      await page.testSubj.click('workflowDetailShareFormButton');
      const link = page.testSubj.locator('workflowFormShareUrl');
      await expect(link).toHaveValue(new RegExp(`/s/${scoutSpace.id}/forms/`));
      const firstLink = await link.inputValue();
      await page.testSubj.click('workflowFormShareCopy');
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(firstLink);

      await page.testSubj.click('workflowFormShareRotate');
      await page.testSubj.click('confirmModalConfirmButton');
      await expect(page.testSubj.locator('workflowFormShareConfirm-rotate')).toBeHidden();
      await expect(link).not.toHaveValue(firstLink);
      const rotatedLink = await link.inputValue();
      expect(rotatedLink).toMatch(new RegExp(`/s/${scoutSpace.id}/forms/`));
      await page.testSubj.click('workflowFormShareCopy');
      await expect
        .poll(() => page.evaluate(() => navigator.clipboard.readText()))
        .toBe(rotatedLink);
    } finally {
      await apiServices.workflows.hardDelete(workflow.id);
    }
  });
});
