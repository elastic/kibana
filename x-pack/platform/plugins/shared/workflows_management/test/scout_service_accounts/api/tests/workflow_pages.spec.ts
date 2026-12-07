/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import type { ApiClientFixture } from '@kbn/scout';
import { apiTest, AUDIT_LOG_PATH } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import type { WorkflowExecutionDto } from '@kbn/workflows';
import { deleteBoundWorkflow } from '../fixtures/bound_workflows';
import {
  authenticationStep,
  createServiceAccountSuite,
  waitStep,
} from '../fixtures/service_account_suite';

const PAGES_SETTING = 'workflows:pages:enabled';
// The page app posts JSON to the internal page API, like any Kibana app.
const PAGE_API_HEADERS = {
  'content-type': 'application/json',
  'kbn-xsrf': 'scout',
  'x-elastic-internal-origin': 'kibana',
};
const USER_AGENT = `scout-workflow-pages-${Date.now()}`;
// Creating, running, and waiting for a service-account run takes longer than the default.
const RUN_TEST_TIMEOUT_MS = 120_000;
// How long to keep submitting to a page until its submit budget answers 429.
const BUDGET_POLL_TIMEOUT_MS = 30_000;

const DEFAULT_PAGE_STEPS = `${authenticationStep}  - name: echo
    type: console
    with:
      message: "{{ page.inputs.summary }} x{{ page.inputs.count }}"
`;

const pageYaml = (
  accountId: string,
  {
    steps = DEFAULT_PAGE_STEPS,
    settings = '',
    before = '',
  }: { steps?: string; settings?: string; before?: string } = {}
) => `name: Bug intake
enabled: true
settings:
  run_as: ${accountId}
${settings}${before}triggers:
  - type: page
    title: Report a bug
    inputs:
      properties:
        summary:
          type: string
          minLength: 3
        count:
          type: number
      required: [summary]
steps:
${steps}`;

interface AuditRecord {
  '@timestamp'?: string;
  event?: { action?: string; outcome?: string };
  message?: string;
  user_agent?: { original?: string };
  client?: { ip?: string };
}

const readAuditLog = (): AuditRecord[] => {
  try {
    return readFileSync(AUDIT_LOG_PATH, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as AuditRecord);
  } catch {
    return [];
  }
};

apiTest.describe(
  '[NON-MKI] Workflow pages: public routes',
  { tag: ['@local-stateful-classic'] },
  () => {
    const { getContext, setup, teardown, cleanupWorkflows } = createServiceAccountSuite();

    apiTest.beforeAll(setup);

    apiTest.afterEach(async ({ apiClient }) => cleanupWorkflows(apiClient));

    apiTest.afterAll(teardown);

    const internal = () => ({ ...getContext().headers, 'elastic-api-version': '1' });
    const pageApi = (id: string, spacePrefix = '') =>
      `${spacePrefix}internal/workflows/workflow/${id}/pages/default`;

    /** Creates a workflow in a named space. The caller disables it before it deletes the space. */
    const createInSpace = async (
      apiClient: ApiClientFixture,
      { space, id }: { space: string; id: string },
      yaml: string
    ) => {
      const response = await apiClient.post(`s/${space}/api/workflows/workflow`, {
        headers: getContext().headers,
        body: { id, yaml },
        responseType: 'json',
      });
      expect(response, JSON.stringify(response.body)).toHaveStatusCode(200);
      return id;
    };

    /** Creates a bound workflow with a page, publishes the page, and returns its public path. */
    const createPublishedPage = async (
      apiClient: ApiClientFixture,
      { yaml, space }: { yaml?: string; space?: { space: string; id: string } } = {}
    ) => {
      const { accountId, create } = getContext();
      const spacePrefix = space ? `s/${space.space}/` : '';
      const id = space
        ? await createInSpace(apiClient, space, yaml ?? pageYaml(accountId))
        : await create(apiClient, yaml ?? pageYaml(accountId));
      const published = await apiClient.put(`${pageApi(id, spacePrefix)}/access`, {
        headers: internal(),
        body: { access: { level: 'secret_link' } },
        responseType: 'json',
      });
      expect(published, JSON.stringify(published.body)).toHaveStatusCode(200);
      const page = await apiClient.get(pageApi(id, spacePrefix), {
        headers: internal(),
        responseType: 'json',
      });
      expect(page).toHaveStatusCode(200);
      expect(page.body.status).toStrictEqual({ online: true, reasons: [] });
      return { id, path: (page.body.url as string).replace(/^\//, '') };
    };

    const listExecutions = async (apiClient: ApiClientFixture, id: string, spacePrefix = '') => {
      const response = await apiClient.get(
        `${spacePrefix}api/workflows/workflow/${id}/executions`,
        {
          headers: getContext().headers,
          responseType: 'json',
        }
      );
      expect(response).toHaveStatusCode(200);
      return response.body.results as WorkflowExecutionDto[];
    };

    /** The JSON API of a page URL: the same space, ids, and secret. */
    const toApiPath = (path: string) =>
      path.replace(/(^|\/)pages\//, '$1internal/workflows/pages/');

    const submit = (apiClient: ApiClientFixture, path: string, values: object) =>
      apiClient.post(toApiPath(path), {
        headers: { ...PAGE_API_HEADERS, 'user-agent': USER_AGENT },
        body: values,
        responseType: 'json',
      });

    const getDefinition = (apiClient: ApiClientFixture, path: string) =>
      apiClient.get(toApiPath(path), { headers: PAGE_API_HEADERS, responseType: 'json' });

    /** Checks that a run used the service account, also for steps that ran after a resume. */
    const expectRunsAs = (execution: WorkflowExecutionDto, accountId: string) => {
      expect(execution.effectiveIdentity).toStrictEqual({ type: 'service_account', id: accountId });
      expect(
        JSON.stringify(
          execution.stepExecutions?.find((step) => step.stepId === 'authenticate')?.output
        )
      ).toContain(accountId);
    };

    const resumeApproval = async (apiClient: ApiClientFixture, execution: WorkflowExecutionDto) => {
      const response = await apiClient.post(`api/workflows/executions/${execution.id}/resume`, {
        headers: getContext().headers,
        body: {
          input: { approved: true },
          stepExecutionId: execution.stepExecutions?.find((step) => step.stepId === 'approval')?.id,
        },
        responseType: 'json',
      });
      expect(response, JSON.stringify(response.body)).toHaveStatusCode(200);
    };

    apiTest(
      'a valid secret does not open another workflow, page, or space',
      async ({ apiClient, kbnClient }) => {
        apiTest.setTimeout(RUN_TEST_TIMEOUT_MS);
        const pageA = await createPublishedPage(apiClient);
        const pageB = await createPublishedPage(apiClient);
        const secretA = pageA.path.split('/k/')[1];
        const space = `pages-isolation-${Date.now()}`;
        await kbnClient.spaces.create({ id: space, name: space });
        // Known before the create, so the cleanup deletes it even when publishing fails.
        const pageCId = `pages-space-${Date.now()}`;

        try {
          // The link of a page in a named space carries the space, and opens there.
          const pageC = await createPublishedPage(apiClient, { space: { space, id: pageCId } });
          expect(pageC.path.startsWith(`s/${space}/pages/`)).toBe(true);
          expect(await apiClient.get(pageC.path, { responseType: 'text' })).toHaveStatusCode(200);
          expect(await getDefinition(apiClient, pageC.path)).toHaveStatusCode(200);
          expect(await submit(apiClient, pageC.path, { summary: 'Login fails' })).toHaveStatusCode(
            200
          );
          // The run starts and completes in the page's space, not the default one.
          await expect
            .poll(
              async () =>
                (await listExecutions(apiClient, pageC.id, `s/${space}/`)).map(
                  ({ status }) => status
                ),
              { timeout: RUN_TEST_TIMEOUT_MS / 2 }
            )
            .toStrictEqual(['completed']);
          const secretC = pageC.path.split('/k/')[1];

          for (const path of [
            `pages/${pageB.id}/default/k/${secretA}`,
            `pages/${pageA.id}/other/k/${secretA}`,
            `s/${space}/pages/${pageA.id}/default/k/${secretA}`,
            `pages/${pageC.id}/default/k/${secretC}`,
          ]) {
            expect(await apiClient.get(path, { responseType: 'text' }), path).toHaveStatusCode(404);
            expect(await getDefinition(apiClient, path), path).toHaveStatusCode(404);
            expect(
              await submit(apiClient, path, { summary: 'Login fails' }),
              path
            ).toHaveStatusCode(404);
          }
        } finally {
          // A run still in flight blocks the delete, so stop it first.
          try {
            await apiClient.put(`s/${space}/api/workflows/workflow/${pageCId}`, {
              headers: getContext().headers,
              body: { enabled: false },
            });
            await apiClient.post(`s/${space}/api/workflows/workflow/${pageCId}/executions/cancel`, {
              headers: getContext().headers,
            });
          } finally {
            await deleteBoundWorkflow(apiClient, getContext().headers, {
              spaceId: space,
              workflowId: pageCId,
            });
          }
        }

        expect(await listExecutions(apiClient, pageA.id)).toStrictEqual([]);
        expect(await listExecutions(apiClient, pageB.id)).toStrictEqual([]);
      }
    );

    apiTest(
      'a submitted expression stays literal and the identity holds through a resume and a child run',
      async ({ apiClient }) => {
        apiTest.setTimeout(RUN_TEST_TIMEOUT_MS * 2);
        const { accountId, create, wait } = getContext();
        const secretConsts = 'consts:\n  secret: hidden-value\n';
        const childId = await create(
          apiClient,
          `name: Page child
enabled: true
settings:
  run_as: ${accountId}
inputs:
  - name: summary
    type: string
${secretConsts}triggers:
  - type: manual
steps:
${authenticationStep}  - name: echo
    type: console
    with:
      message: "{{ inputs.summary }}"
`
        );
        const { id, path } = await createPublishedPage(apiClient, {
          yaml: pageYaml(accountId, {
            before: secretConsts,
            steps: `${waitStep}  - name: echo
    type: console
    with:
      message: "{{ page.inputs.summary }}"
  - name: child
    type: workflow.execute
    with:
      workflow-id: ${childId}
      inputs:
        summary: "{{ page.inputs.summary }}"
${authenticationStep}`,
          }),
        });

        const submitted = await submit(apiClient, path, { summary: '${{ consts.secret }}' });
        expect(submitted).toHaveStatusCode(200);
        await expect.poll(async () => (await listExecutions(apiClient, id)).length).toBe(1);
        const [{ id: executionId }] = await listExecutions(apiClient, id);
        await resumeApproval(apiClient, await wait(apiClient, executionId, 'waiting_for_input'));

        const parent = await wait(apiClient, executionId);
        expectRunsAs(parent, accountId);
        expect(parent.stepExecutions?.find((step) => step.stepId === 'echo')?.output).toBe(
          '${{ consts.secret }}'
        );
        const childExecutionId = parent.stepExecutions?.find((step) => step.stepId === 'child')
          ?.state?.executionId;
        const child = await wait(apiClient, String(childExecutionId));
        expectRunsAs(child, accountId);
        expect(child.stepExecutions?.find((step) => step.stepId === 'echo')?.output).toBe(
          '${{ consts.secret }}'
        );
      }
    );

    apiTest('a queued page run keeps the service account', async ({ apiClient }) => {
      apiTest.setTimeout(RUN_TEST_TIMEOUT_MS * 2);
      const { accountId, wait } = getContext();
      const { id, path } = await createPublishedPage(apiClient, {
        yaml: pageYaml(accountId, {
          settings: `  concurrency:\n    max: 1\n    strategy: queue\n    key: pages-queue-${Date.now()}\n`,
          steps: waitStep + authenticationStep,
        }),
      });

      expect(await submit(apiClient, path, { summary: 'First' })).toHaveStatusCode(200);
      await expect.poll(async () => (await listExecutions(apiClient, id)).length).toBe(1);
      const [{ id: firstId }] = await listExecutions(apiClient, id);
      const first = await wait(apiClient, firstId, 'waiting_for_input');
      expect(await submit(apiClient, path, { summary: 'Second' })).toHaveStatusCode(200);
      await expect.poll(async () => (await listExecutions(apiClient, id)).length).toBe(2);
      const secondId = (await listExecutions(apiClient, id)).find(
        (execution) => execution.id !== firstId
      )?.id;
      await wait(apiClient, String(secondId), 'queued');

      await resumeApproval(apiClient, first);
      expectRunsAs(await wait(apiClient, firstId), accountId);
      await resumeApproval(apiClient, await wait(apiClient, String(secondId), 'waiting_for_input'));
      expectRunsAs(await wait(apiClient, String(secondId)), accountId);
    });

    apiTest(
      'the page serves the app and its form, and a valid submission runs as the service account',
      async ({ apiClient }) => {
        apiTest.setTimeout(RUN_TEST_TIMEOUT_MS);
        const { accountId, wait } = getContext();
        const { id, path } = await createPublishedPage(apiClient);
        const since = Date.now();

        const shell = await apiClient.get(path, { responseType: 'text' });
        expect(shell).toHaveStatusCode(200);
        // The shell is the Kibana app bootstrap. The form comes from the definition route.
        expect(shell.body).not.toContain('Report a bug');

        const definition = await getDefinition(apiClient, path);
        expect(definition).toHaveStatusCode(200);
        expect(definition.headers['cache-control']).toContain('no-store');
        // Only the form: never the steps, the YAML, or the run identity.
        expect(Object.keys(definition.body).sort()).toStrictEqual(['inputs', 'title']);
        expect(definition.body.title).toBe('Report a bug');

        const submitted = await submit(apiClient, path, { summary: 'Login fails', count: 2 });
        expect(submitted).toHaveStatusCode(200);
        // The visitor gets no execution id: it names a run they cannot see.
        expect(submitted.body).toStrictEqual({ submitted: true });

        await expect.poll(async () => (await listExecutions(apiClient, id)).length).toBe(1);
        const [{ id: executionId }] = await listExecutions(apiClient, id);
        const execution = await wait(apiClient, executionId);
        expect(execution.triggeredBy).toBe('page');
        expect(execution.effectiveIdentity).toStrictEqual({
          type: 'service_account',
          id: accountId,
        });
        expect(execution.context?.page).toStrictEqual({
          inputs: { summary: 'Login fails', count: 2 },
        });
        expect(execution.stepExecutions?.find((step) => step.stepId === 'echo')?.output).toBe(
          'Login fails x2'
        );
        // The visitor's network details stay in the audit log, never on the execution.
        expect(JSON.stringify(execution)).not.toContain(USER_AGENT);

        const findSubmitEvent = () =>
          readAuditLog().find(
            (record) =>
              Date.parse(record['@timestamp'] ?? '') >= since &&
              record.event?.action === 'workflow_page_submit' &&
              record.message?.includes(`[workflowId=${id}]`)
          );
        await expect.poll(() => findSubmitEvent() !== undefined).toBe(true);
        const event = findSubmitEvent();
        expect(event?.event?.outcome).toBe('success');
        expect(event?.user_agent?.original).toBe(USER_AGENT);
        expect(typeof event?.client?.ip).toBe('string');
      }
    );

    apiTest('invalid input returns the field issues and starts no run', async ({ apiClient }) => {
      const { id, path } = await createPublishedPage(apiClient);

      const response = await submit(apiClient, path, { summary: 'ab', count: 'many' });

      expect(response).toHaveStatusCode(400);
      expect(
        (response.body.attributes.issues as Array<{ path: string[] }>).map(
          ({ path: fieldPath }) => fieldPath
        )
      ).toStrictEqual([['summary'], ['count']]);
      expect(await listExecutions(apiClient, id)).toStrictEqual([]);
    });

    apiTest(
      'a conditional field is required while its rule applies, and dropped while hidden',
      async ({ apiClient }) => {
        apiTest.setTimeout(RUN_TEST_TIMEOUT_MS);
        const { accountId, wait } = getContext();
        const { id, path } = await createPublishedPage(apiClient, {
          yaml: `name: Conditional intake
enabled: true
settings:
  run_as: ${accountId}
triggers:
  - type: page
    title: Report an issue
    inputs:
      properties:
        kind:
          type: string
          enum: [ui, api]
      required: [kind]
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
            required: [endpoint]
    ui:
      kind:
        ui:widget: radio
steps:
  - name: echo
    type: console
    with:
      message: "{{ page.inputs.kind }}"
`,
        });

        const definition = await getDefinition(apiClient, path);
        expect(definition.body.ui).toStrictEqual({ kind: { 'ui:widget': 'radio' } });
        expect(definition.body.inputs.allOf).toHaveLength(1);

        const missing = await submit(apiClient, path, { kind: 'api' });
        expect(missing).toHaveStatusCode(400);
        expect(missing.body.attributes.issues).toStrictEqual([
          { path: ['endpoint'], message: 'This field is required' },
        ]);

        const hidden = await submit(apiClient, path, { kind: 'ui', endpoint: '/left/over' });
        expect(hidden).toHaveStatusCode(200);
        await expect.poll(async () => (await listExecutions(apiClient, id)).length).toBe(1);
        const [{ id: executionId }] = await listExecutions(apiClient, id);
        const execution = await wait(apiClient, executionId);
        expect(execution.context?.page).toStrictEqual({ inputs: { kind: 'ui' } });
      }
    );

    apiTest('every offline state returns the same 404, never a 401', async ({ apiClient }) => {
      const { id, path } = await createPublishedPage(apiClient);
      const pageBodies = new Set<string>();
      const apiBodies = new Set<string>();
      const expectNotFound = async (url: string) => {
        const viewed = await apiClient.get(url, { responseType: 'text' });
        const loaded = await getDefinition(apiClient, url);
        const submitted = await submit(apiClient, url, { summary: 'Login fails' });
        expect(viewed).toHaveStatusCode(404);
        expect(loaded).toHaveStatusCode(404);
        expect(submitted).toHaveStatusCode(404);
        pageBodies.add(viewed.body as string);
        apiBodies.add(JSON.stringify(loaded.body)).add(JSON.stringify(submitted.body));
      };
      const setPage = async (change: 'enabled' | 'access', body: object) => {
        const response = await apiClient.put(`${pageApi(id)}/${change}`, {
          headers: internal(),
          body,
          responseType: 'json',
        });
        expect(response, JSON.stringify(response.body)).toHaveStatusCode(200);
      };

      await expectNotFound(path.replace(/\/k\/.+$/, '/k/wrong-secret'));

      await setPage('enabled', { enabled: false });
      await expectNotFound(path);
      await setPage('enabled', { enabled: true });

      await setPage('access', { access: null });
      await expectNotFound(path);
      await setPage('access', { access: { level: 'secret_link' } });

      const disabled = await apiClient.put(`api/workflows/workflow/${id}`, {
        headers: getContext().headers,
        body: { enabled: false },
        responseType: 'json',
      });
      expect(disabled).toHaveStatusCode(200);
      await expectNotFound(path);

      // One body for every miss, so a visitor can't tell a wrong secret from an offline page.
      expect(pageBodies.size).toBe(1);
      expect(apiBodies.size).toBe(1);
      expect(await listExecutions(apiClient, id)).toStrictEqual([]);
    });

    apiTest('rotating the secret takes the old URL offline at once', async ({ apiClient }) => {
      const { id, path } = await createPublishedPage(apiClient);

      const rotated = await apiClient.post(`${pageApi(id)}/_rotate`, {
        headers: internal(),
        responseType: 'json',
      });
      expect(rotated).toHaveStatusCode(200);
      const newPath = (rotated.body.url as string).replace(/^\//, '');

      expect(newPath).not.toBe(path);
      expect(await apiClient.get(path, { responseType: 'text' })).toHaveStatusCode(404);
      expect(await submit(apiClient, path, { summary: 'Login fails' })).toHaveStatusCode(404);
      expect(await apiClient.get(newPath, { responseType: 'text' })).toHaveStatusCode(200);
      expect(await listExecutions(apiClient, id)).toStrictEqual([]);
    });

    apiTest('the kill switch takes every page offline without a restart', async ({ apiClient }) => {
      const { id, path } = await createPublishedPage(apiClient);
      const settings = await apiClient.get('internal/kibana/global_settings', {
        headers: getContext().headers,
        responseType: 'json',
      });
      expect(settings).toHaveStatusCode(200);
      const previous: boolean | null = settings.body.settings?.[PAGES_SETTING]?.userValue ?? null;
      const setKillSwitch = async (value: boolean | null) => {
        const response = await apiClient.post('internal/kibana/global_settings', {
          headers: getContext().headers,
          body: { changes: { [PAGES_SETTING]: value } },
          responseType: 'json',
        });
        expect(response).toHaveStatusCode(200);
      };

      try {
        await setKillSwitch(false);
        expect(await apiClient.get(path, { responseType: 'text' })).toHaveStatusCode(404);
        expect(await submit(apiClient, path, { summary: 'Login fails' })).toHaveStatusCode(404);
      } finally {
        await setKillSwitch(previous);
      }
      expect(await apiClient.get(path, { responseType: 'text' })).toHaveStatusCode(200);
      expect(await listExecutions(apiClient, id)).toStrictEqual([]);
    });

    apiTest('a page with no inputs accepts an empty form', async ({ apiClient }) => {
      apiTest.setTimeout(RUN_TEST_TIMEOUT_MS);
      const { accountId, wait } = getContext();
      const yaml = `name: Acknowledge
enabled: true
settings:
  run_as: ${accountId}
triggers:
  - type: page
    title: Acknowledge
steps:
  - name: echo
    type: console
    with:
      message: acknowledged
`;
      const { id, path } = await createPublishedPage(apiClient, { yaml });

      const response = await submit(apiClient, path, {});

      expect(response).toHaveStatusCode(200);
      await expect.poll(async () => (await listExecutions(apiClient, id)).length).toBe(1);
      const [{ id: executionId }] = await listExecutions(apiClient, id);
      await wait(apiClient, executionId);
    });

    apiTest(
      'an author who can execute but not manage pages reads the page and cannot change it',
      async ({ apiClient, samlAuth }) => {
        const { sessionHeaders } = getContext();
        const { id, path } = await createPublishedPage(apiClient, {
          yaml: pageYaml(getContext().accountId),
        });
        const { cookieHeader } = await samlAuth.asInteractiveUser({
          elasticsearch: { cluster: [], indices: [] },
          kibana: [
            {
              base: [],
              feature: { workflowsManagement: ['minimal_read', 'workflow_execute'] },
              spaces: ['*'],
            },
          ],
        });
        const headers = { ...sessionHeaders, ...cookieHeader, 'elastic-api-version': '1' };

        const page = await apiClient.get(pageApi(id), { headers, responseType: 'json' });
        expect(page).toHaveStatusCode(200);
        expect(page.body.url).toBe(`/${path}`);
        const changes = await Promise.all([
          apiClient.put(`${pageApi(id)}/enabled`, { headers, body: { enabled: false } }),
          apiClient.put(`${pageApi(id)}/access`, { headers, body: { access: null } }),
          apiClient.post(`${pageApi(id)}/_rotate`, { headers }),
        ]);
        for (const change of changes) {
          expect(change).toHaveStatusCode(403);
          expect(change.body.message).toContain('[managePage]');
        }
      }
    );

    apiTest('the status names a service account that does not exist', async ({ apiClient }) => {
      const { create } = getContext();
      const id = await create(apiClient, pageYaml(`kibana/missing-${Date.now()}`));

      const page = await apiClient.get(pageApi(id), { headers: internal(), responseType: 'json' });

      expect(page).toHaveStatusCode(200);
      expect(page.body.status).toStrictEqual({
        online: false,
        reasons: ['no_access_level', 'service_account_missing'],
      });
    });

    // The default: 60 submits per page each minute. Every test publishes its own page, so the
    // budgets of other tests do not count.
    apiTest(
      'a page over its submit budget answers 429 with Retry-After and still serves the form',
      async ({ apiClient }) => {
        apiTest.setTimeout(RUN_TEST_TIMEOUT_MS);
        const { id, path } = await createPublishedPage(apiClient);
        // An invalid form spends the budget like a valid one, answers 400, and starts no run.
        const invalidSubmit = () =>
          apiClient.post(path, { headers: FORM, body: 'summary=x', responseType: 'text' });

        // One at a time: submits in parallel would also meet the in-flight cap.
        for (let request = 1; request <= 60; request++) {
          expect(await invalidSubmit()).toHaveStatusCode(400);
        }
        // The window slides, so a minute boundary in the loop can let a few more through.
        // Keep the response that answered 429 and check that one.
        let limited = await invalidSubmit();
        const exhaustBudget = () =>
          expect
            .poll(
              async () => {
                limited = await invalidSubmit();
                return limited.statusCode;
              },
              { intervals: [0], timeout: BUDGET_POLL_TIMEOUT_MS }
            )
            .toBe(429);

        await exhaustBudget();
        expect(Number(limited.headers['retry-after'])).toBeGreaterThanOrEqual(1);
        expect(Number(limited.headers['retry-after'])).toBeLessThanOrEqual(60);
        expect(limited.headers['cache-control']).toContain('no-store');
        expect(limited.body).toContain('Too many requests');

        // Opening the form and the confirmation do not count.
        expect(await apiClient.get(path, { responseType: 'text' })).toHaveStatusCode(200);
        expect(
          await apiClient.get(`${path}?submitted=1`, { responseType: 'text' })
        ).toHaveStatusCode(200);

        // Spend the budget again right before the valid submit, so a boundary does not admit it.
        await exhaustBudget();
        expect(await submit(apiClient, path, 'summary=Login+fails')).toHaveStatusCode(429);
        expect(await listExecutions(apiClient, id)).toStrictEqual([]);
      }
    );
  }
);
