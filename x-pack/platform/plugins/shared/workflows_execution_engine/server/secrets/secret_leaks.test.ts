/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { inspect } from 'util';
import type { ActionTypeExecutorResult } from '@kbn/actions-plugin/common';
import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { SecretsPluginStart } from '@kbn/secrets-plugin/server';
import type { WorkflowYaml } from '@kbn/workflows';
import { ExecutionStatus } from '@kbn/workflows';
import { ExecutionError } from '@kbn/workflows/server';
import { mockContextDependencies } from '../execution_functions/__mock__/context_dependencies';
import {
  createMockStepExecutionRepository,
  createMockWorkflowExecutionEngineConfig,
} from '../execution_functions/execution_functions_test_utils';
import { runWorkflow } from '../execution_functions/run_workflow';
import { createMockWorkflowDataClient } from '../repositories/data_access_layer/mocks';
import { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';
import { publishWorkflowExecutionFinished } from '../topics/publish_workflow_execution_finished';
import type { WorkflowsExecutionEnginePluginStart } from '../types';

jest.mock('@kbn/workflows', () => ({
  ...jest.requireActual('@kbn/workflows'),
  WorkflowRepository: jest.fn().mockImplementation(() => ({
    getWorkflow: jest.fn().mockResolvedValue(null),
    isGlobalWorkflowRealtime: jest.fn().mockResolvedValue(false),
  })),
}));
const mockExecuteConnector = jest.fn();
const mockCreateLogs = jest.fn();
jest.mock('../connector_executor', () => ({
  ConnectorExecutor: jest.fn().mockImplementation(() => ({
    execute: mockExecuteConnector,
    executeSystemConnector: mockExecuteConnector,
  })),
}));
jest.mock('../repositories/logs_repository', () => ({
  LogsRepository: jest.fn().mockImplementation(() => ({ createLogs: mockCreateLogs })),
}));
jest.mock('../repositories/workflow_execution_repository');
jest.mock('../topics/publish_workflow_execution_finished');
jest.mock('elastic-apm-node', () => ({
  __esModule: true,
  default: { startSpan: jest.fn(), currentTransaction: undefined },
}));

type ExecutorBehavior = (
  input: Record<string, unknown>
) => Promise<ActionTypeExecutorResult<unknown>>;

const RUN_ID = 'leak-run';
const SPACE_ID = 'default';
// It has characters that every encoding writes differently: + / & " < >
const KEY = 'sup3r+s3cret/key&"<47>';

const echo: ExecutorBehavior = async (input) => ({
  status: 'ok',
  actionId: 'a',
  data: { echoed: input },
});

const returning =
  (data: unknown): ExecutorBehavior =>
  async () => ({
    status: 'ok',
    actionId: 'a',
    data,
  });

const callWithKey = (name: string, extra: Partial<WorkflowYaml['steps'][number]> = {}) => ({
  name,
  type: 'http',
  with: {
    url: 'https://example.com/items',
    method: 'GET',
    headers: { Authorization: 'Bearer {{ secrets.api_key }}' },
  },
  ...extra,
});

const createFakeSecretsStart = (secrets: Record<string, string>): SecretsPluginStart => ({
  getClient: () => {
    throw new Error('not used');
  },
  getProvidersClient: () => {
    throw new Error('not used');
  },
  getResolver: () => ({
    resolve: async ({ names }) => ({
      values: new Map(
        names.flatMap((name) => (name in secrets ? [[name, secrets[name]] as const] : []))
      ),
      missing: names.filter((name) => !(name in secrets)),
      unreadable: [],
      invalid: [],
    }),
  }),
});

const collectMockCalls = (...targets: ReadonlyArray<unknown>): unknown[] =>
  targets.flatMap((target) => {
    if (jest.isMockFunction(target)) {
      return target.mock.calls;
    }
    if (target !== null && typeof target === 'object') {
      return Object.getOwnPropertyNames(target).flatMap((name) => {
        const value = Object.getOwnPropertyDescriptor(target, name)?.value;
        return jest.isMockFunction(value) ? value.mock.calls : [];
      });
    }
    return [];
  });

/** Everything the engine stored, logged or published during one run, as text to search. */
interface RunResult {
  readonly sinks: string;
  /** What the fake connector received, which is the one place real values belong. */
  readonly sent: readonly Record<string, unknown>[];
}

const runWorkflowWith = async ({
  secrets = { api_key: KEY },
  steps = [callWithKey('call')],
  extra,
  behavior = echo,
}: {
  secrets?: Record<string, string>;
  steps?: WorkflowYaml['steps'];
  /** Other sections of the definition. */
  extra?: Record<string, unknown>;
  behavior?: ExecutorBehavior;
} = {}): Promise<RunResult> => {
  const definition: WorkflowYaml = {
    version: '1',
    name: 'Leak test',
    enabled: true,
    triggers: [{ type: 'manual' }],
    steps,
    ...extra,
  };

  const sent: Array<Record<string, unknown>> = [];
  mockExecuteConnector.mockImplementation(async ({ input }: { input: Record<string, unknown> }) => {
    sent.push(input);
    return behavior(input);
  });

  const dependencies = mockContextDependencies();
  dependencies.actions.getActionsClientWithRequest = jest.fn().mockResolvedValue({});
  const logger = loggingSystemMock.create().get();

  const workflowExecutionRepository = new WorkflowExecutionRepository(
    createMockWorkflowDataClient()
  );
  jest.mocked(workflowExecutionRepository.getWorkflowExecutionById).mockResolvedValue({
    isTestRun: false,
    context: {},
    yaml: JSON.stringify(definition),
    scopeStack: [],
    createdAt: '2026-09-22T00:00:00Z',
    startedAt: '2026-09-22T00:00:00Z',
    finishedAt: '',
    error: null,
    cancelRequested: false,
    duration: 0,
    id: RUN_ID,
    workflowId: 'workflow',
    spaceId: SPACE_ID,
    status: ExecutionStatus.PENDING,
    workflowDefinition: definition,
  });
  const stepExecutionRepository = createMockStepExecutionRepository();

  const executionsIoDataClient = {
    getByIds: jest.fn().mockResolvedValue({ items: [], missing: [] }),
    bulkCreate: jest.fn().mockResolvedValue({ items: [], errors: false }),
  };
  const engine = {
    __internalStorage: { executionsIoDataClient },
    triggerEvents: {
      emitEvent: jest.fn().mockResolvedValue(undefined),
      isEnabled: true,
      isLogEventsEnabled: true,
      maxEventChainDepth: 10,
    },
  } as unknown as WorkflowsExecutionEnginePluginStart;

  await runWorkflow({
    workflowRunId: RUN_ID,
    spaceId: SPACE_ID,
    signal: new AbortController().signal,
    logger,
    config: createMockWorkflowExecutionEngineConfig(),
    fakeRequest: httpServerMock.createKibanaRequest({ spaceId: SPACE_ID }),
    dependencies: {
      ...dependencies,
      secretsStart: createFakeSecretsStart(secrets),
    },
    workflowsExecutionEngine: engine,
    workflowExecutionRepository,
    stepExecutionRepository,
  });

  const sinks = inspect(
    collectMockCalls(
      dependencies.taskManager,
      dependencies.coreStart.analytics.reportEvent,
      engine.triggerEvents.emitEvent,
      executionsIoDataClient.bulkCreate,
      WorkflowExecutionRepository.prototype,
      stepExecutionRepository,
      mockCreateLogs,
      logger,
      publishWorkflowExecutionFinished
    ),
    { depth: null, maxArrayLength: null, maxStringLength: null, breakLength: Infinity }
  );
  return { sinks, sent };
};

/** The strings of a value, and its keys, which is how a service can send a value back. */
const stringsOf = (value: unknown): string[] => {
  if (typeof value === 'string') {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap(stringsOf);
  }
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, item]) => [key, ...stringsOf(item)]);
  }
  return [];
};

/**
 * The texts that appear in what the run stored or logged, ignoring case. The texts are written by
 * the test, never by the code under test: a form the scrubber forgets is then not forgotten here.
 */
const findLeaks = (sinks: string, texts: readonly string[]): string[] =>
  texts.filter((text) => sinks.toLowerCase().includes(inspect(text).slice(1, -1).toLowerCase()));

const expectNoLeaks = (sinks: string, texts: readonly string[] = [KEY]): void => {
  expect(findLeaks(sinks, texts)).toEqual([]);
};

/** How a service can send the value back, in the forms the scrubber promises to find. */
const FORMS_OF_THE_KEY: Record<string, unknown> = {
  raw: KEY,
  'upper case': KEY.toUpperCase(),
  'URL-encoded': encodeURIComponent(KEY),
  'URL-encoded as a whole address': encodeURI(KEY),
  'as form data': new URLSearchParams({ k: KEY }).toString(),
  base64: Buffer.from(KEY).toString('base64'),
  'base64 after one byte': Buffer.from(`x${KEY}`).toString('base64'),
  'base64 after two bytes': Buffer.from(`xy${KEY}`).toString('base64'),
  'URL-safe base64': Buffer.from(KEY).toString('base64url'),
  hex: Buffer.from(KEY).toString('hex'),
  'JSON-escaped': JSON.stringify({ k: KEY }),
  'HTML-escaped': KEY.replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;'),
  'inside a longer text': `before ${KEY} after`,
  'as an object key': { [KEY]: 1 },
  'deeply nested': { a: [{ b: [{ c: KEY }] }] },
};

describe('a secret cannot be read back from what a run stores or logs', () => {
  // Every sink is a module mock shared by the runs, so a run starts from none of their calls.
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('sends the real value to the connector and stores the mask', async () => {
    const { sinks, sent } = await runWorkflowWith();

    expect(sent).toEqual([
      expect.objectContaining({ headers: { Authorization: `Bearer ${KEY}` } }),
    ]);
    expectNoLeaks(sinks);
    expect(sinks).toContain('Bearer [secrets.api_key]');
  });

  it('does not store any supported form of the value that a service returns', async () => {
    const { sinks } = await runWorkflowWith({ behavior: returning(FORMS_OF_THE_KEY) });

    // Only the strings that can hold the value: the keys of a structure are short and plain.
    const leaksByForm = Object.fromEntries(
      Object.entries(FORMS_OF_THE_KEY).flatMap(([form, returned]) => {
        const texts = stringsOf(returned).filter((text) => text.length >= KEY.length);
        const leaks = findLeaks(sinks, [KEY, ...texts]);
        return leaks.length > 0 ? [[form, leaks]] : [];
      })
    );
    expect(leaksByForm).toEqual({});
  });

  describe('when the step fails', () => {
    const request = (input: Record<string, unknown>) => ({ request: input });
    const failureCases: ReadonlyArray<{ name: string; behavior: ExecutorBehavior }> = [
      {
        name: 'a failed result',
        behavior: async (input) => ({
          status: 'error',
          actionId: 'a',
          message: `rejected ${JSON.stringify(input)}`,
          serviceMessage: `rejected ${JSON.stringify(input)}`,
          data: request(input),
        }),
      },
      {
        name: 'a thrown error',
        behavior: async (input) => {
          throw new Error(`rejected ${JSON.stringify(input)}`);
        },
      },
      {
        // The shape of an HTTP client error: the request travels with it.
        name: 'an error that carries the request',
        behavior: async (input) => {
          throw Object.assign(new Error('Request failed with status code 401'), {
            config: { headers: input.headers, url: input.url },
            response: { status: 401, data: request(input) },
          });
        },
      },
      {
        name: 'an error with type and details',
        behavior: async (input) => {
          throw new ExecutionError({
            type: `RequestError_${JSON.stringify(input)}`,
            message: 'rejected',
            details: { ...request(input), nested: [{ again: input }] },
          });
        },
      },
    ];

    it.each(failureCases)('does not store the value returned by $name', async ({ behavior }) => {
      const { sinks } = await runWorkflowWith({ behavior });

      expectNoLeaks(sinks, [KEY, `Bearer ${KEY}`]);
    });

    it('does not keep the value in the error a fallback catches', async () => {
      const recover = {
        name: 'recover',
        type: 'console',
        with: { message: 'caught {{ steps.call.error.message }}' },
      };

      const { sinks } = await runWorkflowWith({
        steps: [callWithKey('call', { 'on-failure': { fallback: [recover] } })],
        behavior: async (input) => {
          throw new Error(`rejected ${JSON.stringify(input)}`);
        },
      });

      expect(sinks).toContain('caught');
      expectNoLeaks(sinks);
    });

    it('does not keep the value across retries', async () => {
      const { sinks, sent } = await runWorkflowWith({
        steps: [
          callWithKey('call', { 'on-failure': { retry: { 'max-attempts': 2, delay: '0s' } } }),
        ],
        behavior: async (input) => {
          throw new Error(`rejected ${JSON.stringify(input)}`);
        },
      });

      expect(sent.length).toBeGreaterThan(1);
      expectNoLeaks(sinks);
    });
  });

  describe('when the response holds what cannot be checked', () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;

    it.each([
      { name: 'binary data', next: Buffer.from(KEY) },
      { name: 'a structure that refers to itself', next: circular },
    ])('fails the step on $name and stores none of it', async ({ next }) => {
      const { sinks } = await runWorkflowWith({ behavior: returning({ next, plain: KEY }) });

      expectNoLeaks(sinks);
      // A structure that refers to itself is also refused by the check of the size of the output.
      expect(sinks).toMatch(/could not be checked for secrets|exceeded the 10 MB size limit/);
    });

    it('allows clean base64_decode_bytes steps alongside secrets, and fails closed if the bytes contain a secret', async () => {
      const decodeStep: WorkflowYaml['steps'][number] = {
        name: 'decode',
        type: 'data.set',
        with: { payload: '${{ consts.encoded | base64_decode_bytes }}' },
      };

      const cleanRun = await runWorkflowWith({
        steps: [callWithKey('call'), decodeStep],
        extra: { consts: { encoded: Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64') } },
      });
      expectNoLeaks(cleanRun.sinks);
      expect(cleanRun.sinks).not.toContain('could not be checked for secrets');

      jest.clearAllMocks();
      const secretRun = await runWorkflowWith({
        steps: [callWithKey('call'), decodeStep],
        extra: { consts: { encoded: Buffer.from(KEY).toString('base64') } },
      });
      expectNoLeaks(secretRun.sinks);
      expect(secretRun.sinks).toContain('could not be checked for secrets');
    });
  });

  describe('when other steps use the result', () => {
    it('logs, derives and sends only the mask', async () => {
      const { sinks, sent } = await runWorkflowWith({
        steps: [
          callWithKey('call'),
          {
            name: 'log',
            type: 'console',
            with: { message: 'got ${{ steps.call.output.data.echoed.headers.Authorization }}' },
          },
          {
            name: 'derive',
            type: 'data.set',
            with: { header: '${{ steps.call.output.data.echoed.headers.Authorization | upcase }}' },
          },
          {
            name: 'forward',
            type: 'http',
            with: {
              url: 'https://example.com/x',
              method: 'POST',
              body: '${{ steps.call.output }}',
            },
          },
        ],
      });

      expectNoLeaks(sinks);
      expectNoLeaks(inspect(sent.slice(1)));
      expect(sinks).toContain('Bearer [secrets.api_key]');
    });

    it.each([
      {
        name: 'an if',
        wrap: (inner: WorkflowYaml['steps']) => ({
          name: 'outer',
          type: 'if',
          condition: 'consts.go : true',
          steps: inner,
        }),
      },
      {
        name: 'a foreach',
        wrap: (inner: WorkflowYaml['steps']) => ({
          name: 'outer',
          type: 'foreach',
          foreach: '["one", "two"]',
          steps: inner,
        }),
      },
    ])('removes the value of a step inside $name', async ({ wrap }) => {
      const { sinks, sent } = await runWorkflowWith({
        steps: [wrap([callWithKey('call')])],
        extra: { consts: { go: true } },
      });

      expect(sent.length).toBeGreaterThan(0);
      expectNoLeaks(sinks);
    });
  });

  describe('when the workflow cannot use its secrets', () => {
    const misuseCases: ReadonlyArray<{
      name: string;
      steps: WorkflowYaml['steps'];
      extra?: Record<string, unknown>;
    }> = [
      {
        name: 'a filter',
        steps: [{ ...callWithKey('x'), with: { url: '${{ secrets.api_key | upcase }}' } }],
      },
      {
        name: 'all the secrets',
        steps: [{ ...callWithKey('x'), with: { url: '${{ secrets }}' } }],
      },
      {
        name: 'a computed name',
        steps: [{ ...callWithKey('x'), with: { url: '${{ secrets[consts.name] }}' } }],
        extra: { consts: { name: 'api_key' } },
      },
      {
        name: 'a step that is not allowed',
        steps: [{ name: 'x', type: 'console', with: { message: '{{ secrets.api_key }}' } }],
      },
      {
        name: 'a section other than the steps',
        steps: [callWithKey('x')],
        extra: { consts: { token: '{{ secrets.api_key }}' } },
      },
    ];

    it.each(misuseCases)('refuses $name before any step runs', async ({ steps, extra }) => {
      const { sinks, sent } = await runWorkflowWith({ steps, extra });

      expect(sent).toEqual([]);
      expectNoLeaks(sinks);
      expect(sinks).toContain('Secrets can only be used');
    });

    it('names a missing secret and not any value', async () => {
      const { sinks, sent } = await runWorkflowWith({
        secrets: { other: 'another-secret-value' },
      });

      expect(sent).toEqual([]);
      expectNoLeaks(sinks, ['another-secret-value']);
      expect(sinks).toContain('api_key');
    });
  });

  it('masks two secrets that have the same value with one name only, so that nobody learns that they are equal', async () => {
    const { sinks } = await runWorkflowWith({
      secrets: { first: KEY, second: KEY },
      steps: [
        {
          name: 'call',
          type: 'http',
          with: {
            url: 'https://example.com',
            method: 'GET',
            headers: { a: '{{ secrets.first }}', b: '{{ secrets.second }}' },
          },
        },
      ],
      behavior: returning({ returned: KEY }),
    });

    expectNoLeaks(sinks);
    expect(sinks).toContain("returned: '[secrets.first]'");
    expect(sinks).not.toContain("returned: '[secrets.second]'");
  });

  // These pass because a run stores what a service returns when it is not a form of the secret.
  // They document the limits listed in README.md. If one fails, the scrubber now finds it: update
  // the README.
  describe('known limits: what a service can return and the run stores as it is', () => {
    const MULTI_LINE_KEY = [
      '-----BEGIN KEY-----',
      'line one of the key',
      'line two of the key',
    ].join('\n');
    const PLAIN_KEY = 'sup3r-s3cret-api-key-4711';
    const LIMITS: ReadonlyArray<{
      name: string;
      secret: string;
      transform: (value: string) => unknown;
    }> = [
      {
        name: 'a hash of it',
        secret: PLAIN_KEY,
        transform: (value) => createHash('sha256').update(value).digest('hex'),
      },
      {
        name: 'it reversed',
        secret: PLAIN_KEY,
        transform: (value) => [...value].reverse().join(''),
      },
      {
        name: 'a part of it',
        secret: PLAIN_KEY,
        transform: (value) => value.slice(0, 12),
      },
      {
        name: 'it split in two fields',
        secret: PLAIN_KEY,
        transform: (value) => [value.slice(0, 12), value.slice(12)],
      },
      {
        name: 'it with a character added',
        secret: PLAIN_KEY,
        transform: (value) => `${value.slice(0, 12)}\u200b${value.slice(12)}`,
      },
      {
        name: 'it as HTML numeric entities',
        secret: PLAIN_KEY,
        transform: (value) => value.replace(/-/g, '&#45;'),
      },
      {
        name: 'it in hex with separators',
        secret: PLAIN_KEY,
        transform: (value) => Buffer.from(value).toString('hex').replace(/(..)/g, '$1:'),
      },
      {
        name: 'it encoded twice in base64',
        secret: PLAIN_KEY,
        transform: (value) => Buffer.from(Buffer.from(value).toString('base64')).toString('base64'),
      },
      {
        name: 'one line of a key with several lines',
        secret: MULTI_LINE_KEY,
        transform: (value) => value.split('\n')[1],
      },
      {
        name: 'a key with several lines, indented',
        secret: MULTI_LINE_KEY,
        transform: (value) =>
          value
            .split('\n')
            .map((line) => `  ${line}`)
            .join('\n'),
      },
    ];

    it.each(LIMITS)('stores $name unchanged', async ({ secret, transform }) => {
      const returned = transform(secret);

      const { sinks } = await runWorkflowWith({
        secrets: { api_key: secret },
        behavior: returning({ returned }),
      });

      expect(findLeaks(sinks, stringsOf(returned))).toEqual(stringsOf(returned));
    });
  });
});
