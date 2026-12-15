/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { kibanaResponseFactory } from '@kbn/core/server';
import type { MockedVersionedRouter } from '@kbn/core-http-router-server-mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { httpServiceMock } from '@kbn/core/server/mocks';
import {
  API_VERSIONS,
  EVALS_EVALUATE_URL,
  EvaluateRequestBody,
  type EvaluateResponse,
} from '@kbn/evals-common';
import { encryptedSavedObjectsMock } from '@kbn/encrypted-saved-objects-plugin/server/mocks';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-mocks';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import { z } from '@kbn/zod/v4';
import { EVALS_API_PRIVILEGES } from '../../../common';
import { createEvaluatorRegistryMock } from '../../evaluators/registry.mock';
import type { EvaluatorDefinition, EvaluatorRegistry } from '../../evaluators/types';
import { awaitTraceReady, TraceReadinessError } from '../../evaluators/trace_readiness';
import type { EvidenceRound, InstrumentationProfile } from '../../evaluators/evidence/types';
import { withEvaluatorNameBaggage } from '../../evaluators/evaluator_tracing_context';
import { registerEvaluateRoute } from './evaluate';
import { EVALUATOR_CONCURRENCY } from '../../evaluation/execute_evaluators';
import {
  buildClaudeCodeApiResponseDoc,
  buildClaudeCodeToolSpanDoc,
  buildClaudeCodeUserPromptDoc,
  buildSearchMock,
  hasTermFilter,
  withHits,
} from './test_helpers';

jest.mock('../../evaluators/trace_readiness', () => ({
  ...jest.requireActual('../../evaluators/trace_readiness'),
  awaitTraceReady: jest.fn(),
}));
jest.mock('../../evaluators/evaluator_tracing_context', () => ({
  withEvaluatorNameBaggage: jest.fn((_: string, fn: () => unknown) => fn()),
}));
const awaitTraceReadyMock = awaitTraceReady as jest.MockedFunction<typeof awaitTraceReady>;
const withEvaluatorNameBaggageMock = withEvaluatorNameBaggage as jest.MockedFunction<
  typeof withEvaluatorNameBaggage
>;
const DEFAULT_ROUND = {
  input: { message: 'default input' },
  response: { message: 'default response' },
  steps: [],
};
const buildReadyResult = (
  round: EvidenceRound,
  profile: InstrumentationProfile = 'elastic-inference'
): Awaited<ReturnType<typeof awaitTraceReady>> => ({
  round,
  profile,
  readiness: 'complete',
  evidence: {
    user_query: { status: round.input.message ? 'found' : 'not_found' },
    agent_response: { status: round.response.message ? 'found' : 'not_found' },
    tool_calls: { status: round.steps.length ? 'found' : 'not_found' },
  },
});
const CLAUDE_TRACE_ID = '0af7651916cd43dd8448eb211c8031ab';

describe('POST /internal/evals/_evaluate', () => {
  const buildEvaluator = ({
    name = 'groundedness',
    version = '1.0.0',
    kind = 'llm',
    direction = 'maximize',
    evaluate = jest.fn().mockResolvedValue({
      scores: [{ name: 'groundedness', score: 1, label: 'GROUNDED' }],
    }),
  }: Partial<EvaluatorDefinition> & Pick<EvaluatorDefinition, 'name'>): EvaluatorDefinition => ({
    name,
    version,
    kind,
    origin: 'built_in',
    description: `${name} evaluator`,
    direction,
    evaluate,
  });

  const buildEvaluatorRegistry = (definitions: EvaluatorDefinition[] = []): EvaluatorRegistry =>
    createEvaluatorRegistryMock(definitions);

  const buildContext = (
    searchMock: jest.Mock = jest.fn().mockResolvedValue({
      hits: {
        hits: [],
      },
    })
  ) =>
    ({
      core: Promise.resolve({
        elasticsearch: {
          client: {
            asInternalUser: {
              search: searchMock,
            },
          },
        },
      }),
    }) as const;

  const setup = ({
    evaluatorRegistry,
    inferenceStart,
    spaceId,
  }: {
    evaluatorRegistry?: EvaluatorRegistry;
    inferenceStart?: InferenceServerStart;
    spaceId?: string;
  } = {}) => {
    const router = httpServiceMock.createRouter();
    const logger = loggingSystemMock.createLogger();
    const getSpaceId = spaceId ? jest.fn().mockResolvedValue(spaceId) : undefined;
    const versionedRouter = router.versioned as MockedVersionedRouter;

    registerEvaluateRoute({
      router,
      logger,
      canEncrypt: false,
      evaluatorRegistry: evaluatorRegistry ?? buildEvaluatorRegistry(),
      getInferenceStart: async () =>
        inferenceStart ??
        ({
          getClient: jest.fn(),
        } as unknown as InferenceServerStart),
      getEncryptedSavedObjectsStart: async () => encryptedSavedObjectsMock.createStart(),
      getInternalRemoteConfigsSoClient: async () => savedObjectsClientMock.create(),
      getSpaceId,
    });

    const route = versionedRouter.getRoute('post', EVALS_EVALUATE_URL);
    const routeConfig = versionedRouter.post.mock.calls[0][0];
    const { handler } = route.versions[API_VERSIONS.internal.v1];

    return { handler, routeConfig, logger, getSpaceId };
  };

  beforeEach(() => {
    awaitTraceReadyMock.mockResolvedValue(buildReadyResult(DEFAULT_ROUND));
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('registers manage privilege authz requirement', () => {
    const { routeConfig } = setup();

    expect(routeConfig.security).toEqual({
      authz: { requiredPrivileges: [EVALS_API_PRIVILEGES.manage] },
    });
  });

  it('resolves evaluators from the active space', async () => {
    const latency = buildEvaluator({ name: 'latency', kind: 'code' });
    const evaluatorRegistry = buildEvaluatorRegistry([latency]);
    const asScoped = jest.spyOn(evaluatorRegistry, 'asScoped');
    const { handler, getSpaceId } = setup({
      evaluatorRegistry,
      spaceId: 'marketing',
    });
    const request = {
      body: {
        subject: { traces: [{ trace_id: CLAUDE_TRACE_ID }] },
        evaluators: [{ name: 'latency' }],
      },
    } as unknown as Parameters<typeof handler>[1];

    const response = await handler(
      buildContext() as unknown as Parameters<typeof handler>[0],
      request,
      kibanaResponseFactory
    );

    expect(response.status).toBe(200);
    expect(getSpaceId).toHaveBeenCalledWith(request);
    expect(asScoped).toHaveBeenCalledWith({ spaceId: 'marketing' });
  });

  it('runs evaluators with bounded concurrency, in input order, isolating failures', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const buildTimedEvaluator = (name: string, fail = false) =>
      buildEvaluator({
        name,
        kind: 'code',
        evaluate: jest.fn(async () => {
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          await new Promise((resolve) => setTimeout(resolve, 5));
          inFlight -= 1;
          if (fail) {
            throw new Error(`${name} exploded`);
          }
          return { scores: [{ name, score: 1 }] };
        }),
      });
    const names = ['e1', 'e2', 'e3', 'e4', 'e5', 'e6'];
    const definitions = names.map((name) => buildTimedEvaluator(name, name === 'e2'));
    const { handler } = setup({ evaluatorRegistry: buildEvaluatorRegistry(definitions) });

    const response = await handler(
      buildContext() as unknown as Parameters<typeof handler>[0],
      {
        body: {
          subject: { traces: [{ trace_id: CLAUDE_TRACE_ID }] },
          evaluators: names.map((name) => ({ name })),
        },
      } as unknown as Parameters<typeof handler>[1],
      kibanaResponseFactory
    );

    expect(response.status).toBe(200);
    expect(maxInFlight).toBe(EVALUATOR_CONCURRENCY);
    const results = response.payload.results as EvaluateResponse['results'];
    expect(results.map(({ evaluator }) => evaluator.name)).toEqual(names);
    expect(results.map(({ status }) => status)).toEqual(['ok', 'error', 'ok', 'ok', 'ok', 'ok']);
    expect(results[1].error?.message).toBe('e2 exploded');
  });

  it('returns two ok results, reuses one trace accessor, and binds each evaluator its own inference client', async () => {
    const round = {
      input: { message: 'What is the payment status?' },
      response: { message: 'Payment service is healthy.' },
      steps: [
        {
          tool_call_id: 'call-1',
          tool_id: 'health_check',
          arguments: { service: 'payments' },
          result: { status: 'healthy' },
        },
      ],
    };
    awaitTraceReadyMock.mockResolvedValueOnce(buildReadyResult(round));
    const firstEvaluate = jest.fn().mockResolvedValue({
      scores: [{ name: 'groundedness', score: 0.9, label: 'GROUNDED' }],
    });
    const secondEvaluate = jest.fn().mockResolvedValue({
      scores: [{ name: 'correctness', score: 0.8, label: 'FACTUAL' }],
    });
    const groundedness = buildEvaluator({
      name: 'groundedness',
      kind: 'llm',
      evaluate: firstEvaluate,
    });
    const correctness = buildEvaluator({
      name: 'correctness',
      kind: 'llm',
      evaluate: secondEvaluate,
    });
    const getClient = jest.fn().mockReturnValue({ prompt: jest.fn() });
    const searchMock = jest
      .fn()
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _source: {
                '@timestamp': '2026-07-10T09:00:00.000Z',
                'attributes.content': 'What is the payment status?',
              },
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _source: {
                '@timestamp': '2026-07-10T09:00:01.000Z',
                'attributes.message.content': 'Payment service is healthy.',
              },
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _source: {
                '@timestamp': '2026-07-10T09:00:00.500Z',
                'attributes.gen_ai.tool.call.id': 'call-1',
                'attributes.gen_ai.tool.name': 'health_check',
                'attributes.gen_ai.tool.call.arguments': '{"service":"payments"}',
                'attributes.gen_ai.tool.call.result': '{"status":"healthy"}',
              },
            },
          ],
        },
      });
    const { handler, logger } = setup({
      evaluatorRegistry: buildEvaluatorRegistry([groundedness, correctness]),
      inferenceStart: { getClient } as unknown as InferenceServerStart,
    });

    const response = await handler(
      buildContext(searchMock) as unknown as Parameters<typeof handler>[0],
      {
        body: {
          subject: {
            mode: 'single-turn',
            traces: [
              { trace_id: '0af7651916cd43dd8448eb211c80319c', reference_data: { expected: 'ok' } },
            ],
          },
          evaluators: [
            { name: 'groundedness', connector_id: 'connector-123' },
            { name: 'correctness', connector_id: 'connector-123' },
          ],
        },
      } as unknown as Parameters<typeof handler>[1],
      kibanaResponseFactory
    );

    expect(response.status).toBe(200);
    expect(response.payload.results).toHaveLength(2);
    expect(response.payload.results).toEqual([
      expect.objectContaining({
        evaluator: expect.objectContaining({ name: 'groundedness' }),
        status: 'ok',
      }),
      expect.objectContaining({
        evaluator: expect.objectContaining({ name: 'correctness' }),
        status: 'ok',
      }),
    ]);
    // One client per evaluator, so each counts only its own model calls.
    expect(getClient).toHaveBeenCalledTimes(2);
    expect(getClient).toHaveBeenCalledWith({
      request: expect.any(Object),
      bindTo: { connectorId: 'connector-123' },
      callbacks: expect.any(Object),
    });
    expect(firstEvaluate).toHaveBeenCalledWith(
      expect.objectContaining({
        trace: expect.objectContaining({ traceId: '0af7651916cd43dd8448eb211c80319c' }),
        round,
        referenceData: { expected: 'ok' },
        inferenceClient: expect.any(Object),
        log: logger,
      })
    );
    expect(secondEvaluate).toHaveBeenCalledWith(
      expect.objectContaining({
        trace: firstEvaluate.mock.calls[0][0].trace,
        round: firstEvaluate.mock.calls[0][0].round,
        referenceData: { expected: 'ok' },
        inferenceClient: expect.any(Object),
        log: logger,
      })
    );
    expect(withEvaluatorNameBaggageMock).toHaveBeenNthCalledWith(
      1,
      'groundedness',
      expect.any(Function)
    );
    expect(withEvaluatorNameBaggageMock).toHaveBeenNthCalledWith(
      2,
      'correctness',
      expect.any(Function)
    );
  });

  it('uses otel-genai-attributes mapping when requested', async () => {
    const round = {
      input: { message: 'How many failed payments?' },
      response: { message: 'There were 12 failed payments today.' },
      steps: [],
    };
    awaitTraceReadyMock.mockResolvedValueOnce(buildReadyResult(round, 'otel-genai-attributes'));
    const evaluate = jest.fn().mockResolvedValue({
      scores: [{ name: 'latency', score: 42 }],
    });
    const searchMock = jest
      .fn()
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _source: {
                '@timestamp': '2026-07-10T09:00:00.000Z',
                'attributes.gen_ai.input.messages': JSON.stringify([
                  { role: 'system', parts: [{ type: 'text', content: 'system context' }] },
                  { role: 'user', parts: [{ type: 'text', content: 'How many failed payments?' }] },
                ]),
              },
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _source: {
                '@timestamp': '2026-07-10T09:00:01.000Z',
                'attributes.gen_ai.output.messages': [
                  {
                    role: 'assistant',
                    parts: [{ type: 'text', content: 'There were 12 failed payments today.' }],
                  },
                ],
              },
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        hits: {
          hits: [],
        },
      });
    const { handler, logger } = setup({
      evaluatorRegistry: buildEvaluatorRegistry([
        buildEvaluator({
          name: 'latency',
          kind: 'code',
          evaluate,
        }),
      ]),
    });

    const response = await handler(
      buildContext(searchMock) as unknown as Parameters<typeof handler>[0],
      {
        body: {
          subject: {
            traces: [{ trace_id: '0af7651916cd43dd8448eb211c80319c' }],
            instrumentation: { profile: 'otel-genai-attributes' },
          },
          evaluators: [{ name: 'latency' }],
        },
      } as unknown as Parameters<typeof handler>[1],
      kibanaResponseFactory
    );

    expect(response.status).toBe(200);
    expect(evaluate).toHaveBeenCalledWith(
      expect.objectContaining({
        round,
      })
    );
    expect(awaitTraceReadyMock).toHaveBeenCalledWith(
      expect.objectContaining({ traceId: '0af7651916cd43dd8448eb211c80319c' }),
      { mode: 'complete', profile: 'otel-genai-attributes' },
      logger
    );
  });

  it('normalizes claude-code evidence through the real readiness path', async () => {
    const actualTraceReadiness = jest.requireActual(
      '../../evaluators/trace_readiness'
    ) as typeof import('../../evaluators/trace_readiness');
    awaitTraceReadyMock.mockImplementation((traceAccessor, request, log) =>
      actualTraceReadiness.awaitTraceReady(traceAccessor, request, log, {
        retries: 2,
        minTimeout: 1,
        maxTimeout: 1,
        factor: 1,
        stabilityWindowMs: 0,
      })
    );

    const evaluate = jest.fn().mockResolvedValue({
      scores: [{ name: 'groundedness', score: 0.95, label: 'GROUNDED' }],
    });
    const searchMock = buildSearchMock(async ({ index, filters }) => {
      if (index === 'logs-*' && hasTermFilter(filters, 'event_name', 'user_prompt')) {
        return withHits([
          buildClaudeCodeUserPromptDoc({
            timestamp: '2026-07-10T11:00:00.000Z',
            prompt: 'Find payment failures from the last hour.',
          }),
        ]);
      }
      if (index === 'logs-*' && hasTermFilter(filters, 'event_name', 'api_response_body')) {
        return withHits([
          buildClaudeCodeApiResponseDoc({
            timestamp: '2026-07-10T11:00:01.000Z',
            content: [{ type: 'text', text: 'I found 12 payment failures in the last hour.' }],
          }),
        ]);
      }
      if (index === 'traces-*' && hasTermFilter(filters, 'span.name', 'claude_code.tool')) {
        return withHits([
          buildClaudeCodeToolSpanDoc({
            timestamp: '2026-07-10T11:00:00.500Z',
            toolName: 'search_payments',
            toolInput: '[TOOL INPUT: search_payments]\n{"window":"1h"}',
            newContext: '[TOOL RESULT: search_payments]\n{"count":12}',
          }),
        ]);
      }
      return withHits([{ '@timestamp': '2026-07-10T11:00:00.000Z' }]);
    });
    const { handler } = setup({
      evaluatorRegistry: buildEvaluatorRegistry([
        buildEvaluator({
          name: 'groundedness',
          kind: 'code',
          evaluate,
        }),
      ]),
    });

    const response = await handler(
      buildContext(searchMock) as unknown as Parameters<typeof handler>[0],
      {
        body: {
          subject: {
            traces: [{ trace_id: CLAUDE_TRACE_ID }],
            instrumentation: { profile: 'claude-code' },
          },
          evaluators: [{ name: 'groundedness' }],
        },
      } as unknown as Parameters<typeof handler>[1],
      kibanaResponseFactory
    );

    expect(response.status).toBe(200);
    expect(evaluate).toHaveBeenCalledWith(
      expect.objectContaining({
        round: {
          input: { message: 'Find payment failures from the last hour.' },
          response: { message: 'I found 12 payment failures in the last hour.' },
          steps: [
            {
              tool_id: 'search_payments',
              arguments: { window: '1h' },
              result: { count: 12 },
            },
          ],
        },
      })
    );
  });

  it('rejects unknown instrumentation profiles at request validation', () => {
    const result = EvaluateRequestBody.safeParse({
      subject: {
        traces: [{ trace_id: '0af7651916cd43dd8448eb211c80319c' }],
        instrumentation: { profile: 'unknown-profile' },
      },
      evaluators: [{ name: 'latency' }],
    });

    expect(result.success).toBe(false);
  });

  it('returns evidence_unmet without inference calls when evaluator evidence requirements fail', async () => {
    awaitTraceReadyMock.mockResolvedValueOnce(
      buildReadyResult({
        input: { message: 'What is the payment status?' },
        response: { message: '' },
        steps: [],
      })
    );
    const groundednessEvaluate = jest.fn().mockResolvedValue({
      scores: [{ name: 'groundedness', score: 1, label: 'GROUNDED' }],
    });
    const latencyEvaluate = jest.fn().mockResolvedValue({
      scores: [{ name: 'latency', score: 42 }],
    });
    const getClient = jest.fn().mockReturnValue({ prompt: jest.fn() });
    const searchMock = jest
      .fn()
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _source: {
                '@timestamp': '2026-07-10T09:00:00.000Z',
                'attributes.content': 'What is the payment status?',
              },
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        hits: {
          hits: [],
        },
      })
      .mockResolvedValueOnce({
        hits: {
          hits: [],
        },
      });
    const { handler } = setup({
      evaluatorRegistry: buildEvaluatorRegistry([
        {
          ...buildEvaluator({
            name: 'groundedness',
            kind: 'llm',
            evaluate: groundednessEvaluate,
          }),
          evidenceSchema: z.object({
            input: z.object({ message: z.string().trim().min(1) }),
            response: z.object({ message: z.string().trim().min(1) }),
            steps: z.array(z.object({}).catchall(z.unknown())),
          }),
        },
        buildEvaluator({ name: 'latency', kind: 'code', evaluate: latencyEvaluate }),
      ]),
      inferenceStart: { getClient } as unknown as InferenceServerStart,
    });

    const response = await handler(
      buildContext(searchMock) as unknown as Parameters<typeof handler>[0],
      {
        body: {
          subject: {
            traces: [{ trace_id: '0af7651916cd43dd8448eb211c80319c' }],
          },
          evaluators: [
            { name: 'groundedness', connector_id: 'connector-123' },
            { name: 'latency' },
          ],
        },
      } as unknown as Parameters<typeof handler>[1],
      kibanaResponseFactory
    );

    expect(response.status).toBe(200);
    expect(response.payload.results).toEqual([
      expect.objectContaining({
        status: 'error',
        evaluator: expect.objectContaining({ name: 'groundedness' }),
        error: expect.objectContaining({
          code: 'evidence_unmet',
        }),
      }),
      expect.objectContaining({
        status: 'ok',
        evaluator: expect.objectContaining({ name: 'latency' }),
      }),
    ]);
    expect(response.payload.results[0].error.message).toContain('response.message');
    expect(getClient).not.toHaveBeenCalled();
    expect(groundednessEvaluate).not.toHaveBeenCalled();
    expect(latencyEvaluate).toHaveBeenCalledTimes(1);
  });

  it('returns 200 for metrics-only evaluators when response evidence is missing', async () => {
    awaitTraceReadyMock.mockResolvedValueOnce(
      buildReadyResult({
        input: { message: 'What is the payment status?' },
        response: { message: '' },
        steps: [],
      })
    );
    const latencyEvaluate = jest.fn().mockResolvedValue({
      scores: [{ name: 'latency', score: 42 }],
    });
    const { handler } = setup({
      evaluatorRegistry: buildEvaluatorRegistry([
        buildEvaluator({ name: 'latency', kind: 'code', evaluate: latencyEvaluate }),
      ]),
    });

    const response = await handler(
      buildContext() as unknown as Parameters<typeof handler>[0],
      {
        body: {
          subject: {
            traces: [{ trace_id: '0af7651916cd43dd8448eb211c80319c' }],
          },
          evaluators: [{ name: 'latency' }],
        },
      } as unknown as Parameters<typeof handler>[1],
      kibanaResponseFactory
    );

    expect(response.status).toBe(200);
    expect(response.payload.results).toEqual([
      expect.objectContaining({
        status: 'ok',
        evaluator: expect.objectContaining({ name: 'latency' }),
        scores: [{ name: 'latency', score: 42 }],
      }),
    ]);
    expect(latencyEvaluate).toHaveBeenCalledTimes(1);
  });

  it('returns 400 for unknown evaluator names', async () => {
    const { handler } = setup({
      evaluatorRegistry: buildEvaluatorRegistry(),
    });

    const response = await handler(
      buildContext() as unknown as Parameters<typeof handler>[0],
      {
        body: {
          subject: { traces: [{ trace_id: 'trace-1' }] },
          evaluators: [{ name: 'missing' }],
        },
      } as unknown as Parameters<typeof handler>[1],
      kibanaResponseFactory
    );

    expect(response.status).toBe(400);
    expect(response.payload).toEqual({ message: 'Evaluator not found: missing' });
  });

  it('returns 400 when one evaluator is listed twice, whatever judges it was given', async () => {
    const groundedness = buildEvaluator({ name: 'groundedness', kind: 'llm' });
    const { handler } = setup({
      evaluatorRegistry: buildEvaluatorRegistry([groundedness]),
    });

    const response = await handler(
      buildContext() as unknown as Parameters<typeof handler>[0],
      {
        body: {
          subject: { traces: [{ trace_id: 'trace-1' }] },
          evaluators: [
            { name: 'groundedness', connector_id: 'connector-1' },
            { name: 'groundedness', connector_id: 'connector-2' },
          ],
        },
      } as unknown as Parameters<typeof handler>[1],
      kibanaResponseFactory
    );

    // Both scores would be stored under the same evaluator name, so the second judge's would
    // be dropped as a conflict and the caller would still be told the run succeeded.
    expect(response.status).toBe(400);
    expect(response.payload).toEqual({
      message:
        'Evaluators must have distinct names, but these are listed more than once: groundedness. ' +
        'Scores are stored per evaluator name, so only one score per name would be kept.',
    });
    expect(groundedness.evaluate).not.toHaveBeenCalled();
  });

  it('returns 400 for pinned version misses', async () => {
    const { handler } = setup({
      evaluatorRegistry: buildEvaluatorRegistry([buildEvaluator({ name: 'groundedness' })]),
    });

    const response = await handler(
      buildContext() as unknown as Parameters<typeof handler>[0],
      {
        body: {
          subject: { traces: [{ trace_id: 'trace-1' }] },
          evaluators: [{ name: 'groundedness', version: '9.9.9' }],
        },
      } as unknown as Parameters<typeof handler>[1],
      kibanaResponseFactory
    );

    expect(response.status).toBe(400);
    expect(response.payload).toEqual({ message: 'Evaluator not found: groundedness@9.9.9' });
  });

  it('returns 400 when connector_id is missing for llm evaluators', async () => {
    const groundedness = buildEvaluator({ name: 'groundedness', kind: 'llm' });
    const { handler } = setup({
      evaluatorRegistry: buildEvaluatorRegistry([groundedness]),
    });

    const response = await handler(
      buildContext() as unknown as Parameters<typeof handler>[0],
      {
        body: {
          subject: { traces: [{ trace_id: 'trace-1' }] },
          evaluators: [{ name: 'groundedness' }],
        },
      } as unknown as Parameters<typeof handler>[1],
      kibanaResponseFactory
    );

    expect(response.status).toBe(400);
    expect(response.payload).toEqual({
      message: 'connector_id is required for llm evaluator "groundedness"',
    });
  });

  it('returns 400 when required reference_data fields are missing', async () => {
    const correctness: EvaluatorDefinition = {
      ...buildEvaluator({ name: 'correctness', kind: 'llm' }),
      referenceDataSchema: z.object({
        expected: z.string().trim().min(1),
      }),
    };
    const { handler } = setup({
      evaluatorRegistry: buildEvaluatorRegistry([correctness]),
      inferenceStart: {
        getClient: jest.fn().mockReturnValue({ prompt: jest.fn() }),
      } as unknown as InferenceServerStart,
    });

    const response = await handler(
      buildContext() as unknown as Parameters<typeof handler>[0],
      {
        body: {
          subject: {
            traces: [{ trace_id: '0af7651916cd43dd8448eb211c80319c' }],
          },
          evaluators: [{ name: 'correctness', connector_id: 'connector-1' }],
        },
      } as unknown as Parameters<typeof handler>[1],
      kibanaResponseFactory
    );

    expect(response.status).toBe(400);
    expect(response.payload.message).toContain(
      'Invalid reference_data for evaluator "correctness"'
    );
  });

  it('validates combined reference_data for multiple evaluators with disjoint schemas', async () => {
    const evaluatorA: EvaluatorDefinition = {
      ...buildEvaluator({ name: 'evaluator_a', kind: 'llm' }),
      referenceDataSchema: z.object({ expected: z.string().min(1) }),
    };
    const evaluatorB: EvaluatorDefinition = {
      ...buildEvaluator({ name: 'evaluator_b', kind: 'llm' }),
      referenceDataSchema: z.object({ context: z.string().min(1) }),
    };
    const { handler } = setup({
      evaluatorRegistry: buildEvaluatorRegistry([evaluatorA, evaluatorB]),
      inferenceStart: {
        getClient: jest.fn().mockReturnValue({ prompt: jest.fn() }),
      } as unknown as InferenceServerStart,
    });

    const response = await handler(
      buildContext() as unknown as Parameters<typeof handler>[0],
      {
        body: {
          subject: {
            traces: [
              {
                trace_id: '0af7651916cd43dd8448eb211c80319c',
                reference_data: { expected: 'answer', context: 'some context' },
              },
            ],
          },
          evaluators: [
            { name: 'evaluator_a', connector_id: 'connector-1' },
            { name: 'evaluator_b', connector_id: 'connector-1' },
          ],
        },
      } as unknown as Parameters<typeof handler>[1],
      kibanaResponseFactory
    );

    expect(response.status).toBe(200);
    expect(evaluatorA.evaluate).toHaveBeenCalledWith(
      expect.objectContaining({ referenceData: { expected: 'answer' } })
    );
    expect(evaluatorB.evaluate).toHaveBeenCalledWith(
      expect.objectContaining({ referenceData: { context: 'some context' } })
    );
  });

  describe('multi-turn subjects', () => {
    const TRACE = {
      t1: '1af7651916cd43dd8448eb211c80319c',
      t2a: '2af7651916cd43dd8448eb211c80319c',
      t2b: '3af7651916cd43dd8448eb211c80319c',
      t3: '4af7651916cd43dd8448eb211c80319c',
    };
    const ROUNDS: Record<string, EvidenceRound> = {
      [TRACE.t1]: { input: { message: 'q1' }, response: { message: 'a1' }, steps: [] },
      [TRACE.t2a]: {
        input: { message: 'q2' },
        response: { message: '' },
        steps: [{ tool_id: 'x' }],
      },
      [TRACE.t2b]: { input: { message: '' }, response: { message: 'a2' }, steps: [] },
      [TRACE.t3]: { input: { message: 'q3' }, response: { message: 'a3' }, steps: [] },
    };
    const subject = {
      mode: 'multi-turn',
      turns: [
        { turn_id: 't1', conversation_id: 'default', trace_ids: [TRACE.t1] },
        {
          turn_id: 't2',
          conversation_id: 'default',
          trace_ids: [TRACE.t2a, TRACE.t2b],
          reference_data: { expected: 'turn two' },
        },
        {
          turn_id: 't3',
          conversation_id: 'default',
          trace_ids: [TRACE.t3],
          reference_data: { expected: 'turn three' },
        },
      ],
      reference_data: { expected: 'whole conversation' },
    };

    const run = async (
      definitions: EvaluatorDefinition[],
      body: Record<string, unknown>
    ): Promise<{ status: number; results: EvaluateResponse['results'] }> => {
      const { handler } = setup({ evaluatorRegistry: buildEvaluatorRegistry(definitions) });
      const response = await handler(
        buildContext() as unknown as Parameters<typeof handler>[0],
        { body } as unknown as Parameters<typeof handler>[1],
        kibanaResponseFactory
      );
      return {
        status: response.status,
        results: (response.payload as EvaluateResponse)?.results,
      };
    };

    beforeEach(() => {
      awaitTraceReadyMock.mockImplementation(async (accessor) =>
        buildReadyResult(ROUNDS[(accessor as { traceId: string }).traceId])
      );
    });

    it('refuses multi-turn subjects that send traces at the request boundary', () => {
      expect(
        EvaluateRequestBody.safeParse({
          subject: { mode: 'multi-turn', traces: [{ trace_id: TRACE.t1 }] },
          evaluators: [{ name: 'groundedness' }],
        }).success
      ).toBe(false);
    });

    it('grades the final turn by default with its expected answer and earlier turns', async () => {
      const evaluate = jest.fn().mockResolvedValue({ scores: [{ name: 'judge', score: 1 }] });

      const { status, results } = await run(
        [buildEvaluator({ name: 'judge', kind: 'code', evaluate })],
        { subject, evaluators: [{ name: 'judge' }] }
      );

      expect(status).toBe(200);
      expect(evaluate).toHaveBeenCalledTimes(1);
      expect(evaluate.mock.calls[0][0]).toMatchObject({
        round: ROUNDS[TRACE.t3],
        referenceData: { expected: 'turn three' },
        conversation: [
          ROUNDS[TRACE.t1],
          expect.objectContaining({ input: { message: 'q2' } }),
          ROUNDS[TRACE.t3],
        ],
      });
      expect(results[0]).toMatchObject({
        status: 'ok',
        scores: [{ name: 'judge', score: 1 }],
        scope: { scope: 'final_turn', name: 'judge' },
      });
      expect(results[0].turns).toBeUndefined();
    });

    it('grades each turn and combines the scores under a derived name', async () => {
      const scoresByQuestion: Record<string, number> = { q1: 1, q2: 0.5, q3: 0 };
      const evaluate = jest.fn(async ({ round }) => ({
        scores: [{ name: 'judge', score: scoresByQuestion[round.input.message] }],
      }));

      const { results } = await run([buildEvaluator({ name: 'judge', kind: 'code', evaluate })], {
        subject: { ...subject, scope: { scope: 'turn', combine: 'min' } },
        evaluators: [{ name: 'judge' }],
      });

      expect(evaluate.mock.calls.map(([{ round }]) => round)).toEqual([
        ROUNDS[TRACE.t1],
        { input: { message: 'q2' }, response: { message: 'a2' }, steps: [{ tool_id: 'x' }] },
        ROUNDS[TRACE.t3],
      ]);
      expect(results[0]).toMatchObject({
        status: 'ok',
        scope: { scope: 'turn', combine: 'min', name: 'judge (per turn, lowest)' },
        scores: [{ name: 'judge', score: 0 }],
        turns: [
          { turn_id: 't1', turn_index: 0, status: 'ok', scores: [{ name: 'judge', score: 1 }] },
          { turn_id: 't2', turn_index: 1, status: 'ok', scores: [{ name: 'judge', score: 0.5 }] },
          { turn_id: 't3', turn_index: 2, status: 'ok', scores: [{ name: 'judge', score: 0 }] },
        ],
      });
    });

    it('sums trace metrics over every trace of every turn and keeps the name', async () => {
      const latencyByTrace: Record<string, number> = {
        [TRACE.t1]: 1,
        [TRACE.t2a]: 2,
        [TRACE.t2b]: 3,
        [TRACE.t3]: 4,
      };
      const evaluate = jest.fn(async ({ trace }) => ({
        scores: [{ name: 'latency', score: latencyByTrace[trace.traceId] }],
      }));

      const { results } = await run(
        [
          {
            ...buildEvaluator({ name: 'latency', kind: 'code', evaluate }),
            defaultScope: 'summed',
          },
        ],
        { subject, evaluators: [{ name: 'latency' }] }
      );

      expect(evaluate).toHaveBeenCalledTimes(4);
      expect(results[0]).toMatchObject({
        scope: { scope: 'summed', combine: 'sum', name: 'latency' },
        scores: [{ name: 'latency', score: 10 }],
      });
      expect(results[0].turns?.map(({ scores }) => scores?.[0].score)).toEqual([1, 5, 4]);
    });

    it('grades the whole conversation once with every turn', async () => {
      const evaluate = jest.fn().mockResolvedValue({ scores: [{ name: 'judge', score: 1 }] });

      const { results } = await run([buildEvaluator({ name: 'judge', kind: 'code', evaluate })], {
        subject: { ...subject, scope: { scope: 'conversation' } },
        evaluators: [{ name: 'judge' }],
      });

      expect(evaluate).toHaveBeenCalledTimes(1);
      expect(evaluate.mock.calls[0][0].conversation).toHaveLength(3);
      expect(evaluate.mock.calls[0][0].referenceData).toEqual({ expected: 'whole conversation' });
      expect(results[0].scope).toEqual({ scope: 'conversation', name: 'judge (conversation)' });
    });

    it('does not grade the final turn or conversation of a failed run, but still sums', async () => {
      const failedSubject = {
        ...subject,
        transcript: {
          conversations: [
            {
              id: 'default',
              turns: subject.turns.map(({ turn_id: id, trace_ids: traceIds }, index) => ({
                id,
                index,
                conversation_id: 'default',
                message: `q${index + 1}`,
                trace_ids: traceIds,
                status: 'completed',
              })),
            },
          ],
          failure: { phase: 'next_message', message: 'policy threw' },
        },
      };
      const judge = jest.fn().mockResolvedValue({ scores: [{ name: 'judge', score: 1 }] });
      const latency = jest.fn().mockResolvedValue({ scores: [{ name: 'latency', score: 1 }] });
      const definitions = [
        buildEvaluator({ name: 'judge', kind: 'code', evaluate: judge }),
        {
          ...buildEvaluator({ name: 'latency', kind: 'code', evaluate: latency }),
          defaultScope: 'summed',
        },
      ] as EvaluatorDefinition[];

      const [finalTurn, conversation, summed] = await Promise.all([
        run(definitions, { subject: failedSubject, evaluators: [{ name: 'judge' }] }),
        run(definitions, {
          subject: { ...failedSubject, scope: { scope: 'conversation' } },
          evaluators: [{ name: 'judge' }],
        }),
        run(definitions, { subject: failedSubject, evaluators: [{ name: 'latency' }] }),
      ]);

      expect(judge).not.toHaveBeenCalled();
      for (const { status, results } of [finalTurn, conversation]) {
        expect(status).toBe(200);
        expect(results[0]).toMatchObject({
          status: 'error',
          error: {
            code: 'evidence_unmet',
            message: 'The run failed during next_message before its final turn completed',
          },
        });
      }
      expect(summed.results[0]).toMatchObject({ status: 'ok', scores: [{ score: 4 }] });
    });

    it('reports turns whose reference data does not match as errors', async () => {
      const evaluate = jest.fn().mockResolvedValue({ scores: [{ name: 'judge', score: 1 }] });
      const definition = {
        ...buildEvaluator({ name: 'judge', kind: 'code', evaluate }),
        referenceDataSchema: z.object({ expected: z.string() }),
      };

      const { results } = await run([definition], {
        subject: { ...subject, scope: { scope: 'turn' } },
        evaluators: [{ name: 'judge' }],
      });

      expect(results[0].status).toBe('ok');
      expect(results[0].turns?.[0]).toMatchObject({
        turn_id: 't1',
        status: 'error',
        error: { code: 'reference_data_invalid' },
      });
      expect(results[0].scores?.[0].score).toBe(1);
      expect(evaluate).toHaveBeenCalledTimes(2);
    });

    it('reports a turn whose trace is not ready without failing the others', async () => {
      awaitTraceReadyMock.mockImplementation(async (accessor) => {
        const { traceId } = accessor as { traceId: string };
        if (traceId === TRACE.t1) throw new TraceReadinessError('not ready', 'not_ready');
        return buildReadyResult(ROUNDS[traceId]);
      });
      const evaluate = jest.fn().mockResolvedValue({ scores: [{ name: 'judge', score: 1 }] });

      const { results } = await run([buildEvaluator({ name: 'judge', kind: 'code', evaluate })], {
        subject: { ...subject, scope: { scope: 'turn' } },
        evaluators: [{ name: 'judge' }],
      });

      expect(results[0].turns?.map(({ status }) => status)).toEqual(['error', 'ok', 'ok']);
      expect(results[0].turns?.[0].error?.code).toBe('trace_not_ready');
    });

    it('returns 400 for invalid trace ids', async () => {
      const { status } = await run([buildEvaluator({ name: 'judge', kind: 'code' })], {
        subject: {
          mode: 'multi-turn',
          turns: [{ turn_id: 't1', conversation_id: 'default', trace_ids: ['nope'] }],
        },
        evaluators: [{ name: 'judge' }],
      });

      expect(status).toBe(400);
    });
  });

  it('refuses more than one trace at the request boundary', () => {
    // The handler does not re-check this: the schema is what keeps a second trace from
    // being silently ignored, so that is where it is asserted.
    expect(
      EvaluateRequestBody.safeParse({
        subject: {
          mode: 'single-turn',
          traces: [{ trace_id: 'trace-1' }, { trace_id: 'trace-2' }],
        },
        evaluators: [{ name: 'groundedness', connector_id: 'connector-1' }],
      }).success
    ).toBe(false);
  });

  it('returns 400 for an invalid trace_id', async () => {
    const { handler } = setup({
      evaluatorRegistry: buildEvaluatorRegistry([buildEvaluator({ name: 'groundedness' })]),
      inferenceStart: {
        getClient: jest.fn().mockReturnValue({ prompt: jest.fn() }),
      } as unknown as InferenceServerStart,
    });

    const response = await handler(
      buildContext() as unknown as Parameters<typeof handler>[0],
      {
        body: {
          subject: { traces: [{ trace_id: 'x" OR true OR "' }] },
          evaluators: [{ name: 'groundedness', connector_id: 'connector-1' }],
        },
      } as unknown as Parameters<typeof handler>[1],
      kibanaResponseFactory
    );

    expect(response.status).toBe(400);
    expect(response.payload).toEqual({
      message: 'Invalid trace_id: must be a 32-character hex string',
    });
  });

  it('returns per-item runtime errors while keeping sibling evaluator results', async () => {
    const failingEvaluate = jest.fn().mockRejectedValue(new Error('failed badly'));
    const successfulEvaluate = jest.fn().mockResolvedValue({
      scores: [{ name: 'latency', score: 42 }],
    });
    const groundedness = buildEvaluator({
      name: 'groundedness',
      kind: 'llm',
      evaluate: failingEvaluate,
    });
    const latency = buildEvaluator({
      name: 'latency',
      kind: 'code',
      evaluate: successfulEvaluate,
    });

    const { handler } = setup({
      evaluatorRegistry: buildEvaluatorRegistry([groundedness, latency]),
      inferenceStart: {
        getClient: jest.fn().mockReturnValue({ prompt: jest.fn() }),
      } as unknown as InferenceServerStart,
    });

    const response = await handler(
      buildContext() as unknown as Parameters<typeof handler>[0],
      {
        body: {
          subject: { traces: [{ trace_id: '0af7651916cd43dd8448eb211c80319c' }] },
          evaluators: [{ name: 'groundedness', connector_id: 'connector-1' }, { name: 'latency' }],
        },
      } as unknown as Parameters<typeof handler>[1],
      kibanaResponseFactory
    );

    expect(response.status).toBe(200);
    expect(response.payload.results).toEqual([
      {
        status: 'error',
        // No `getConnectorById` on the mock, so the judge stays unattributed rather than
        // reporting the connector id as a model that never ran.
        evaluator: {
          name: 'groundedness',
          version: '1.0.0',
          kind: 'llm',
          direction: 'maximize',
        },
        error: { message: 'failed badly' },
      },
      expect.objectContaining({
        status: 'ok',
        evaluator: expect.objectContaining({ name: 'latency' }),
        scores: [{ name: 'latency', score: 42 }],
      }),
    ]);
  });

  it('reports the model resolved from each llm evaluator own connector, and none for code', async () => {
    const groundedness = buildEvaluator({ name: 'groundedness', kind: 'llm' });
    const correctness = buildEvaluator({
      name: 'correctness',
      kind: 'llm',
      evaluate: jest.fn().mockResolvedValue({ scores: [{ name: 'correctness', score: 1 }] }),
    });
    const latency = buildEvaluator({
      name: 'latency',
      kind: 'code',
      direction: 'minimize',
      evaluate: jest.fn().mockResolvedValue({ scores: [{ name: 'latency', score: 42 }] }),
    });
    const getConnectorById = jest.fn().mockImplementation(async (connectorId: string) => ({
      connectorId,
      name: connectorId,
      type: connectorId === 'openai-connector' ? '.gen-ai' : '.bedrock',
      config: {
        defaultModel: connectorId === 'openai-connector' ? 'gpt-4o' : 'claude-sonnet-4',
      },
    }));

    const { handler } = setup({
      evaluatorRegistry: buildEvaluatorRegistry([groundedness, correctness, latency]),
      inferenceStart: {
        getClient: jest.fn().mockReturnValue({ prompt: jest.fn() }),
        getConnectorById,
      } as unknown as InferenceServerStart,
    });

    const response = await handler(
      buildContext() as unknown as Parameters<typeof handler>[0],
      {
        body: {
          subject: { traces: [{ trace_id: '0af7651916cd43dd8448eb211c80319c' }] },
          evaluators: [
            { name: 'groundedness', connector_id: 'openai-connector' },
            { name: 'correctness', connector_id: 'bedrock-connector' },
            { name: 'latency' },
          ],
        },
      } as unknown as Parameters<typeof handler>[1],
      kibanaResponseFactory
    );

    expect(response.status).toBe(200);
    expect(
      response.payload.results.map(
        (result: EvaluateResponse['results'][number]) => result.evaluator
      )
    ).toEqual([
      {
        name: 'groundedness',
        version: '1.0.0',
        kind: 'llm',
        direction: 'maximize',
        model: { id: 'gpt-4o', family: 'GPT', provider: 'OpenAI' },
      },
      {
        name: 'correctness',
        version: '1.0.0',
        kind: 'llm',
        direction: 'maximize',
        model: { id: 'claude-sonnet-4', family: 'Claude', provider: 'Anthropic' },
      },
      { name: 'latency', version: '1.0.0', kind: 'code', direction: 'minimize' },
    ]);
  });

  it('reports evaluator.direction from the definition so ingest can persist polarity', async () => {
    const latency = buildEvaluator({
      name: 'latency',
      kind: 'code',
      direction: 'minimize',
      evaluate: jest.fn().mockResolvedValue({ scores: [{ name: 'latency', score: 42 }] }),
    });
    const groundedness = buildEvaluator({
      name: 'groundedness',
      kind: 'llm',
      direction: 'maximize',
    });

    const { handler } = setup({
      evaluatorRegistry: buildEvaluatorRegistry([latency, groundedness]),
      inferenceStart: {
        getClient: jest.fn().mockReturnValue({ prompt: jest.fn() }),
      } as unknown as InferenceServerStart,
    });

    const response = await handler(
      buildContext() as unknown as Parameters<typeof handler>[0],
      {
        body: {
          subject: { traces: [{ trace_id: '0af7651916cd43dd8448eb211c80319c' }] },
          evaluators: [{ name: 'latency' }, { name: 'groundedness', connector_id: 'connector-1' }],
        },
      } as unknown as Parameters<typeof handler>[1],
      kibanaResponseFactory
    );

    expect(response.status).toBe(200);
    expect(
      response.payload.results.map(
        (result: EvaluateResponse['results'][number]) => result.evaluator
      )
    ).toEqual([
      { name: 'latency', version: '1.0.0', kind: 'code', direction: 'minimize' },
      { name: 'groundedness', version: '1.0.0', kind: 'llm', direction: 'maximize' },
    ]);
  });

  it('resolves each connector once when several llm evaluators share it', async () => {
    const groundedness = buildEvaluator({ name: 'groundedness', kind: 'llm' });
    const correctness = buildEvaluator({
      name: 'correctness',
      kind: 'llm',
      evaluate: jest.fn().mockResolvedValue({ scores: [{ name: 'correctness', score: 1 }] }),
    });
    const getConnectorById = jest.fn().mockResolvedValue({
      connectorId: 'shared-connector',
      name: 'shared-connector',
      type: '.gen-ai',
      config: { defaultModel: 'gpt-4o' },
    });

    const { handler } = setup({
      evaluatorRegistry: buildEvaluatorRegistry([groundedness, correctness]),
      inferenceStart: {
        getClient: jest.fn().mockReturnValue({ prompt: jest.fn() }),
        getConnectorById,
      } as unknown as InferenceServerStart,
    });

    const response = await handler(
      buildContext() as unknown as Parameters<typeof handler>[0],
      {
        body: {
          subject: { traces: [{ trace_id: '0af7651916cd43dd8448eb211c80319c' }] },
          evaluators: [
            { name: 'groundedness', connector_id: 'shared-connector' },
            { name: 'correctness', connector_id: 'shared-connector' },
          ],
        },
      } as unknown as Parameters<typeof handler>[1],
      kibanaResponseFactory
    );

    expect(response.status).toBe(200);
    expect(getConnectorById).toHaveBeenCalledTimes(1);
    expect(
      response.payload.results.map(
        (result: EvaluateResponse['results'][number]) => result.evaluator.model
      )
    ).toEqual([
      { id: 'gpt-4o', family: 'GPT', provider: 'OpenAI' },
      { id: 'gpt-4o', family: 'GPT', provider: 'OpenAI' },
    ]);
  });

  it('passes through multi-score results unchanged within a single result item', async () => {
    const evaluate = jest.fn().mockResolvedValue({
      scores: [
        { name: 'factuality', score: 0.7, label: 'HIGH' },
        { name: 'relevance', score: 0.5, label: 'MEDIUM' },
        { name: 'sequence_accuracy', score: 0.4, label: 'LOW' },
      ],
    });
    const correctness = buildEvaluator({
      name: 'correctness',
      kind: 'llm',
      evaluate,
    });
    const { handler } = setup({
      evaluatorRegistry: buildEvaluatorRegistry([correctness]),
      inferenceStart: {
        getClient: jest.fn().mockReturnValue({ prompt: jest.fn() }),
      } as unknown as InferenceServerStart,
    });

    const response = await handler(
      buildContext() as unknown as Parameters<typeof handler>[0],
      {
        body: {
          subject: {
            traces: [
              {
                trace_id: '0af7651916cd43dd8448eb211c80319c',
                reference_data: { expected: 'answer' },
              },
            ],
          },
          evaluators: [{ name: 'correctness', connector_id: 'connector-1' }],
        },
      } as unknown as Parameters<typeof handler>[1],
      kibanaResponseFactory
    );

    expect(response.status).toBe(200);
    expect(response.payload.results).toEqual([
      expect.objectContaining({
        status: 'ok',
        evaluator: expect.objectContaining({ name: 'correctness' }),
        scores: [
          { name: 'factuality', score: 0.7, label: 'HIGH' },
          { name: 'relevance', score: 0.5, label: 'MEDIUM' },
          { name: 'sequence_accuracy', score: 0.4, label: 'LOW' },
        ],
      }),
    ]);
  });

  it('returns 404 when evidence is unresolvable for the requested profile', async () => {
    awaitTraceReadyMock.mockRejectedValueOnce(
      new TraceReadinessError(
        'Trace abc123 has documents but evidence is unresolvable for profile "elastic-inference"',
        'unresolvable'
      )
    );
    const groundedness = buildEvaluator({ name: 'groundedness', kind: 'llm' });
    const latency = buildEvaluator({ name: 'latency', kind: 'code' });
    const { handler } = setup({
      evaluatorRegistry: buildEvaluatorRegistry([groundedness, latency]),
      inferenceStart: {
        getClient: jest.fn().mockReturnValue({ prompt: jest.fn() }),
      } as unknown as InferenceServerStart,
    });

    const response = await handler(
      buildContext() as unknown as Parameters<typeof handler>[0],
      {
        body: {
          subject: { traces: [{ trace_id: '0af7651916cd43dd8448eb211c80319c' }] },
          evaluators: [{ name: 'groundedness', connector_id: 'connector-1' }, { name: 'latency' }],
        },
      } as unknown as Parameters<typeof handler>[1],
      kibanaResponseFactory
    );

    expect(response.status).toBe(404);
    expect(response.payload).toEqual({
      message:
        'Trace abc123 has documents but evidence is unresolvable for profile "elastic-inference"',
    });
    expect(groundedness.evaluate).not.toHaveBeenCalled();
    expect(latency.evaluate).not.toHaveBeenCalled();
  });

  it('returns 404 when trace documents are never indexed', async () => {
    awaitTraceReadyMock.mockRejectedValueOnce(
      new TraceReadinessError(
        'Trace abc123 is not ready: no documents indexed in traces-* or logs-* yet',
        'not_ready'
      )
    );
    const groundedness = buildEvaluator({ name: 'groundedness', kind: 'llm' });
    const { handler } = setup({
      evaluatorRegistry: buildEvaluatorRegistry([groundedness]),
      inferenceStart: {
        getClient: jest.fn().mockReturnValue({ prompt: jest.fn() }),
      } as unknown as InferenceServerStart,
    });

    const response = await handler(
      buildContext() as unknown as Parameters<typeof handler>[0],
      {
        body: {
          subject: { traces: [{ trace_id: '0af7651916cd43dd8448eb211c80319c' }] },
          evaluators: [{ name: 'groundedness', connector_id: 'connector-1' }],
        },
      } as unknown as Parameters<typeof handler>[1],
      kibanaResponseFactory
    );

    expect(response.status).toBe(404);
    expect(response.payload).toEqual({
      message: 'Trace abc123 is not ready: no documents indexed in traces-* or logs-* yet',
    });
    expect(groundedness.evaluate).not.toHaveBeenCalled();
  });
});
