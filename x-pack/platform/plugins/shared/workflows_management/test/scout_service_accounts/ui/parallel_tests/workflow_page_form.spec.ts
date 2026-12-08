/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import { test } from '../fixtures';

const pageYaml = (accountId: string) => `name: Conditional page form
enabled: true
settings:
  run_as: ${JSON.stringify(accountId)}
triggers:
  - type: page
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
      allOf:
        - if:
            properties:
              kind:
                const: api
            required: [kind]
          then:
            properties:
              endpoint:
                type: string
                title: Endpoint
            required: [endpoint]
    ui:
      kind:
        ui:widget: radio
steps:
  - name: echo
    type: console
    with:
      message: "{{ page.inputs.summary }}"
`;

test.describe('Workflow page form', { tag: tags.stateful.classic }, () => {
  test('an anonymous visitor fills a conditional form and submits it', async ({
    apiServices,
    browser,
    kbnClient,
    kbnUrl,
    scoutSpace,
    serviceAccount,
  }) => {
    const workflow = await apiServices.workflows.create(pageYaml(serviceAccount.id));
    const pageApi = `/s/${scoutSpace.id}/internal/workflows/workflow/${workflow.id}/pages/default`;
    const headers = { 'elastic-api-version': '1' };
    try {
      await kbnClient.request({
        method: 'PUT',
        path: `${pageApi}/access`,
        headers,
        body: { access: { level: 'secret_link' } },
      });
      const { data: published } = await kbnClient.request<{
        url: string;
        status: { online: boolean; reasons: string[] };
      }>({ method: 'GET', path: pageApi, headers });
      expect(published.status).toStrictEqual({ online: true, reasons: [] });

      // A new context has no Kibana session, like a visitor who got the link.
      const context = await browser.newContext();
      try {
        const visitor = await context.newPage();
        await visitor.goto(kbnUrl.get(published.url));

        await expect(visitor.getByRole('heading', { name: 'Report an issue' })).toBeVisible();
        await expect(visitor.getByTestId('workflowPageNotice')).toContainText('not Elastic');
        await expect(visitor.getByLabel('Endpoint')).toBeHidden();

        await visitor.getByLabel('Summary').fill('Login fails');
        await visitor.getByLabel('api').check();
        await expect(visitor.getByLabel('Endpoint')).toBeVisible();

        await visitor.getByTestId('workflowPageSubmit').click();
        await expect(visitor.getByText('This field is required')).toBeVisible();
        // The error belongs to the branch field, not to a root field.
        await expect(visitor.getByLabel('Endpoint')).toHaveAttribute('aria-invalid', 'true');
        await expect(visitor.getByLabel('Summary')).not.toHaveAttribute('aria-invalid', 'true');

        // A value typed in a field that then hides must not reach the run.
        await visitor.getByLabel('Endpoint').fill('/left/over');
        await visitor.getByLabel('ui').check();
        await expect(visitor.getByLabel('Endpoint')).toBeHidden();
        await visitor.getByTestId('workflowPageSubmit').click();

        await expect(visitor.getByTestId('workflowPageSubmitted')).toBeVisible();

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
          context?: { page?: unknown };
        }>({ method: 'GET', path: `/s/${scoutSpace.id}/api/workflows/executions/${executionId}` });
        expect(execution.context?.page).toStrictEqual({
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
});
