/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import { SYSTEM_INDICES_SUPERUSER, SYSTEM_INDICES_SUPERUSER_PASSWORD } from '@kbn/es';
import type { ApiClientFixture, ScoutTestConfig } from '@kbn/scout';
import { apiTest, AUDIT_LOG_PATH } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { createEsClientForTesting } from '@kbn/test-es-server';
import type { WorkflowExecutionDto } from '@kbn/workflows';
import { waitForQuotaWindow } from '../../../scout/common/utils/wait_for_quota_window';
import { accountPath, deleteBoundWorkflow } from '../fixtures/bound_workflows';
import { cleanupEsServiceAccounts } from '../fixtures/cleanup_es_service_accounts';
import {
  authenticationStep,
  createServiceAccountSuite,
  waitStep,
} from '../fixtures/service_account_suite';

const FORMS_SETTING = 'workflows:forms:enabled';
// The form app posts JSON to the internal form API, like any Kibana app.
const FORM_API_HEADERS = {
  'content-type': 'application/json',
  'kbn-xsrf': 'scout',
  'x-elastic-internal-origin': 'kibana',
};
const USER_AGENT = `scout-workflow-forms-${Date.now()}`;
// Creating, running, and waiting for a service-account run takes longer than the default.
const RUN_TEST_TIMEOUT_MS = 120_000;
// How long to keep submitting to a form until its submit budget answers 429.
const BUDGET_POLL_TIMEOUT_MS = 30_000;
// Parallel loads of one form: more than its in-flight cap of 10, fewer than the process cap of 50.
const IN_FLIGHT_BURST = 30;
// Core accepts a credential up to 10s newer than a binding, for clock skew. One second of margin.
const BINDING_CLOCK_SKEW_TOLERANCE_MS = 11_000;

const DEFAULT_FORM_STEPS = `${authenticationStep}  - name: echo
    type: console
    with:
      message: "{{ form.inputs.summary }} x{{ form.inputs.count }}"
`;

const formYaml = (
  accountId: string,
  {
    steps = DEFAULT_FORM_STEPS,
    settings = '',
    before = '',
  }: { steps?: string; settings?: string; before?: string } = {}
) => `name: Bug intake
enabled: true
settings:
  run_as: ${accountId}
${settings}${before}triggers:
  - type: form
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

/**
 * Removes the workload bindings of an account, as the stale binding cleanup does. The binding type
 * is hidden and has no deletion route, so this uses Scout's system-index account.
 */
const deleteBindingsOf = async (config: ScoutTestConfig, serviceAccountId: string) => {
  const systemClient = createEsClientForTesting({
    esUrl: config.hosts.elasticsearch,
    authOverride: {
      username: SYSTEM_INDICES_SUPERUSER,
      password: SYSTEM_INDICES_SUPERUSER_PASSWORD,
    },
    isCloud: config.isCloud,
  });
  try {
    const result = await systemClient.deleteByQuery(
      {
        index: '.kibana',
        refresh: true,
        query: {
          bool: {
            filter: [
              { term: { type: 'service-account-workload-binding' } },
              { term: { 'service-account-workload-binding.serviceAccountId': serviceAccountId } },
            ],
          },
        },
      },
      { headers: { 'x-elastic-product-origin': 'kibana' } }
    );
    expect(result.deleted).toBe(1);
  } finally {
    await systemClient.close();
  }
};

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
  '[NON-MKI] Workflow forms: public routes',
  { tag: ['@local-stateful-classic'] },
  () => {
    const { getContext, setup, teardown, cleanupWorkflows } = createServiceAccountSuite();

    apiTest.beforeAll(setup);

    apiTest.afterEach(async ({ apiClient }) => cleanupWorkflows(apiClient));

    apiTest.afterAll(teardown);

    const internal = () => ({ ...getContext().headers, 'elastic-api-version': '1' });
    const formApi = (id: string, spacePrefix = '') =>
      `${spacePrefix}internal/workflows/workflow/${id}/forms/default`;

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

    /** Creates a bound workflow with a form, publishes the form, and returns its public path. */
    const createPublishedForm = async (
      apiClient: ApiClientFixture,
      { yaml, space }: { yaml?: string; space?: { space: string; id: string } } = {}
    ) => {
      const { accountId, create } = getContext();
      const spacePrefix = space ? `s/${space.space}/` : '';
      const id = space
        ? await createInSpace(apiClient, space, yaml ?? formYaml(accountId))
        : await create(apiClient, yaml ?? formYaml(accountId));
      const published = await apiClient.put(`${formApi(id, spacePrefix)}/access`, {
        headers: internal(),
        body: { access: { level: 'secret_link' } },
        responseType: 'json',
      });
      expect(published, JSON.stringify(published.body)).toHaveStatusCode(200);
      const form = await apiClient.get(formApi(id, spacePrefix), {
        headers: internal(),
        responseType: 'json',
      });
      expect(form).toHaveStatusCode(200);
      expect(form.body.status).toStrictEqual({ online: true, reasons: [] });
      return { id, path: (form.body.url as string).replace(/^\//, '') };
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

    // A form link id is the 16-byte form saved object id and the 32-byte secret, as base64url.
    const FORM_OBJECT_ID_BYTES = 16;
    // A default-space path starts with `forms/`, a space path with `s/{space}/forms/`.
    const linkIdOf = (path: string) => path.split('forms/')[1];
    const linkIdBytes = (path: string) => Buffer.from(linkIdOf(path), 'base64url');
    /** A link id with the form of one URL and the secret of another. */
    const mixLinkIds = (formPath: string, secretPath: string) =>
      Buffer.concat([
        linkIdBytes(formPath).subarray(0, FORM_OBJECT_ID_BYTES),
        linkIdBytes(secretPath).subarray(FORM_OBJECT_ID_BYTES),
      ]).toString('base64url');
    /** The link id of a form URL with one secret byte changed. */
    const withWrongSecret = (path: string) => {
      const bytes = linkIdBytes(path);
      bytes[bytes.length - 1] = (bytes[bytes.length - 1] + 1) % 256;
      return bytes.toString('base64url');
    };

    /** The JSON API of a form URL: the same space and link id. */
    const toApiPath = (path: string) =>
      path.replace(/(^|\/)forms\//, '$1internal/workflows/forms/');

    const submit = (apiClient: ApiClientFixture, path: string, values: object) =>
      apiClient.post(toApiPath(path), {
        headers: { ...FORM_API_HEADERS, 'user-agent': USER_AGENT },
        body: values,
        responseType: 'json',
      });

    const getDefinition = (apiClient: ApiClientFixture, path: string) =>
      apiClient.get(toApiPath(path), { headers: FORM_API_HEADERS, responseType: 'json' });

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
      'a valid secret does not open another workflow, form, or space',
      async ({ apiClient, kbnClient }) => {
        apiTest.setTimeout(RUN_TEST_TIMEOUT_MS);
        const formA = await createPublishedForm(apiClient);
        const formB = await createPublishedForm(apiClient);
        const space = `forms-isolation-${Date.now()}`;
        await kbnClient.spaces.create({ id: space, name: space });
        // Known before the create, so the cleanup deletes it even when publishing fails.
        const formCId = `forms-space-${Date.now()}`;

        try {
          // The link of a form in a named space carries the space, and opens there.
          const formC = await createPublishedForm(apiClient, { space: { space, id: formCId } });
          expect(formC.path.startsWith(`s/${space}/forms/`)).toBe(true);
          expect(await apiClient.get(formC.path, { responseType: 'text' })).toHaveStatusCode(200);
          expect(await getDefinition(apiClient, formC.path)).toHaveStatusCode(200);
          expect(await submit(apiClient, formC.path, { summary: 'Login fails' })).toHaveStatusCode(
            200
          );
          // The run starts and completes in the form's space, not the default one.
          await expect
            .poll(
              async () =>
                (await listExecutions(apiClient, formC.id, `s/${space}/`)).map(
                  ({ status }) => status
                ),
              { timeout: RUN_TEST_TIMEOUT_MS / 2 }
            )
            .toStrictEqual(['completed']);

          for (const path of [
            // The secret of form A against form B.
            `forms/${mixLinkIds(formB.path, formA.path)}`,
            // Form A in another space, and form C outside its space.
            `s/${space}/forms/${linkIdOf(formA.path)}`,
            `forms/${linkIdOf(formC.path)}`,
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
            await apiClient.put(`s/${space}/api/workflows/workflow/${formCId}`, {
              headers: getContext().headers,
              body: { enabled: false },
            });
            await apiClient.post(`s/${space}/api/workflows/workflow/${formCId}/executions/cancel`, {
              headers: getContext().headers,
            });
          } finally {
            await deleteBoundWorkflow(apiClient, getContext().headers, {
              spaceId: space,
              workflowId: formCId,
            });
          }
        }

        expect(await listExecutions(apiClient, formA.id)).toStrictEqual([]);
        expect(await listExecutions(apiClient, formB.id)).toStrictEqual([]);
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
          `name: Form child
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
        const { id, path } = await createPublishedForm(apiClient, {
          yaml: formYaml(accountId, {
            before: secretConsts,
            steps: `${waitStep}  - name: echo
    type: console
    with:
      message: "{{ form.inputs.summary }}"
  - name: child
    type: workflow.execute
    with:
      workflow-id: ${childId}
      inputs:
        summary: "{{ form.inputs.summary }}"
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

    apiTest(
      'a form quota skips excess runs without changing the public response',
      async ({ apiClient }) => {
        apiTest.setTimeout(RUN_TEST_TIMEOUT_MS);
        await waitForQuotaWindow();
        const { accountId } = getContext();
        const { id, path } = await createPublishedForm(apiClient, {
          yaml: formYaml(accountId).replace(
            'type: form',
            'type: form\n    quota: { max: 1, window: 1d }'
          ),
        });
        for (const summary of ['First', 'Second']) {
          const response = await submit(apiClient, path, { summary });
          expect(response).toHaveStatusCode(200);
          expect(response.body).toStrictEqual({ submitted: true });
        }
        await expect
          .poll(
            async () => {
              const runs = await listExecutions(apiClient, id);
              return runs
                .filter((run) => run.triggeredBy === 'form')
                .map((run) => run.status)
                .sort();
            },
            { timeout: RUN_TEST_TIMEOUT_MS / 2 }
          )
          .toStrictEqual(['completed', 'skipped']);
        const usage = await apiClient.post('internal/workflows/quotas', {
          headers: internal(),
          body: { ids: [id] },
          responseType: 'json',
        });
        expect(usage).toHaveStatusCode(200);
        expect(usage.body[id]).toMatchObject([{ key: 'form', used: 1 }]);
      }
    );

    apiTest('a queued form run keeps the service account', async ({ apiClient }) => {
      apiTest.setTimeout(RUN_TEST_TIMEOUT_MS * 2);
      const { accountId, wait } = getContext();
      const { id, path } = await createPublishedForm(apiClient, {
        yaml: formYaml(accountId, {
          settings: `  concurrency:\n    max: 1\n    strategy: queue\n    key: forms-queue-${Date.now()}\n`,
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
      'the form serves the app and its form, and a valid submission runs as the service account',
      async ({ apiClient }) => {
        apiTest.setTimeout(RUN_TEST_TIMEOUT_MS);
        const { accountId, wait } = getContext();
        const { id, path } = await createPublishedForm(apiClient);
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
        expect(execution.triggeredBy).toBe('form');
        expect(execution.effectiveIdentity).toStrictEqual({
          type: 'service_account',
          id: accountId,
        });
        expect(execution.context?.form).toStrictEqual({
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
              record.event?.action === 'workflow_form_submit' &&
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
      const { id, path } = await createPublishedForm(apiClient);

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
      'every form response has no-store, and every form page keeps its URL out of the referrer',
      async ({ apiClient }) => {
        const { path } = await createPublishedForm(apiClient);
        const wrongPath = `forms/${withWrongSecret(path)}`;
        const responses = {
          shell: await apiClient.get(path, { responseType: 'text' }),
          definition: await getDefinition(apiClient, path),
          invalid: await submit(apiClient, path, { summary: 'x' }),
          submitted: await submit(apiClient, path, { summary: 'Login fails' }),
          notFoundPage: await apiClient.get(wrongPath, { responseType: 'text' }),
          notFoundDefinition: await getDefinition(apiClient, wrongPath),
          notFoundSubmit: await submit(apiClient, wrongPath, { summary: 'Login fails' }),
          malformedLink: await apiClient.get('forms/not-a-link', { responseType: 'text' }),
        };

        for (const [name, response] of Object.entries(responses)) {
          expect(response.headers['cache-control'], name).toBe('no-store');
        }
        // Core replaces the route's Referrer-Policy header, so the 404 page sets the policy in a
        // meta tag. The app shell sets it from the form app: the UI test checks that one.
        for (const page of [responses.notFoundPage, responses.malformedLink]) {
          expect(page).toHaveStatusCode(404);
          expect(page.body).toContain('<meta name="referrer" content="no-referrer" />');
        }
      }
    );

    apiTest(
      'loads of one form over its in-flight cap answer 429 with Retry-After',
      async ({ apiClient }) => {
        const { path } = await createPublishedForm(apiClient);
        let limited: Awaited<ReturnType<typeof getDefinition>> | undefined;

        // Each burst is over the cap of the form, but its requests can finish before the last
        // arrives. Keep sending bursts until one meets the cap.
        await expect
          .poll(
            async () => {
              const burst = await Promise.all(
                Array.from({ length: IN_FLIGHT_BURST }, () => getDefinition(apiClient, path))
              );
              expect(burst.every(({ statusCode }) => [200, 429].includes(statusCode))).toBe(true);
              limited = burst.find(({ statusCode }) => statusCode === 429);
              return limited !== undefined;
            },
            { intervals: [0], timeout: BUDGET_POLL_TIMEOUT_MS }
          )
          .toBe(true);

        expect(limited?.headers['retry-after']).toBe('1');
        expect(limited?.headers['cache-control']).toBe('no-store');
        expect(limited?.body.message).toContain('too many requests');
        // The slots free up as the requests finish.
        expect(await getDefinition(apiClient, path)).toHaveStatusCode(200);
      }
    );

    apiTest(
      'a replaced service account takes the form offline, and then reads as not bound',
      async ({ apiClient, config, esClient }) => {
        const { sessionHeaders } = getContext();
        const name = `forms-replaced-${Date.now()}`;
        const createAccount = async () => {
          const response = await apiClient.post('internal/security/service_account', {
            headers: sessionHeaders,
            body: { name, roles: ['superuser'] },
            responseType: 'json',
          });
          expect(response, JSON.stringify(response.body)).toHaveStatusCode(200);
          return response.body.id as string;
        };
        const accountId = await createAccount();
        const readStatus = async (workflowId: string) => {
          const form = await apiClient.get(formApi(workflowId), {
            headers: internal(),
            responseType: 'json',
          });
          expect(form).toHaveStatusCode(200);
          return form.body.status;
        };

        try {
          const { id, path } = await createPublishedForm(apiClient, {
            yaml: formYaml(accountId),
          });
          // An account created again within this time of the bind inherits the binding.
          await new Promise((resolve) => setTimeout(resolve, BINDING_CLOCK_SKEW_TOLERANCE_MS));

          // Force delete keeps the binding. The new account has the same ID, but the binding
          // predates its credential, so Kibana can't run as it.
          const deleted = await apiClient.delete(`${accountPath(accountId)}?force=true`, {
            headers: sessionHeaders,
            responseType: 'json',
          });
          expect(deleted, JSON.stringify(deleted.body)).toHaveStatusCode(200);
          expect(await createAccount()).toBe(accountId);

          expect(await readStatus(id)).toStrictEqual({
            online: false,
            reasons: ['service_account_not_assumable'],
          });
          expect(await apiClient.get(path, { responseType: 'text' })).toHaveStatusCode(404);
          expect(await submit(apiClient, path, { summary: 'Login fails' })).toHaveStatusCode(404);

          // The stale binding cleanup removes a binding that predates the account's credential.
          await deleteBindingsOf(config, accountId);
          expect(await readStatus(id)).toStrictEqual({ online: false, reasons: ['not_bound'] });
          expect(await submit(apiClient, path, { summary: 'Login fails' })).toHaveStatusCode(404);
          expect(await listExecutions(apiClient, id)).toStrictEqual([]);
        } finally {
          await cleanupEsServiceAccounts(esClient, config, [accountId]);
        }
      }
    );

    apiTest('every offline state returns the same 404, never a 401', async ({ apiClient }) => {
      const { id, path } = await createPublishedForm(apiClient);
      const formBodies = new Set<string>();
      const apiBodies = new Set<string>();
      const expectNotFound = async (url: string) => {
        const viewed = await apiClient.get(url, { responseType: 'text' });
        const loaded = await getDefinition(apiClient, url);
        const submitted = await submit(apiClient, url, { summary: 'Login fails' });
        expect(viewed).toHaveStatusCode(404);
        expect(loaded).toHaveStatusCode(404);
        expect(submitted).toHaveStatusCode(404);
        formBodies.add(viewed.body as string);
        apiBodies.add(JSON.stringify(loaded.body)).add(JSON.stringify(submitted.body));
      };
      const setForm = async (change: 'enabled' | 'access', body: object) => {
        const response = await apiClient.put(`${formApi(id)}/${change}`, {
          headers: internal(),
          body,
          responseType: 'json',
        });
        expect(response, JSON.stringify(response.body)).toHaveStatusCode(200);
      };

      await expectNotFound(`forms/${withWrongSecret(path)}`);

      await setForm('enabled', { enabled: false });
      await expectNotFound(path);
      await setForm('enabled', { enabled: true });

      await setForm('access', { access: null });
      await expectNotFound(path);
      await setForm('access', { access: { level: 'secret_link' } });

      const disabled = await apiClient.put(`api/workflows/workflow/${id}`, {
        headers: getContext().headers,
        body: { enabled: false },
        responseType: 'json',
      });
      expect(disabled).toHaveStatusCode(200);
      await expectNotFound(path);

      // One body for every miss, so a visitor can't tell a wrong secret from an offline form.
      expect(formBodies.size).toBe(1);
      expect(apiBodies.size).toBe(1);
      expect(await listExecutions(apiClient, id)).toStrictEqual([]);
    });

    apiTest('rotating the secret takes the old URL offline at once', async ({ apiClient }) => {
      const { id, path } = await createPublishedForm(apiClient);

      const rotated = await apiClient.post(`${formApi(id)}/_rotate`, {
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

    apiTest('the kill switch takes every form offline without a restart', async ({ apiClient }) => {
      const { id, path } = await createPublishedForm(apiClient);
      const settings = await apiClient.get('internal/kibana/global_settings', {
        headers: getContext().headers,
        responseType: 'json',
      });
      expect(settings).toHaveStatusCode(200);
      const previous: boolean | null = settings.body.settings?.[FORMS_SETTING]?.userValue ?? null;
      const setKillSwitch = async (value: boolean | null) => {
        const response = await apiClient.post('internal/kibana/global_settings', {
          headers: getContext().headers,
          body: { changes: { [FORMS_SETTING]: value } },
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

    apiTest('a form with no inputs accepts an empty form', async ({ apiClient }) => {
      apiTest.setTimeout(RUN_TEST_TIMEOUT_MS);
      const { accountId, wait } = getContext();
      const yaml = `name: Acknowledge
enabled: true
settings:
  run_as: ${accountId}
triggers:
  - type: form
    title: Acknowledge
steps:
  - name: echo
    type: console
    with:
      message: acknowledged
`;
      const { id, path } = await createPublishedForm(apiClient, { yaml });

      const response = await submit(apiClient, path, {});

      expect(response).toHaveStatusCode(200);
      await expect.poll(async () => (await listExecutions(apiClient, id)).length).toBe(1);
      const [{ id: executionId }] = await listExecutions(apiClient, id);
      await wait(apiClient, executionId);
    });

    apiTest(
      'an author who can execute but not manage forms reads the form and cannot change it',
      async ({ apiClient, samlAuth }) => {
        const { sessionHeaders } = getContext();
        const { id, path } = await createPublishedForm(apiClient, {
          yaml: formYaml(getContext().accountId),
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

        const form = await apiClient.get(formApi(id), { headers, responseType: 'json' });
        expect(form).toHaveStatusCode(200);
        expect(form.body.url).toBe(`/${path}`);
        const changes = await Promise.all([
          apiClient.put(`${formApi(id)}/enabled`, { headers, body: { enabled: false } }),
          apiClient.put(`${formApi(id)}/access`, { headers, body: { access: null } }),
          apiClient.post(`${formApi(id)}/_rotate`, { headers }),
        ]);
        for (const change of changes) {
          expect(change).toHaveStatusCode(403);
          expect(change.body.message).toContain('[manageForm]');
        }
      }
    );

    apiTest('the status names a service account that does not exist', async ({ apiClient }) => {
      const { create } = getContext();
      const id = await create(apiClient, formYaml(`kibana/missing-${Date.now()}`));

      const form = await apiClient.get(formApi(id), { headers: internal(), responseType: 'json' });

      expect(form).toHaveStatusCode(200);
      expect(form.body.status).toStrictEqual({
        online: false,
        reasons: ['no_access_level', 'service_account_missing'],
      });
    });

    // The default: 60 submits per form each minute. Every test publishes its own form, so the
    // budgets of other tests do not count.
    apiTest(
      'a form over its submit budget answers 429 with Retry-After and still serves the form',
      async ({ apiClient }) => {
        apiTest.setTimeout(RUN_TEST_TIMEOUT_MS);
        const { id, path } = await createPublishedForm(apiClient);
        // An invalid form spends the budget like a valid one, answers 400, and starts no run.
        const invalidSubmit = () => submit(apiClient, path, { summary: 'x' });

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
        expect(limited.body.message).toContain('too many requests');

        // Opening the form and loading the form do not count.
        expect(await apiClient.get(path, { responseType: 'text' })).toHaveStatusCode(200);
        expect(await getDefinition(apiClient, path)).toHaveStatusCode(200);

        // Spend the budget again right before the valid submit, so a boundary does not admit it.
        await exhaustBudget();
        expect(await submit(apiClient, path, { summary: 'Login fails' })).toHaveStatusCode(429);
        expect(await listExecutions(apiClient, id)).toStrictEqual([]);
      }
    );
  }
);
