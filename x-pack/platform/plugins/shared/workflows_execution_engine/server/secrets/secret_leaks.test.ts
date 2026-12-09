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

/** Everything the engine stored, logged or published during one run, as text to search. */
interface RunResult {
  readonly sinks: string;
  /** What the fake connector received, which is the one place real values belong. */
  readonly sent: readonly Record<string, unknown>[];
}

const runWorkflowWith = async ({
  secrets,
  steps,
  extra,
  behavior,
}: {
  secrets: Record<string, string>;
  steps: WorkflowYaml['steps'];
  /** Other sections of the definition. */
  extra?: Record<string, unknown>;
  behavior: ExecutorBehavior;
}): Promise<RunResult> => {
  const definition: WorkflowYaml = {
    version: '1',
    name: 'Leak test',
    enabled: true,
    triggers: [{ type: 'manual' }],
    steps,
    ...extra,
  };
  const yaml = JSON.stringify(definition);

  const sent: Array<Record<string, unknown>> = [];
  mockExecuteConnector.mockImplementation(async ({ input }: { input: Record<string, unknown> }) => {
    sent.push(input);
    return behavior(input);
  });

  const dependencies = mockContextDependencies();
  dependencies.actions.getActionsClientWithRequest = jest.fn().mockResolvedValue({});
  const logging = loggingSystemMock.create();
  const logger = logging.get();

  const workflowExecutionRepository = new WorkflowExecutionRepository(
    createMockWorkflowDataClient()
  );
  const execution = {
    isTestRun: false,
    context: {},
    yaml,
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
  };
  jest.mocked(workflowExecutionRepository.getWorkflowExecutionById).mockResolvedValue(execution);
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
      secretsStart: {
        getClient: () => {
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
      },
    },
    workflowsExecutionEngine: engine,
    workflowExecutionRepository,
    stepExecutionRepository,
  });

  const stepCalls = Object.values(stepExecutionRepository).flatMap((fn) =>
    jest.isMockFunction(fn) ? fn.mock.calls : []
  );
  const logCalls = Object.values(logger).flatMap((fn) =>
    jest.isMockFunction(fn) ? fn.mock.calls : []
  );
  const repositoryPrototype = WorkflowExecutionRepository.prototype;
  const repositoryCalls = Object.getOwnPropertyNames(repositoryPrototype).flatMap((name) => {
    const method = Object.getOwnPropertyDescriptor(repositoryPrototype, name)?.value;
    return jest.isMockFunction(method) ? method.mock.calls : [];
  });
  const otherCalls = [
    ...Object.values(dependencies.taskManager),
    dependencies.coreStart.analytics.reportEvent,
    engine.triggerEvents.emitEvent,
    executionsIoDataClient.bulkCreate,
  ].flatMap((fn) => (jest.isMockFunction(fn) ? fn.mock.calls : []));
  const sinks = inspect(
    [
      otherCalls,
      repositoryCalls,
      stepCalls,
      mockCreateLogs.mock.calls,
      logCalls,
      jest.mocked(publishWorkflowExecutionFinished).mock.calls,
    ],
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
const appearing = (sinks: string, texts: readonly string[]): string[] =>
  texts.filter((text) => sinks.toLowerCase().includes(inspect(text).slice(1, -1).toLowerCase()));

// It has characters that every encoding writes differently: + / & " < >
const KEY = 'sup3r+s3cret/key&"<47>';

const echo: ExecutorBehavior = async (input) => ({
  status: 'ok',
  actionId: 'a',
  data: { echoed: input },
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

/** How a service can send the value back, in the forms the scrubber promises to find. */
const FORMS_OF_THE_KEY: Array<[string, (value: string) => unknown]> = [
  ['raw', (value) => value],
  ['upper case', (value) => value.toUpperCase()],
  ['URL-encoded', (value) => encodeURIComponent(value)],
  ['URL-encoded as a whole address', (value) => encodeURI(value)],
  ['as form data', (value) => new URLSearchParams({ k: value }).toString()],
  ['base64', (value) => Buffer.from(value).toString('base64')],
  ['base64 after one byte', (value) => Buffer.from(`x${value}`).toString('base64')],
  ['base64 after two bytes', (value) => Buffer.from(`xy${value}`).toString('base64')],
  ['URL-safe base64', (value) => Buffer.from(value).toString('base64url')],
  ['hex', (value) => Buffer.from(value).toString('hex')],
  ['JSON-escaped', (value) => JSON.stringify({ k: value })],
  [
    'HTML-escaped',
    (value) =>
      value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;'),
  ],
  ['inside a longer text', (value) => `before ${value} after`],
  ['as an object key', (value) => ({ [value]: 1 })],
  ['deeply nested', (value) => ({ a: [{ b: [{ c: value }] }] })],
];

describe('a secret cannot be read back from what a run stores or logs', () => {
  // Every sink is a module mock shared by the runs, so a run starts from none of their calls.
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('sends the real value to the connector and stores the mask', async () => {
    const { sinks, sent } = await runWorkflowWith({
      secrets: { api_key: KEY },
      steps: [callWithKey('call')],
      behavior: echo,
    });

    expect(sent).toEqual([
      expect.objectContaining({ headers: { Authorization: `Bearer ${KEY}` } }),
    ]);
    expect(appearing(sinks, [KEY])).toEqual([]);
    expect(sinks).toContain('Bearer [secrets.api_key]');
  });

  it.each(FORMS_OF_THE_KEY)(
    'does not store the value %s that a service returns',
    async (_, change) => {
      const returned = change(KEY);

      const { sinks } = await runWorkflowWith({
        secrets: { api_key: KEY },
        steps: [callWithKey('call')],
        behavior: async () => ({ status: 'ok', actionId: 'a', data: returned }),
      });

      // Only the strings that can hold the value: the keys of a structure are short and plain.
      const texts = stringsOf(returned).filter((text) => text.length >= KEY.length);
      expect(appearing(sinks, [KEY, ...texts])).toEqual([]);
    }
  );

  describe('when the step fails', () => {
    const request = (input: Record<string, unknown>) => ({ request: input });

    it.each<[string, ExecutorBehavior]>([
      [
        'a failed result',
        async (input) => ({
          status: 'error',
          actionId: 'a',
          message: `rejected ${JSON.stringify(input)}`,
          serviceMessage: `rejected ${JSON.stringify(input)}`,
          data: request(input),
        }),
      ],
      [
        'a thrown error',
        async (input) => {
          throw new Error(`rejected ${JSON.stringify(input)}`);
        },
      ],
      [
        // The shape of an HTTP client error: the request travels with it.
        'an error that carries the request',
        async (input) => {
          throw Object.assign(new Error('Request failed with status code 401'), {
            config: { headers: input.headers, url: input.url },
            response: { status: 401, data: request(input) },
          });
        },
      ],
      [
        'an error with details',
        async (input) => {
          throw new ExecutionError({
            type: 'RequestError',
            message: 'rejected',
            details: { ...request(input), nested: [{ again: input }] },
          });
        },
      ],
    ])('does not store the value returned by %s', async (_, behavior) => {
      const { sinks } = await runWorkflowWith({
        secrets: { api_key: KEY },
        steps: [callWithKey('call')],
        behavior,
      });

      expect(appearing(sinks, [KEY, `Bearer ${KEY}`])).toEqual([]);
    });

    it('does not keep the value in the error a fallback catches', async () => {
      const recover = {
        name: 'recover',
        type: 'console',
        with: { message: 'caught {{ steps.call.error.message }}' },
      };

      const { sinks } = await runWorkflowWith({
        secrets: { api_key: KEY },
        steps: [callWithKey('call', { 'on-failure': { fallback: [recover] } })],
        behavior: async (input) => {
          throw new Error(`rejected ${JSON.stringify(input)}`);
        },
      });

      expect(sinks).toContain('caught');
      expect(appearing(sinks, [KEY])).toEqual([]);
    });

    it('does not keep the value across retries', async () => {
      const { sinks, sent } = await runWorkflowWith({
        secrets: { api_key: KEY },
        steps: [
          callWithKey('call', { 'on-failure': { retry: { 'max-attempts': 2, delay: '0s' } } }),
        ],
        behavior: async (input) => {
          throw new Error(`rejected ${JSON.stringify(input)}`);
        },
      });

      expect(sent.length).toBeGreaterThan(1);
      expect(appearing(sinks, [KEY])).toEqual([]);
    });
  });

  describe('when the response holds what cannot be checked', () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;

    it.each<[string, unknown]>([
      ['binary data', Buffer.from(KEY)],
      ['a structure that refers to itself', circular],
    ])('fails the step on %s and stores none of it', async (_, next) => {
      const { sinks } = await runWorkflowWith({
        secrets: { api_key: KEY },
        steps: [callWithKey('call')],
        behavior: async () => ({ status: 'ok', actionId: 'a', data: { next, plain: KEY } }),
      });

      expect(appearing(sinks, [KEY])).toEqual([]);
      // A structure that refers to itself is also refused by the check of the size of the output.
      expect(sinks).toMatch(/could not be checked for secrets|exceeded the 10 MB size limit/);
    });
  });

  describe('when other steps use the result', () => {
    it('logs, derives and sends only the mask', async () => {
      const { sinks, sent } = await runWorkflowWith({
        secrets: { api_key: KEY },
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
        behavior: echo,
      });

      expect(appearing(sinks, [KEY])).toEqual([]);
      expect(appearing(inspect(sent.slice(1)), [KEY])).toEqual([]);
      expect(sinks).toContain('Bearer [secrets.api_key]');
    });

    it.each([
      [
        'an if',
        (inner: WorkflowYaml['steps']) => ({
          name: 'outer',
          type: 'if',
          condition: 'consts.go : true',
          steps: inner,
        }),
      ],
      [
        'a foreach',
        (inner: WorkflowYaml['steps']) => ({
          name: 'outer',
          type: 'foreach',
          foreach: '["one", "two"]',
          steps: inner,
        }),
      ],
    ])('removes the value of a step inside %s', async (_, wrap) => {
      const { sinks, sent } = await runWorkflowWith({
        secrets: { api_key: KEY },
        steps: [wrap([callWithKey('call')])],
        extra: { consts: { go: true } },
        behavior: echo,
      });

      expect(sent.length).toBeGreaterThan(0);
      expect(appearing(sinks, [KEY])).toEqual([]);
    });
  });

  describe('when the workflow cannot use its secrets', () => {
    it.each<[string, WorkflowYaml['steps'], Record<string, unknown>]>([
      ['a filter', [{ ...callWithKey('x'), with: { url: '${{ secrets.api_key | upcase }}' } }], {}],
      [
        'a step that is not allowed',
        [{ name: 'x', type: 'console', with: { message: '{{ secrets.api_key }}' } }],
        {},
      ],
      [
        'a section other than the steps',
        [callWithKey('x')],
        { consts: { token: '{{ secrets.api_key }}' } },
      ],
    ])('refuses %s before any step runs', async (_, steps, extra) => {
      const { sinks, sent } = await runWorkflowWith({
        secrets: { api_key: KEY },
        steps,
        extra,
        behavior: echo,
      });

      expect(sent).toEqual([]);
      expect(appearing(sinks, [KEY])).toEqual([]);
      expect(sinks).toContain('Secrets can only be used');
    });

    it('names a missing secret and not any value', async () => {
      const { sinks, sent } = await runWorkflowWith({
        secrets: { other: 'another-secret-value' },
        steps: [callWithKey('call')],
        behavior: echo,
      });

      expect(sent).toEqual([]);
      expect(appearing(sinks, ['another-secret-value'])).toEqual([]);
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
      behavior: async () => ({ status: 'ok', actionId: 'a', data: { returned: KEY } }),
    });

    expect(appearing(sinks, [KEY])).toEqual([]);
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
    const LIMITS: Array<[string, string, (value: string) => unknown]> = [
      ['a hash of it', PLAIN_KEY, (value) => createHash('sha256').update(value).digest('hex')],
      ['it reversed', PLAIN_KEY, (value) => [...value].reverse().join('')],
      ['a part of it', PLAIN_KEY, (value) => value.slice(0, 12)],
      ['it split in two fields', PLAIN_KEY, (value) => [value.slice(0, 12), value.slice(12)]],
      [
        'it with a character added',
        PLAIN_KEY,
        (value) => `${value.slice(0, 12)}​${value.slice(12)}`,
      ],
      ['it as HTML numeric entities', PLAIN_KEY, (value) => value.replace(/-/g, '&#45;')],
      [
        'it in hex with separators',
        PLAIN_KEY,
        (value) => Buffer.from(value).toString('hex').replace(/(..)/g, '$1:'),
      ],
      [
        'it encoded twice in base64',
        PLAIN_KEY,
        (value) => Buffer.from(Buffer.from(value).toString('base64')).toString('base64'),
      ],
      ['one line of a key with several lines', MULTI_LINE_KEY, (value) => value.split('\n')[1]],
      [
        'a key with several lines, indented',
        MULTI_LINE_KEY,
        (value) =>
          value
            .split('\n')
            .map((line) => `  ${line}`)
            .join('\n'),
      ],
    ];

    it.each(LIMITS)('stores %s unchanged', async (_, secret, change) => {
      const returned = change(secret);

      const { sinks } = await runWorkflowWith({
        secrets: { api_key: secret },
        steps: [callWithKey('call')],
        behavior: async () => ({ status: 'ok', actionId: 'a', data: { returned } }),
      });

      expect(appearing(sinks, stringsOf(returned))).toEqual(stringsOf(returned));
    });

    it.each([
      ['all the secrets', '${{ secrets }}'],
      ['a computed name', '${{ secrets[consts.name] }}'],
    ])('renders %s as nothing, because no name is written', async (_, url) => {
      const { sinks, sent } = await runWorkflowWith({
        secrets: { api_key: KEY },
        steps: [{ ...callWithKey('x'), with: { url } }],
        extra: { consts: { name: 'api_key' } },
        behavior: echo,
      });

      expect(appearing(inspect(sent), [KEY])).toEqual([]);
      expect(appearing(sinks, [KEY])).toEqual([]);
    });
  });
});
