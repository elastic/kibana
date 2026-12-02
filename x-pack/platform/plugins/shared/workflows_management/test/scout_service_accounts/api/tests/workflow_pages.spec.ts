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
const FORM = { 'content-type': 'application/x-www-form-urlencoded' };
const USER_AGENT = `scout-workflow-pages-${Date.now()}`;
// Creating, running, and waiting for a service-account run takes longer than the default.
const RUN_TEST_TIMEOUT_MS = 120_000;
// How long to keep requesting a page until its request budget answers 429.
const BUDGET_POLL_TIMEOUT_MS = 30_000;
// How long to retry the wrong-secret sequence on fresh pages until no minute boundary interrupts it.
const LOCKOUT_POLL_TIMEOUT_MS = 60_000;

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

    const submit = (apiClient: ApiClientFixture, path: string, form: string) =>
      apiClient.post(path, { headers: { ...FORM, 'user-agent': USER_AGENT }, body: form });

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
          expect(await submit(apiClient, pageC.path, 'summary=Login+fails')).toHaveStatusCode(303);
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
            expect(await submit(apiClient, path, 'summary=Login+fails'), path).toHaveStatusCode(
              404
            );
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

        const submitted = await submit(
          apiClient,
          path,
          `summary=${encodeURIComponent('${{ consts.secret }}')}`
        );
        expect(submitted).toHaveStatusCode(303);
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

      expect(await submit(apiClient, path, 'summary=First')).toHaveStatusCode(303);
      await expect.poll(async () => (await listExecutions(apiClient, id)).length).toBe(1);
      const [{ id: firstId }] = await listExecutions(apiClient, id);
      const first = await wait(apiClient, firstId, 'waiting_for_input');
      expect(await submit(apiClient, path, 'summary=Second')).toHaveStatusCode(303);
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
      'a valid submission runs as the service account and redirects',
      async ({ apiClient }) => {
        apiTest.setTimeout(RUN_TEST_TIMEOUT_MS);
        const { accountId, wait } = getContext();
        const { id, path } = await createPublishedPage(apiClient);
        const since = Date.now();

        const form = await apiClient.get(path, { responseType: 'text' });
        expect(form).toHaveStatusCode(200);
        expect(form.body).toContain('Report a bug');
        expect(form.body).toContain('not Elastic');

        const submitted = await submit(apiClient, path, 'summary=Login+fails&count=2');
        expect(submitted).toHaveStatusCode(303);
        expect(submitted.headers.location).toBe('?submitted=1');

        const confirmation = await apiClient.get(`${path}?submitted=1`, { responseType: 'text' });
        expect(confirmation).toHaveStatusCode(200);
        expect(confirmation.body).toContain('submission was received');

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

    apiTest(
      'invalid input returns the form with the errors and starts no run',
      async ({ apiClient }) => {
        const { id, path } = await createPublishedPage(apiClient);

        const response = await apiClient.post(path, {
          headers: FORM,
          body: 'summary=ab',
          responseType: 'text',
        });

        expect(response).toHaveStatusCode(400);
        expect(response.body).toContain('role="alert"');
        expect(response.body).toContain('value="ab"');
        expect(await listExecutions(apiClient, id)).toStrictEqual([]);
      }
    );

    apiTest('every offline state returns the same 404, never a 401', async ({ apiClient }) => {
      const { id, path } = await createPublishedPage(apiClient);
      const bodies = new Set<string>();
      const expectNotFound = async (url: string) => {
        const viewed = await apiClient.get(url, { responseType: 'text' });
        const submitted = await apiClient.post(url, {
          headers: FORM,
          body: 'summary=Login+fails',
          responseType: 'text',
        });
        expect(viewed).toHaveStatusCode(404);
        expect(submitted).toHaveStatusCode(404);
        bodies.add(viewed.body as string).add(submitted.body as string);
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
      expect(bodies.size).toBe(1);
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
      expect(await submit(apiClient, path, 'summary=Login+fails')).toHaveStatusCode(404);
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
        expect(await submit(apiClient, path, 'summary=Login+fails')).toHaveStatusCode(404);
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

      const response = await submit(apiClient, path, '');

      expect(response).toHaveStatusCode(303);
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

    // The defaults: 10 wrong secrets per socket and page, and 60 verified requests per page, each
    // minute. Every test publishes its own page, so the budgets of other tests do not count.
    apiTest(
      'a socket over its wrong-secret budget gets the 404 for the real secret too',
      async ({ apiClient }) => {
        apiTest.setTimeout(RUN_TEST_TIMEOUT_MS);
        // A minute boundary inside the sequence lets the real secret through, because the window
        // slides. Each attempt runs the whole sequence on a fresh page, so the limit stays at 10.
        let id = '';
        let missBody = '';
        let locked = await apiClient.get('pages/none/default/k/none', { responseType: 'text' });
        let lockedSubmit = locked;
        await expect
          .poll(
            async () => {
              const page = await createPublishedPage(apiClient);
              id = page.id;
              const wrong = page.path.replace(/\/k\/.+$/, '/k/wrong-secret');
              const wrongStatuses: number[] = [];
              // The first miss is an ordinary 404: the budget is not spent yet.
              const firstMiss = await apiClient.get(wrong, { responseType: 'text' });
              wrongStatuses.push(firstMiss.statusCode);
              missBody = firstMiss.body as string;
              for (let attempt = 2; attempt <= 10; attempt++) {
                wrongStatuses.push(
                  (await apiClient.get(wrong, { responseType: 'text' })).statusCode
                );
              }
              locked = await apiClient.get(page.path, { responseType: 'text' });
              // An invalid form: an admitted submit answers 400 and starts no run, so a retried
              // attempt cannot leave a run behind.
              lockedSubmit = await submit(apiClient, page.path, 'summary=x');
              return [...new Set(wrongStatuses), locked.statusCode, lockedSubmit.statusCode];
            },
            { intervals: [0], timeout: LOCKOUT_POLL_TIMEOUT_MS }
          )
          .toStrictEqual([404, 404, 404]);

        // The same 404 as any miss: a 429 here would show that the page exists.
        expect(locked).toHaveStatusCode(404);
        expect(locked.body).toBe(missBody);
        expect(locked.headers['retry-after']).toBeUndefined();
        expect(lockedSubmit).toHaveStatusCode(404);
        expect(await listExecutions(apiClient, id)).toStrictEqual([]);
        // The audit logger writes the file asynchronously.
        await expect
          .poll(() =>
            readAuditLog().some(
              ({ message }) =>
                message?.includes(`[claimedWorkflowId=${id}] [claimedPageId=default]`) &&
                message.includes('[outcome=rate_limited] [reason=address_rate_limited]')
            )
          )
          .toBe(true);
      }
    );

    apiTest(
      'a page over its request budget answers 429 with Retry-After',
      async ({ apiClient }) => {
        const { id, path } = await createPublishedPage(apiClient);

        // One at a time: requests in parallel would also meet the in-flight cap.
        for (let request = 1; request <= 60; request++) {
          expect(await apiClient.get(path, { responseType: 'text' })).toHaveStatusCode(200);
        }
        // The window slides, so a minute boundary in the loop can let a few more through.
        // Keep the response that answered 429 and check that one.
        let limited = await apiClient.get(path, { responseType: 'text' });
        const exhaustBudget = () =>
          expect
            .poll(
              async () => {
                limited = await apiClient.get(path, { responseType: 'text' });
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
        // Spend the budget again right before the submit, so a boundary in between does not admit it.
        await exhaustBudget();
        expect(await submit(apiClient, path, 'summary=Login+fails')).toHaveStatusCode(429);
        expect(await listExecutions(apiClient, id)).toStrictEqual([]);
      }
    );
  }
);
