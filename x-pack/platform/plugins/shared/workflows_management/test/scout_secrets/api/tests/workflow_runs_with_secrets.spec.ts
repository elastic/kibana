/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { ApiServicesFixture, EsClient, KbnClient } from '@kbn/scout';
import { apiTest, getPlaywrightTagsFor } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { ExecutionStatus } from '@kbn/workflows';
import { WorkflowsApiService } from '../../../scout/common/apis/workflows';

const SECRETS_PATH = 'internal/workflows/secrets';
const HEADERS = {
  'kbn-xsrf': 'scout',
  'x-elastic-internal-origin': 'kibana',
  'elastic-api-version': '1',
};
const PUBLIC_API_HEADERS = { 'kbn-xsrf': 'scout', 'elastic-api-version': '2023-10-31' };
const DEFAULT_SPACE = 'default';
const RUN_TIMEOUT = 60_000;
// Unique to this run, so that finding one anywhere can only mean this run's secret leaked.
const RUN_ID = randomBytes(3).toString('hex');
const unique = (name: string) => `${name}_${RUN_ID}`;
const maskOf = (name: string) => `[secrets.${name}]`;

/** Every index a run writes to: its executions, steps and logs, and what Kibana records. */
const INDICES = ['.workflows-*', '.ds-.workflows-*', '.kibana*', '.ds-.kibana*'];
const PAGE_SIZE = 10_000;
const PIT_KEEP_ALIVE = '1m';

/** The value as it is, and in two encodings a service often sends back. */
const formsOf = (value: string) => [
  value,
  Buffer.from(value).toString('base64'),
  Buffer.from(value).toString('hex'),
];

/** The forms of the value that appear in the text, ignoring case. */
const leakedIn = (text: string, value: string) =>
  formsOf(value).filter((form) => text.toLowerCase().includes(form.toLowerCase()));

interface ReceivedRequest {
  readonly path: string;
  readonly authorization: string | undefined;
}

/** A service that answers each request with what it received, as a careless service would. */
const startEchoServer = async () => {
  const received: ReceivedRequest[] = [];
  const server: Server = createServer((request, response) => {
    const { authorization } = request.headers;
    received.push({ path: request.url ?? '', authorization });
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ path: request.url, authorization }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (address == null || typeof address === 'string') {
    throw new Error('The echo server did not bind a port');
  }
  return {
    url: `http://127.0.0.1:${address.port}`,
    /** The authorization headers of the requests to a path. */
    receivedAt: (path: string) =>
      received.filter((request) => request.path === path).map(({ authorization }) => authorization),
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      ),
  };
};

// A wait of 5 seconds or more ends the task, and a new task resumes the run after it.
const WAIT_THAT_RESUMES = `
  - name: pause
    type: wait
    with:
      duration: 6s`;

const workflowYaml = ({
  url,
  secretName,
  resumes = false,
}: {
  url: string;
  secretName: string;
  resumes?: boolean;
}) => `
name: Secrets ${unique('run')}
enabled: true
triggers:
  - type: manual
steps:${resumes ? WAIT_THAT_RESUMES : ''}
  - name: call
    type: http
    with:
      url: "${url}"
      method: GET
      headers:
        Authorization: "Bearer {{ secrets.${secretName} }}"
`;

const secretsOf = (kbnClient: KbnClient, spaceId: string) => {
  const path = `/s/${spaceId}/${SECRETS_PATH}`;
  return {
    create: (name: string, value: string) =>
      kbnClient.request({ method: 'POST', path, headers: HEADERS, body: { name, value } }),
    // A test may have deleted the secret already.
    remove: (name: string) =>
      kbnClient.request({
        method: 'DELETE',
        path: `${path}/${name}`,
        headers: HEADERS,
        ignoreErrors: [404],
      }),
  };
};

/** The text of every document in the indices a run writes to. */
const storedText = async (esClient: EsClient): Promise<string> => {
  // Step documents are written without a refresh.
  await esClient.indices.refresh({
    index: INDICES,
    expand_wildcards: 'all',
    ignore_unavailable: true,
    allow_no_indices: true,
  });
  // A search returns one page of documents: the pages are read from a point in time, so that
  // none is skipped while documents are written.
  const { id } = await esClient.openPointInTime({
    index: INDICES,
    keep_alive: PIT_KEEP_ALIVE,
    expand_wildcards: 'all',
    ignore_unavailable: true,
  });
  try {
    const pages: string[] = [];
    let readCount = 0;
    let storedCount: number | undefined;
    let searchAfter: estypes.SortResults | undefined;
    do {
      const { hits } = await esClient.search({
        pit: { id, keep_alive: PIT_KEEP_ALIVE },
        size: PAGE_SIZE,
        track_total_hits: true,
        sort: ['_shard_doc'],
        query: { match_all: {} },
        ...(searchAfter ? { search_after: searchAfter } : {}),
      });
      const { total } = hits;
      storedCount = typeof total === 'number' ? total : total?.value;
      readCount += hits.hits.length;
      pages.push(
        JSON.stringify(hits.hits.map(({ _index, _id, _source }) => [_index, _id, _source]))
      );
      searchAfter = hits.hits.length === PAGE_SIZE ? hits.hits.at(-1)?.sort : undefined;
    } while (searchAfter);
    // Reading only some of the documents would hide a leak.
    expect(storedCount, 'every stored document was read').toBe(readCount);
    return pages.join('\n');
  } finally {
    await esClient.closePointInTime({ id });
  }
};

const expectCompleted = (execution: { status: ExecutionStatus; error?: unknown }): void => {
  expect(execution.status, JSON.stringify(execution.error)).toBe(ExecutionStatus.COMPLETED);
};

const expectNothingLeakedInEs = async (
  esClient: EsClient,
  {
    executionIds,
    values,
  }: {
    executionIds: readonly string[];
    values: readonly string[];
  }
): Promise<string> => {
  const stored = await storedText(esClient);
  // The documents of the run were searched, not only the indices around them.
  executionIds.forEach((id) => expect(stored).toContain(id));
  expect(values.flatMap((value) => leakedIn(stored, value))).toStrictEqual([]);
  return stored;
};

apiTest.describe(
  'Workflow runs with secrets',
  {
    tag: [
      ...getPlaywrightTagsFor('stateful', 'classic', 'local'),
      ...getPlaywrightTagsFor('serverless', 'security_complete', 'local'),
    ],
  },
  () => {
    // The echo server listens on this machine. Kibana on Cloud cannot reach it.
    let echo: Awaited<ReturnType<typeof startEchoServer>>;
    const createdSecrets: Array<{ spaceId: string; name: string }> = [];
    const createdSpaces: string[] = [];
    const createdWorkflows: Array<{ spaceId: string; id: string }> = [];

    const createSpace = async (apiServices: ApiServicesFixture, name: string): Promise<string> => {
      const id = unique(name);
      createdSpaces.push(id);
      await apiServices.spaces.create({ id, name: id });
      return id;
    };

    const createSecret = async ({
      kbnClient,
      spaceId = DEFAULT_SPACE,
      name,
      value,
    }: {
      kbnClient: KbnClient;
      spaceId?: string;
      name: string;
      value: string;
    }) => {
      createdSecrets.push({ spaceId, name });
      await secretsOf(kbnClient, spaceId).create(name, value);
    };

    /** Runs a workflow that sends the secret to the echo server, and waits until the run ends. */
    const runWorkflow = async ({
      kbnClient,
      spaceId = DEFAULT_SPACE,
      label,
      secretName,
      resumes,
      beforeRun,
    }: {
      kbnClient: KbnClient;
      spaceId?: string;
      label: string;
      secretName: string;
      resumes?: boolean;
      beforeRun?: () => Promise<void>;
    }) => {
      const workflowsApi = new WorkflowsApiService(spaceId, kbnClient);
      const workflow = await workflowsApi.create(
        workflowYaml({ url: `${echo.url}/${label}`, secretName, resumes })
      );
      createdWorkflows.push({ spaceId, id: workflow.id });
      await beforeRun?.();
      const { workflowExecutionId } = await workflowsApi.run(workflow.id, {});
      const execution = await workflowsApi.waitForStatus({
        workflowExecutionId,
        status: [ExecutionStatus.COMPLETED, ExecutionStatus.FAILED],
        timeout: RUN_TIMEOUT,
        includeInput: true,
        includeOutput: true,
        until: ({ status, stepExecutions }) =>
          status === ExecutionStatus.FAILED ||
          (stepExecutions ?? []).some(({ stepId }) => stepId === 'call'),
      });
      const fetchLogs = async () =>
        (
          await kbnClient.request<{ logs?: Array<{ message?: string }> }>({
            method: 'GET',
            path: `/s/${spaceId}/api/workflows/executions/${workflowExecutionId}/logs`,
            headers: PUBLIC_API_HEADERS,
          })
        ).data;

      // Log indexing flushes independently of execution status; wait for the terminal log event
      // before opening the ES leak-check PIT (start failures emit no execution logs).
      let logs: { logs?: Array<{ message?: string }> } = {};
      if (execution.status === ExecutionStatus.COMPLETED) {
        await expect
          .poll(
            async () => {
              logs = await fetchLogs();
              return (logs.logs ?? []).some(
                ({ message }) => message === 'Workflow execution completed successfully'
              );
            },
            { timeout: RUN_TIMEOUT }
          )
          .toBe(true);
      } else {
        logs = await fetchLogs();
      }
      return { workflowExecutionId, execution, logs };
    };

    apiTest.beforeAll(async () => {
      echo = await startEchoServer();
    });

    apiTest.afterAll(async ({ kbnClient, apiServices }) => {
      await echo?.close();
      await Promise.allSettled(
        createdSecrets.map(({ spaceId, name }) => secretsOf(kbnClient, spaceId).remove(name))
      );
      // Only the workflows of this suite, with their executions: the default space holds other content.
      await Promise.allSettled(
        createdWorkflows.map(({ spaceId, id }) =>
          new WorkflowsApiService(spaceId, kbnClient).hardDelete(id)
        )
      );
      await Promise.allSettled(createdSpaces.map((id) => apiServices.spaces.delete(id)));
    });

    apiTest(
      'sends the value to the service, and stores and returns only its mask',
      async ({ kbnClient, esClient }) => {
        const name = unique('api_key');
        const value = unique('correct-horse-battery-staple');
        const mask = maskOf(name);
        await createSecret({ kbnClient, name, value });

        const { workflowExecutionId, execution, logs } = await runWorkflow({
          kbnClient,
          label: 'mask',
          secretName: name,
        });

        expectCompleted(execution);
        expect(echo.receivedAt('/mask')).toStrictEqual([`Bearer ${value}`]);
        // The service sent the value back: the run stored the mask in its place.
        const responses = JSON.stringify({ execution, logs });
        expect(leakedIn(responses, value)).toStrictEqual([]);
        expect(responses).toContain(`Bearer ${mask}`);
        const stored = await expectNothingLeakedInEs(esClient, {
          executionIds: [workflowExecutionId],
          values: [value],
        });
        expect(stored).toContain(mask);
      }
    );

    apiTest(
      'reads the secret of the space of the workflow, not of another space',
      async ({ kbnClient, apiServices, esClient }) => {
        const otherSpace = await createSpace(apiServices, 'other_space');
        const name = unique('shared_name');
        const defaultValue = unique('value-of-the-default-space');
        const otherValue = unique('value-of-the-other-space');
        await createSecret({ kbnClient, name, value: defaultValue });
        await createSecret({ kbnClient, spaceId: otherSpace, name, value: otherValue });

        const runs = await Promise.all([
          runWorkflow({ kbnClient, label: 'default', secretName: name }),
          runWorkflow({ kbnClient, spaceId: otherSpace, label: 'other', secretName: name }),
        ]);

        runs.forEach(({ execution }) => expectCompleted(execution));
        expect(echo.receivedAt('/default')).toStrictEqual([`Bearer ${defaultValue}`]);
        expect(echo.receivedAt('/other')).toStrictEqual([`Bearer ${otherValue}`]);
        await expectNothingLeakedInEs(esClient, {
          executionIds: runs.map(({ workflowExecutionId }) => workflowExecutionId),
          values: [defaultValue, otherValue],
        });
      }
    );

    apiTest(
      'reads the secret again, and keeps its mask, when the run resumes in another task',
      async ({ kbnClient, esClient }) => {
        const name = unique('resumed');
        const value = unique('value-read-after-a-wait');
        await createSecret({ kbnClient, name, value });

        const { workflowExecutionId, execution } = await runWorkflow({
          kbnClient,
          label: 'resumed',
          secretName: name,
          resumes: true,
        });

        expectCompleted(execution);
        expect(echo.receivedAt('/resumed')).toStrictEqual([`Bearer ${value}`]);
        const call = (execution.stepExecutions ?? []).find(({ stepId }) => stepId === 'call');
        expect(call).toBeDefined();
        expect(JSON.stringify(call?.input)).toContain(`Bearer ${maskOf(name)}`);
        expect(leakedIn(JSON.stringify(execution), value)).toStrictEqual([]);
        await expectNothingLeakedInEs(esClient, {
          executionIds: [workflowExecutionId],
          values: [value],
        });
      }
    );

    apiTest(
      'fails a run whose secret no longer exists before it sends anything',
      async ({ kbnClient, esClient }) => {
        const name = unique('deleted');
        const value = unique('a-value-that-is-deleted');
        await createSecret({ kbnClient, name, value });

        // Deleted after the workflow is saved, so the secret existed and only the run finds it missing.
        const { workflowExecutionId, execution } = await runWorkflow({
          kbnClient,
          label: 'deleted',
          secretName: name,
          beforeRun: async () => {
            await secretsOf(kbnClient, DEFAULT_SPACE).remove(name);
          },
        });

        expect(execution.status).toBe(ExecutionStatus.FAILED);
        expect(execution.error?.message).toContain(name);
        expect(echo.receivedAt('/deleted')).toStrictEqual([]);
        await expectNothingLeakedInEs(esClient, {
          executionIds: [workflowExecutionId],
          values: [value],
        });
      }
    );
  }
);
