/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KbnClient, ScoutPage } from '@kbn/scout';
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

/** The referrer policy that the page sets in its meta tag. */
const readReferrerPolicy = (page: Pick<ScoutPage, 'evaluate'>) =>
  page.evaluate(() => document.querySelector('meta[name="referrer"]')?.getAttribute('content'));

/** Publishes the form of a workflow and returns its public URL. */
const publishForm = async (kbnClient: KbnClient, spaceId: string, workflowId: string) => {
  const formApi = `/s/${spaceId}/internal/workflows/workflow/${workflowId}/forms/default`;
  const headers = { 'elastic-api-version': '1' };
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
  return published.url;
};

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
    try {
      const formUrl = await publishForm(kbnClient, scoutSpace.id, workflow.id);

      // A new context has no Kibana session, like a visitor who got the link.
      const context = await browser.newContext();
      try {
        const visitor = await context.newPage();
        await visitor.goto(kbnUrl.get(formUrl));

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

  test('the browser keeps a form page out of caches and sends no referrer from it', async ({
    apiServices,
    browser,
    kbnClient,
    kbnUrl,
    scoutSpace,
    serviceAccount,
  }) => {
    const workflow = await apiServices.workflows.create(formYaml(serviceAccount.id));
    try {
      const formUrl = await publishForm(kbnClient, scoutSpace.id, workflow.id);
      const context = await browser.newContext();
      try {
        const visitor = await context.newPage();
        // The `Referer` of every request to the form API.
        const formApiReferers: Array<Promise<string | null>> = [];
        visitor.on('request', (request) => {
          if (request.url().includes('/internal/workflows/forms/')) {
            formApiReferers.push(request.headerValue('referer'));
          }
        });

        const form = await visitor.goto(kbnUrl.get(formUrl));
        expect((await form?.allHeaders())?.['cache-control']).toBe('no-store');
        await expect(visitor.getByRole('heading', { name: 'Report an issue' })).toBeVisible();
        expect(await readReferrerPolicy(visitor)).toBe('no-referrer');
        // The form app loads the form after it sets the policy, so the secret never leaves in a
        // `Referer` header.
        expect(formApiReferers.length).toBeGreaterThan(0);
        expect(new Set(await Promise.all(formApiReferers))).toStrictEqual(new Set([null]));

        const missing = await visitor.goto(kbnUrl.get(formUrl.replace(/forms\/.*$/, 'forms/x')));
        expect(missing?.status()).toBe(404);
        expect((await missing?.allHeaders())?.['cache-control']).toBe('no-store');
        expect(await readReferrerPolicy(visitor)).toBe('no-referrer');
      } finally {
        await context.close();
      }
    } finally {
      await apiServices.workflows.hardDelete(workflow.id);
    }
  });
});
