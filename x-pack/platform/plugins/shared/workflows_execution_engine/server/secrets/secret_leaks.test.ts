/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { inspect } from 'util';
import type { ActionTypeExecutorResult } from '@kbn/actions-plugin/common';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { WorkflowYaml } from '@kbn/workflows';
import { ExecutionStatus } from '@kbn/workflows';
import { ExecutionError } from '@kbn/workflows/server';
import { getSecretForms } from './secret_forms';
import { mockContextDependencies } from '../execution_functions/__mock__/context_dependencies';
import {
  createFakeKibanaRequest,
  createMockStepExecutionRepository,
  createMockWorkflowExecutionEngineConfig,
} from '../execution_functions/execution_functions_test_utils';
import { runWorkflow } from '../execution_functions/run_workflow';
import { workflowsExecutionEngineMock } from '../mocks';
import { createMockWorkflowDataClient } from '../repositories/data_access_layer/mocks';
import { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';
import { publishWorkflowExecutionFinished } from '../topics/publish_workflow_execution_finished';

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

  const engine = workflowsExecutionEngineMock.createStart();

  await runWorkflow({
    workflowRunId: RUN_ID,
    spaceId: SPACE_ID,
    signal: new AbortController().signal,
    logger,
    config: createMockWorkflowExecutionEngineConfig(),
    fakeRequest: createFakeKibanaRequest(),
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

/** The forms of a value that the scrubber promises to remove, found in `text`. */
const findLeakedForms = (text: string, value: string): string[] => {
  const lowerCase = text.toLowerCase();
  return getSecretForms(value).filter((form) => lowerCase.includes(form.toLowerCase()));
};

const API_KEY = 'sup3r-s3cret-api-key-4711';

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

/** What a service could send back about a secret: the value, changed in ways we promise to find. */
const FORMS_OF_THE_KEY: Array<[string, (value: string) => unknown]> = [
  ['raw', (value) => value],
  ['upper case', (value) => value.toUpperCase()],
  ['URL-encoded', (value) => encodeURIComponent(value)],
  ['base64', (value) => Buffer.from(value).toString('base64')],
  ['base64 after one byte', (value) => Buffer.from(`x${value}`).toString('base64')],
  ['base64 after two bytes', (value) => Buffer.from(`xy${value}`).toString('base64')],
  ['URL-safe base64', (value) => Buffer.from(value).toString('base64url')],
  ['hex', (value) => Buffer.from(value).toString('hex')],
  ['JSON-escaped', (value) => JSON.stringify({ v: value }).slice(6, -2)],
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
      secrets: { api_key: API_KEY },
      steps: [callWithKey('call')],
      behavior: echo,
    });

    expect(findLeakedForms(JSON.stringify(sent), API_KEY)).not.toEqual([]);
    expect(findLeakedForms(sinks, API_KEY)).toEqual([]);
    expect(sinks).toContain('[secrets.api_key]');
  });

  describe.each(FORMS_OF_THE_KEY)('when the service returns the value %s', (_, change) => {
    it('in the output', async () => {
      const { sinks } = await runWorkflowWith({
        secrets: { api_key: API_KEY },
        steps: [callWithKey('call')],
        behavior: async () => ({ status: 'ok', actionId: 'a', data: change(API_KEY) }),
      });

      expect(findLeakedForms(sinks, API_KEY)).toEqual([]);
    });

    it('in a failure', async () => {
      const { sinks } = await runWorkflowWith({
        secrets: { api_key: API_KEY },
        steps: [callWithKey('call')],
        behavior: async () => ({
          status: 'error',
          actionId: 'a',
          message: JSON.stringify(change(API_KEY)),
          serviceMessage: JSON.stringify(change(API_KEY)),
        }),
      });

      expect(findLeakedForms(sinks, API_KEY)).toEqual([]);
    });

    it('in a thrown error', async () => {
      const { sinks } = await runWorkflowWith({
        secrets: { api_key: API_KEY },
        steps: [callWithKey('call')],
        behavior: async () => {
          throw new Error(`request failed: ${JSON.stringify(change(API_KEY))}`);
        },
      });

      expect(findLeakedForms(sinks, API_KEY)).toEqual([]);
    });
  });

  describe('when the secret is not a plain word', () => {
    const SECRETS: Array<[string, string]> = [
      ['quotes, slashes and markup', 'p@ss"w\\ord/with+chars&=?<>\'x'],
      ['replacement patterns', "a$&b$1c$$d$`e$'f-secret"],
      ['regular expression syntax', '(x)[y]{z}.*+?^|\\d-secret'],
      ['accents', 'pässwörd-é-secret-ñ'],
      ['a number', '12345678901234'],
      [
        'several lines',
        '-----BEGIN KEY-----\nline one of the key\nline two of the key\n-----END KEY-----',
      ],
    ];

    it.each(SECRETS)('%s is not found in the response, in any form', async (_, value) => {
      const echoedForms = [
        value,
        value.normalize('NFD'),
        JSON.stringify(value),
        JSON.stringify({ nested: value }),
        encodeURIComponent(value),
        value
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;'),
        Number.isNaN(Number(value)) ? value : Number(value),
      ];
      const { sinks } = await runWorkflowWith({
        secrets: { api_key: value },
        steps: [callWithKey('call')],
        behavior: async () => ({ status: 'ok', actionId: 'a', data: echoedForms }),
      });

      expect(findLeakedForms(sinks, value)).toEqual([]);
    });
  });

  describe('when the response holds what cannot be checked', () => {
    class Credentials {
      constructor(public readonly token: string) {}
    }
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    const NOT_CHECKABLE: Array<[string, (value: string) => unknown]> = [
      ['binary data', (value) => Buffer.from(value)],
      ['a map', (value) => new Map([['k', value]])],
      ['an object of a class', (value) => new Credentials(value)],
      ['an error', (value) => new Error(value)],
      ['a function', (value) => () => value],
      ['a structure that refers to itself', () => circular],
    ];

    it.each(NOT_CHECKABLE)('%s fails the step and stores none of it', async (_, make) => {
      const { sinks } = await runWorkflowWith({
        secrets: { api_key: API_KEY },
        steps: [callWithKey('call')],
        behavior: async () => ({
          status: 'ok',
          actionId: 'a',
          data: { next: make(API_KEY), plain: API_KEY },
        }),
      });

      expect(findLeakedForms(sinks, API_KEY)).toEqual([]);
      // A structure that refers to itself is also refused by the check of the size of the output.
      expect(sinks).toMatch(/could not be checked for secrets|exceeded the 10 MB size limit/);
    });
  });

  describe('when later steps use the result', () => {
    it('logs, derives and sends only the mask', async () => {
      const { sinks, sent } = await runWorkflowWith({
        secrets: { api_key: API_KEY },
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

      expect(findLeakedForms(sinks, API_KEY)).toEqual([]);
      expect(findLeakedForms(JSON.stringify(sent.slice(1)), API_KEY)).toEqual([]);
      expect(sinks).toContain('Bearer [secrets.api_key]');
    });
  });

  describe('when a step fails', () => {
    const failing: ExecutorBehavior = async (input) => {
      throw new Error(`rejected ${JSON.stringify(input)}`);
    };

    it('does not keep the secret in the error a fallback catches', async () => {
      const recover = {
        name: 'recover',
        type: 'console',
        with: { message: 'caught {{ steps.call.error.message }}' },
      };
      const { sinks } = await runWorkflowWith({
        secrets: { api_key: API_KEY },
        steps: [
          callWithKey('call', {
            'on-failure': {
              fallback: [recover],
            },
          }),
        ],
        behavior: failing,
      });

      expect(findLeakedForms(sinks, API_KEY)).toEqual([]);
      expect(sinks).toContain('caught');
    });

    it('does not keep the secret across retries', async () => {
      const { sinks, sent } = await runWorkflowWith({
        secrets: { api_key: API_KEY },
        steps: [
          callWithKey('call', { 'on-failure': { retry: { 'max-attempts': 2, delay: '0s' } } }),
        ],
        behavior: failing,
      });

      expect(sent.length).toBeGreaterThan(1);
      expect(findLeakedForms(sinks, API_KEY)).toEqual([]);
    });
  });

  describe('when the workflow cannot use its secrets', () => {
    it.each([
      [
        'a step that is not allowed',
        { name: 'x', type: 'console', with: { message: '${{ secrets.api_key }}' } },
      ],
      ['a filter', { ...callWithKey('x'), with: { url: '${{ secrets.api_key | upcase }}' } }],
      ['a condition', { ...callWithKey('x'), if: '${{ secrets.api_key == "a" }}' }],
    ])('refuses %s before any step runs', async (_, step) => {
      const { sinks, sent } = await runWorkflowWith({
        secrets: { api_key: API_KEY },
        steps: [step],
        behavior: echo,
      });

      expect(sent).toEqual([]);
      expect(findLeakedForms(sinks, API_KEY)).toEqual([]);
      expect(sinks).toContain('Secrets can only be used');
    });

    it.each([
      ['all the secrets', '${{ secrets }}'],
      ['a computed name', '${{ secrets["api_" + "key"] }}'],
    ])('renders %s as nothing, because no name is written', async (_, url) => {
      const { sinks, sent } = await runWorkflowWith({
        secrets: { api_key: API_KEY },
        steps: [{ ...callWithKey('x'), with: { url } }],
        behavior: echo,
      });

      expect(findLeakedForms(JSON.stringify(sent), API_KEY)).toEqual([]);
      expect(findLeakedForms(sinks, API_KEY)).toEqual([]);
    });

    it('names a missing secret and not any value', async () => {
      const { sinks, sent } = await runWorkflowWith({
        secrets: { other: 'another-secret-value' },
        steps: [callWithKey('call')],
        behavior: echo,
      });

      expect(sent).toEqual([]);
      expect(findLeakedForms(sinks, 'another-secret-value')).toEqual([]);
      expect(sinks).toContain('api_key');
    });
  });

  describe('when two secrets have the same value', () => {
    it('masks it with one name only, so that nobody learns that they are equal', async () => {
      const { sinks } = await runWorkflowWith({
        secrets: { first: API_KEY, second: API_KEY },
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
        behavior: async () => ({ status: 'ok', actionId: 'a', data: { returned: API_KEY } }),
      });

      expect(findLeakedForms(sinks, API_KEY)).toEqual([]);
      expect(sinks).toContain("returned: '[secrets.first]'");
      expect(sinks).not.toContain("returned: '[secrets.second]'");
    });
  });

  describe('when the step is inside another step', () => {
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
    ])('inside %s, the value is still removed', async (_, wrap) => {
      const { sinks, sent } = await runWorkflowWith({
        secrets: { api_key: API_KEY },
        steps: [wrap([callWithKey('call')])],
        extra: { consts: { go: true } },
        behavior: echo,
      });

      expect(sent.length).toBeGreaterThan(0);
      expect(findLeakedForms(sinks, API_KEY)).toEqual([]);
    });
  });

  describe('when the failure carries more than a message', () => {
    it('keeps no field of the error but its type, message and details', async () => {
      const { sinks } = await runWorkflowWith({
        secrets: { api_key: API_KEY },
        steps: [callWithKey('call')],
        behavior: async (input) => {
          // The shape of an HTTP client error: the request travels with it.
          throw Object.assign(new Error('Request failed with status code 401'), {
            config: { headers: input.headers, url: input.url },
            request: { headers: input.headers },
            response: { status: 401, data: { echoed: input } },
          });
        },
      });

      expect(findLeakedForms(sinks, API_KEY)).toEqual([]);
    });

    it('masks the details of an error that has them', async () => {
      const { sinks } = await runWorkflowWith({
        secrets: { api_key: API_KEY },
        steps: [callWithKey('call')],
        behavior: async (input) => {
          throw new ExecutionError({
            type: 'RequestError',
            message: 'rejected',
            details: { request: input, nested: [{ again: input }] },
          });
        },
      });

      expect(findLeakedForms(sinks, API_KEY)).toEqual([]);
    });

    it('masks the data of a failed result', async () => {
      const { sinks } = await runWorkflowWith({
        secrets: { api_key: API_KEY },
        steps: [callWithKey('call')],
        behavior: async (input) => ({
          status: 'error',
          actionId: 'a',
          message: 'rejected',
          serviceMessage: 'rejected',
          data: { echoed: input },
        }),
      });

      expect(findLeakedForms(sinks, API_KEY)).toEqual([]);
    });
  });

  describe('when a section of the workflow other than the inputs of a step uses a secret', () => {
    it.each([
      ['consts', { consts: { token: '{{ secrets.api_key }}' } }],
      ['inputs', { inputs: [{ name: 'token', type: 'string', default: '{{ secrets.api_key }}' }] }],
      ['the name of a step', { steps: [{ ...callWithKey('{{ secrets.api_key }}') }] }],
    ])('refuses %s', async (_, section) => {
      const { sinks, sent } = await runWorkflowWith({
        secrets: { api_key: API_KEY },
        steps: [callWithKey('call')],
        extra: section,
        behavior: echo,
      });

      expect(sent).toEqual([]);
      expect(findLeakedForms(sinks, API_KEY)).toEqual([]);
    });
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
    const LIMITS: Array<[string, string, (value: string) => unknown]> = [
      ['a hash of it', API_KEY, (value) => createHash('sha256').update(value).digest('hex')],
      ['it reversed', API_KEY, (value) => [...value].reverse().join('')],
      ['a part of it', API_KEY, (value) => value.slice(0, 12)],
      ['it split in two fields', API_KEY, (value) => [value.slice(0, 12), value.slice(12)]],
      [
        'it with a character added',
        API_KEY,
        (value) => `${value.slice(0, 12)}\u200b${value.slice(12)}`,
      ],
      ['it as HTML numeric entities', API_KEY, (value) => value.replace(/-/g, '&#45;')],
      [
        'it in hex with separators',
        API_KEY,
        (value) => Buffer.from(value).toString('hex').replace(/(..)/g, '$1:'),
      ],
      [
        'it encoded twice in base64',
        API_KEY,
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

    it.each(LIMITS)('%s is stored unchanged', async (_, secret, change) => {
      const returned = change(secret);
      const { sinks } = await runWorkflowWith({
        secrets: { api_key: secret },
        steps: [callWithKey('call')],
        behavior: async () => ({ status: 'ok', actionId: 'a', data: { returned } }),
      });

      expect(sinks).toContain(
        inspect(returned, { depth: null, breakLength: Infinity }).slice(1, -1)
      );
    });
  });
});
