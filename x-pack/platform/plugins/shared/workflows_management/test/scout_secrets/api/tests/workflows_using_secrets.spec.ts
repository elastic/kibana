/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture } from '@kbn/scout';
import { apiTest, getPlaywrightTagsFor } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

const HEADERS = { 'kbn-xsrf': 'scout', 'x-elastic-internal-origin': 'kibana' };
// Unique to this run, so that leftovers of an interrupted run never collide with it.
const RUN_ID = Math.random().toString(36).slice(2, 8);

/** A workflow whose only step, of this type, sends this text in its inputs. */
const workflowYaml = ({ stepType, text }: { stepType: 'http' | 'console'; text: string }) => `
name: Uses secrets ${RUN_ID}
enabled: true
triggers:
  - type: manual
steps:
  - name: step
    type: ${stepType}
    with:
${stepType === 'http' ? `      url: https://example.com\n      headers:\n        Authorization: "${text}"` : `      message: "${text}"`}
`;

/** No secret has this name: a workflow may still use it, as the secret can be created later. */
const MISSING_SECRET = `missing_${RUN_ID}`;

// Local only: Elastic Cloud deployments do not boot with the `secrets` config set.
const LOCAL_STATEFUL_CLASSIC = getPlaywrightTagsFor('stateful', 'classic', 'local');

apiTest.describe('Workflows that use secrets', { tag: LOCAL_STATEFUL_CLASSIC }, () => {
  let headers: Record<string, string>;
  /** The workflows this suite created, so that teardown deletes only those. */
  const createdIds = new Set<string>();

  const createWorkflow = async (apiClient: ApiClientFixture, yaml: string) => {
    const response = await apiClient.post('api/workflows/workflow', {
      headers,
      body: { yaml },
      responseType: 'json',
    });
    expect(response).toHaveStatusCode(200);
    createdIds.add(response.body.id);
    return response.body;
  };

  apiTest.beforeAll(async ({ samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
    headers = { ...HEADERS, ...cookieHeader };
  });

  apiTest.afterAll(async ({ apiClient }) => {
    if (createdIds.size > 0) {
      await apiClient.delete('api/workflows', {
        headers,
        body: { ids: [...createdIds] },
        responseType: 'json',
      });
    }
  });

  apiTest('tells the browser that secrets are enabled', async ({ apiClient }) => {
    const response = await apiClient.post('api/core/capabilities', {
      headers,
      body: { applications: [] },
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(200);
    expect(response.body.workflowsSecrets).toStrictEqual({ enabled: true });
  });

  apiTest(
    'saves a workflow that uses a secret where it may as valid, even when the secret does not exist',
    async ({ apiClient }) => {
      const workflow = await createWorkflow(
        apiClient,
        workflowYaml({ stepType: 'http', text: `Bearer {{ secrets.${MISSING_SECRET} }}` })
      );

      expect(workflow.valid).toBe(true);
      expect(workflow.enabled).toBe(true);
    }
  );

  apiTest(
    'saves a workflow that breaks a secret rule as invalid and disabled',
    async ({ apiClient }) => {
      const workflow = await createWorkflow(
        apiClient,
        workflowYaml({ stepType: 'console', text: `{{ secrets.${MISSING_SECRET} }}` })
      );

      expect(workflow.valid).toBe(false);
      expect(workflow.enabled).toBe(false);
    }
  );

  apiTest('reports a broken secret rule when it validates a workflow', async ({ apiClient }) => {
    const response = await apiClient.post('api/workflows/validate', {
      headers: { ...headers, 'elastic-api-version': '1' },
      body: {
        yaml: workflowYaml({ stepType: 'console', text: `{{ secrets.${MISSING_SECRET} }}` }),
      },
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(200);
    expect(response.body.valid).toBe(false);
    expect(response.body.diagnostics).toStrictEqual([
      expect.objectContaining({
        severity: 'error',
        source: 'secrets',
        ruleId: 'secretMisplaced',
        path: ['steps', 0, 'with', 'message'],
      }),
    ]);
  });
});
