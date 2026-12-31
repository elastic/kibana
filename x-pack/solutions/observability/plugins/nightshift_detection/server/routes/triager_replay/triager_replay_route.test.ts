/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { delay, NEVER, of } from 'rxjs';
import { ChatEventType } from '@kbn/agent-builder-common';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { PluginInitializerContext } from '@kbn/core/server';
import { coreMock, httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import type { SearchInferenceEndpointsPluginStart } from '@kbn/search-inference-endpoints/server';
import {
  NIGHTSHIFT_DEFAULT_MODELS,
  NIGHTSHIFT_DETECTION_TRIAGER_INFERENCE_FEATURE_ID,
} from '@kbn/significant-events-schema';
import type { TriagerMode } from '../../../common/detection_triage';
import { configSchema } from '../../config';
import type { AccountScope } from '../../lib/engine/account_scope';
import { DependencyMap } from '../../lib/dependency_map/tokens';
import { StrategyCatalog } from '../../lib/strategies/strategy_catalog';
import { buildCase } from '../../lib/judge_case/build_case';
import type { DetectionAccountService } from '../../lib/service_account/detection_account';
import { DetectionSignalStore } from '../../lib/signals/signal_store';
import { wrapReading } from '../../lib/signals/wrap_reading';
import { triagerAnswer } from '../../test_utils/triager_fixtures';
import type { EngineRouteContext } from '../engine_route_context';
import { TriagerReplayRoute } from './triager_replay_route';

const replayAnswer = triagerAnswer({
  verdicts: [{ evidence_id: 'E1', verdict: 'inconclusive', note: 'No rows were available.' }],
});

const SPACE = 'replay-evals';
const ACCOUNT_ID = 'kibana/nightshift_detection';
const bucketStart = Date.parse('2026-11-13T10:00:00.000Z');
const example = wrapReading({
  reading: {
    fingerprint: 'checkout-errors',
    source_id: 'source-1',
    entity: { type: 'service', name: 'checkout' },
    bucket_start: bucketStart,
    bucket_end: bucketStart + 60_000,
    status: 'breached',
    value: 583,
    unit: 'matches',
    title: 'Checkout errors',
    description: 'Payment dependency failures',
    importance: 50,
    evidence_esql:
      'FROM checkout-logs | WHERE @timestamp >= "2026-11-13T10:00:00.000Z" AND @timestamp < "2026-11-13T10:01:00.000Z"',
    role: 'primary',
    compare_with_normal: true,
    details: {},
  },
  strategyId: 'known_failures',
  strategyVersion: 1,
  spaceId: SPACE,
  scheduledMinute: bucketStart + 60_000,
});
if (example.dropped) throw new Error(example.note);
const signal = example.signal;

const setup = (
  mode: TriagerMode,
  agentBuilder?: AgentBuilderPluginStart,
  searchInferenceEndpoints?: SearchInferenceEndpointsPluginStart,
  sequential = false
) => {
  const readNewest = jest.fn().mockResolvedValue([signal]);
  const readHistory = jest.fn().mockResolvedValue(new Map());
  const response = httpServerMock.createResponseFactory();
  const request = httpServerMock.createKibanaRequest({
    body: sequential ? { sequential } : undefined,
  });
  const accountRequest = httpServerMock.createKibanaRequest();
  const { savedObjects, uiSettings } = coreMock.createStart();
  const getConnectorById = jest.fn().mockResolvedValue({ connectorId: 'default-connector' });
  const account: Pick<
    DetectionAccountService,
    'assertServiceAccountActsForSpace' | 'asDetectionEngineAccount'
  > = {
    assertServiceAccountActsForSpace: async () => {},
    asDetectionEngineAccount: async ({ fn }) => fn(accountRequest, ACCOUNT_ID),
  };
  const route = new TriagerReplayRoute(
    {
      response,
      availability: { isAvailable: async () => true },
      getSpaceId: () => SPACE,
    } as unknown as EngineRouteContext,
    request,
    account as DetectionAccountService,
    {
      run: jest.fn(({ fn }) =>
        fn({
          get: (token: object) => {
            if (token === DetectionSignalStore) return { readNewest, readHistory };
            if (token === DependencyMap) {
              return { edgesOf: async () => ({ edges: [], coverage: 'complete' }) };
            }
            if (token === StrategyCatalog) return { get: () => undefined };
          },
        })
      ),
    } as unknown as AccountScope,
    {
      get: () => configSchema.validate({ triager: { spaceModes: { [SPACE]: mode } } }),
    } as PluginInitializerContext['config'],
    agentBuilder,
    loggingSystemMock.createLogger(),
    { getConnectorById } as unknown as InferenceServerStart,
    savedObjects,
    uiSettings,
    searchInferenceEndpoints
  );
  return { route, response, readNewest, readHistory, request, accountRequest, getConnectorById };
};

describe('TriagerReplayRoute', () => {
  it('accepts a null body from batch replay clients', () => {
    expect(TriagerReplayRoute.validate.request.body.validate(null)).toBeNull();
  });

  it('templates the newest engine signals for the space without Agent Builder', async () => {
    const { route, response, readNewest } = setup('template');

    await route.handle();

    expect(readNewest).toHaveBeenCalledWith(expect.objectContaining({ spaceId: SPACE }));
    expect(response.ok).toHaveBeenCalledWith({
      body: expect.objectContaining({
        mode: 'template',
        calls: 0,
        signals: { read: 1, mapped: 1 },
        results: [expect.objectContaining({ caseId: signal.group_hash, reason: 'mode' })],
      }),
    });
  });

  it('titles each unrelated simulated event after its own signal in template mode', async () => {
    const { route, readNewest, response } = setup('template', undefined, undefined, true);
    const readings = [
      { service: 'checkout', title: 'Checkout errors', importance: 90 },
      { service: 'billing', title: 'Billing latency', importance: 50 },
      { service: 'search', title: 'Search timeouts', importance: 40 },
    ];
    readNewest.mockResolvedValue(
      readings.map(({ service, title, importance }, index) => ({
        ...signal,
        group_hash: service,
        data: {
          ...signal.data,
          entity: { type: 'service', name: service },
          fingerprint: service,
          title,
          importance,
          bucket_start: bucketStart + index * 60_000,
          bucket_end: bucketStart + (index + 1) * 60_000,
          compare_with_normal: false,
        },
      }))
    );

    await route.handle();

    expect(response.ok).toHaveBeenCalledWith({
      body: expect.objectContaining({
        calls: 0,
        signals: expect.arrayContaining([
          expect.objectContaining({
            caseId: 'search',
            judgeResult: expect.objectContaining({
              template: expect.objectContaining({
                summary: expect.stringContaining('It may relate to Billing latency (billing)'),
              }),
            }),
          }),
        ]),
        events: [
          expect.objectContaining({
            title: 'Checkout errors (checkout)',
            members: ['Checkout errors'],
          }),
          expect.objectContaining({
            title: 'Billing latency (billing)',
            members: ['Billing latency'],
          }),
          expect.objectContaining({
            title: 'Search timeouts (search)',
            members: ['Search timeouts'],
          }),
        ],
      }),
    });
  });

  const joinRoles = [
    ['primary', 'joined'],
    ['supporting', 'supporting'],
  ] as const;

  it.each(joinRoles)('uses the %s join in the next case', async (role, outcome) => {
    const updatedNarrative = {
      title: 'Checkout and payment errors',
      summary: 'The incident now includes payment failures.',
    };
    const reply = (id: string, eventId?: string) => ({
      events$: of({
        type: ChatEventType.roundComplete,
        data: {
          round: {
            steps: [],
            response: {
              structured_output: {
                answers: [
                  {
                    ...replayAnswer,
                    ...(eventId && updatedNarrative),
                    detection_id: id,
                    join_event_id: eventId,
                    verdicts: eventId
                      ? [
                          ...replayAnswer.verdicts,
                          {
                            evidence_id: 'E2',
                            verdict: 'inconclusive',
                            note: 'No rows were available.',
                          },
                        ]
                      : replayAnswer.verdicts,
                  },
                ],
              },
            },
          },
        },
      }).pipe(delay(61_000)),
    });
    const executeAgent = jest
      .fn()
      .mockResolvedValueOnce(reply(signal.group_hash))
      .mockResolvedValueOnce(reply('another-series', 'dry-run-event-1'))
      .mockResolvedValueOnce(reply('third-series', 'dry-run-event-1'));
    const { route, readNewest, response, request } = setup(
      'judge',
      {
        agents: {
          getRegistry: async () => ({
            get: async () => ({
              service_account_id: ACCOUNT_ID,
              configuration: { tools: [] },
            }),
          }),
        },
        execution: { executeAgent },
      } as unknown as AgentBuilderPluginStart,
      undefined,
      true
    );
    const first = { ...signal, data: { ...signal.data, compare_with_normal: false } };
    const second = {
      ...first,
      group_hash: 'another-series',
      data: {
        ...first.data,
        title: 'Payment errors',
        fingerprint: 'payment-errors',
        role,
        evidence_esql: 'FROM payment-logs',
        bucket_start: bucketStart + 60_000,
        bucket_end: bucketStart + 120_000,
      },
    };
    const third = {
      ...first,
      group_hash: 'third-series',
      data: {
        ...first.data,
        title: 'Retry errors',
        fingerprint: 'retry-errors',
        bucket_start: bucketStart + 120_000,
        bucket_end: bucketStart + 180_000,
      },
    };
    readNewest.mockResolvedValue([third, second, first]);

    jest.useFakeTimers();
    try {
      const replay = route.handle();
      await jest.advanceTimersByTimeAsync(60_000);
      expect(executeAgent).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(61_000);
      expect(executeAgent).toHaveBeenCalledTimes(2);
      expect(response.ok).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1_000);
      expect(executeAgent).toHaveBeenCalledTimes(3);
      await jest.advanceTimersByTimeAsync(61_000);
      await replay;
    } finally {
      jest.useRealTimers();
    }

    const secondCall = executeAgent.mock.calls[1][0];
    expect(secondCall.request).toBe(request);
    const { data } = secondCall.params.nextInput.attachments[0];
    expect(data.plan).toMatchObject({
      signals: [{ caseId: second.group_hash, bucketStart: second.data.bucket_start }],
      memberSignals: [{ caseId: first.group_hash, bucketStart: first.data.bucket_start }],
    });
    expect(data.cases[0]).toMatchObject({
      case: {
        candidates: [
          expect.objectContaining({
            event: expect.objectContaining({
              members: [
                expect.objectContaining({
                  window: {
                    from: new Date(bucketStart).toISOString(),
                    to: new Date(bucketStart + 60_000).toISOString(),
                  },
                }),
              ],
            }),
          }),
        ],
      },
    });
    const thirdAttachment = executeAgent.mock.calls[2][0].params.nextInput.attachments[0].data;
    expect(thirdAttachment.cases[0].case.candidates[0].event).toMatchObject({
      ...updatedNarrative,
      members: expect.arrayContaining([expect.objectContaining({ title: second.data.title })]),
    });
    expect(response.ok).toHaveBeenCalledWith({
      body: expect.objectContaining({
        calls: 3,
        signals: [
          expect.objectContaining({
            title: first.data.title,
            triage: expect.objectContaining({
              outcome: 'new_event',
              event_id: 'dry-run-event-1',
            }),
          }),
          expect.objectContaining({
            title: second.data.title,
            triage: expect.objectContaining({ outcome, event_id: 'dry-run-event-1' }),
          }),
          expect.objectContaining({
            title: third.data.title,
            triage: expect.objectContaining({ outcome: 'joined', event_id: 'dry-run-event-1' }),
          }),
        ],
        events: [
          {
            id: 'dry-run-event-1',
            title: updatedNarrative.title,
            members: [first.data.title, second.data.title, third.data.title],
          },
        ],
      }),
    });
  });

  it('returns completed rows and aborts the active judge at the replay deadline', async () => {
    const executeAgent = jest
      .fn()
      .mockResolvedValueOnce({
        events$: of({
          type: ChatEventType.roundComplete,
          data: {
            round: {
              steps: [],
              response: {
                structured_output: {
                  answers: [{ ...replayAnswer, detection_id: signal.group_hash }],
                },
              },
            },
          },
        }),
      })
      .mockResolvedValueOnce({ events$: NEVER });
    const { route, readNewest, response } = setup(
      'judge',
      {
        agents: {
          getRegistry: async () => ({
            get: async () => ({ service_account_id: ACCOUNT_ID, configuration: { tools: [] } }),
          }),
        },
        execution: { executeAgent },
      } as unknown as AgentBuilderPluginStart,
      undefined,
      true
    );
    readNewest.mockResolvedValue(
      [signal.group_hash, 'second-series', 'third-series'].map((groupHash, index) => ({
        ...signal,
        group_hash: groupHash,
        data: {
          ...signal.data,
          fingerprint: groupHash,
          bucket_start: bucketStart + index * 60_000,
          bucket_end: bucketStart + (index + 1) * 60_000,
          compare_with_normal: false,
        },
      }))
    );

    jest.useFakeTimers();
    try {
      await Promise.all([
        route.handle(),
        (async () => {
          await jest.advanceTimersByTimeAsync(14 * 60_000 - 1);
          expect(response.ok).not.toHaveBeenCalled();
          await jest.advanceTimersByTimeAsync(1);
        })(),
      ]);
    } finally {
      jest.useRealTimers();
    }

    expect(executeAgent).toHaveBeenCalledTimes(2);
    expect(executeAgent.mock.calls[1][0].abortSignal.aborted).toBe(true);
    expect(response.ok).toHaveBeenCalledWith({
      body: expect.objectContaining({
        stopped: 'deadline',
        signals: [
          expect.objectContaining({
            caseId: signal.group_hash,
            triage: expect.objectContaining({ outcome: 'new_event', event_id: 'dry-run-event-1' }),
          }),
        ],
        events: [
          { id: 'dry-run-event-1', title: replayAnswer.title, members: [signal.data.title] },
        ],
      }),
    });
  });

  it('keeps completed rows if a later signal cannot read its baseline', async () => {
    const { route, readNewest, readHistory, response } = setup(
      'template',
      undefined,
      undefined,
      true
    );
    const first = { ...signal, data: { ...signal.data, compare_with_normal: false } };
    const second = {
      ...signal,
      group_hash: 'another-series',
      data: {
        ...signal.data,
        bucket_start: bucketStart + 60_000,
        bucket_end: bucketStart + 120_000,
      },
    };
    readNewest.mockResolvedValue([second, first]);
    readHistory.mockRejectedValueOnce(new Error('History unavailable'));

    await route.handle();

    expect(response.ok).toHaveBeenCalledWith({
      body: expect.objectContaining({
        signals: [
          expect.objectContaining({ triage: expect.objectContaining({ outcome: 'new_event' }) }),
          expect.objectContaining({ decision: 'error', error: 'baseline_read_failed' }),
        ],
        events: [expect.objectContaining({ members: [first.data.title] })],
      }),
    });
  });

  it('waits past the configured triager timeout and returns the completed answer once', async () => {
    const executeAgent = jest.fn().mockResolvedValue({
      events$: of({
        type: ChatEventType.roundComplete,
        data: {
          round: {
            model_usage: {
              llm_calls: 7,
              input_tokens: 207937,
              cached_input_tokens: 141754,
              output_tokens: 6016,
              last_call_input_tokens: 37515,
            },
            steps: [
              {
                type: 'tool_call',
                tool_id: 'platform.nightshift.detection_summarize_logs',
                params: { scope: { type: 'evidence' }, history_days: 1 },
                results: [{ type: 'other', data: { status: 'not_readable' } }],
              },
            ],
            response: {
              structured_output: {
                answers: [
                  {
                    ...replayAnswer,
                    detection_id: signal.group_hash,
                  },
                ],
              },
            },
          },
        },
      }).pipe(delay(61_000)),
    });
    const getAgent = jest.fn().mockResolvedValue({
      service_account_id: ACCOUNT_ID,
      configuration: { instructions: 'edited', tools: [] },
    });
    const { route, response, request, accountRequest, getConnectorById } = setup('judge', {
      agents: {
        getRegistry: async () => ({ get: getAgent }),
      },
      execution: { executeAgent },
    } as unknown as AgentBuilderPluginStart);

    jest.useFakeTimers();
    try {
      const replay = route.handle();
      await jest.advanceTimersByTimeAsync(60_000);
      expect(executeAgent).toHaveBeenCalledTimes(1);
      expect(response.ok).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1_000);
      await replay;
    } finally {
      jest.useRealTimers();
    }

    expect(getConnectorById).toHaveBeenCalledWith(
      NIGHTSHIFT_DEFAULT_MODELS.detectionTriager,
      accountRequest
    );
    expect(executeAgent).toHaveBeenCalledWith(
      expect.objectContaining({
        request,
        params: expect.objectContaining({
          agentId: 'nightshift.detection-triager',
          connectorId: 'default-connector',
          nextInput: expect.objectContaining({
            attachments: [
              expect.objectContaining({
                data: {
                  cases: [
                    {
                      detection_id: signal.group_hash,
                      source_id: 'source-1',
                      case: buildCase({ kind: 'new_event', signal }).case,
                    },
                  ],
                  plan: {
                    signals: [expect.objectContaining({ caseId: signal.group_hash, bucketStart })],
                  },
                },
              }),
            ],
          }),
        }),
      })
    );
    expect(response.ok).toHaveBeenCalledWith({
      body: expect.objectContaining({
        calls: 1,
        results: [
          expect.objectContaining({
            caseId: signal.group_hash,
            answer: replayAnswer,
          }),
        ],
        activity: [
          expect.objectContaining({
            action: 'call',
            batch: expect.objectContaining({
              caseIds: [signal.group_hash],
              elapsedMs: expect.any(Number),
              modelCalls: 7,
              lastCallInputTokens: 37515,
              tools: {
                attempts: 1,
                refusals: 1,
                failures: 0,
                resultChars: 25,
                repeatedReads: 0,
                possibleRetries: 0,
                historyAttempts: 1,
              },
            }),
          }),
          expect.objectContaining({
            action: 'answered',
            caseId: signal.group_hash,
            judge: {
              case_kind: 'new_event',
              instructions_version: expect.any(String),
              shipped_instructions_version: expect.any(String),
              corrections: [],
            },
          }),
        ],
      }),
    });
  });

  it('uses the endpoint configured for the detection triager feature', async () => {
    const executeAgent = jest.fn().mockResolvedValue({ events$: of() });
    const getForFeature = jest.fn().mockResolvedValue({
      endpoints: [{ connectorId: 'configured-triager-connector' }],
    });
    const { route, accountRequest } = setup(
      'judge',
      {
        agents: {
          getRegistry: async () => ({
            get: async () => ({ service_account_id: ACCOUNT_ID, configuration: {} }),
          }),
        },
        execution: { executeAgent },
      } as unknown as AgentBuilderPluginStart,
      {
        features: {
          get: (id: string) =>
            id === NIGHTSHIFT_DETECTION_TRIAGER_INFERENCE_FEATURE_ID ? {} : undefined,
        },
        endpoints: { getForFeature },
      } as unknown as SearchInferenceEndpointsPluginStart
    );

    await route.handle();

    expect(getForFeature).toHaveBeenCalledWith(
      NIGHTSHIFT_DETECTION_TRIAGER_INFERENCE_FEATURE_ID,
      accountRequest,
      { onlyReturnConfigured: true }
    );
    expect(executeAgent).toHaveBeenCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({ connectorId: 'configured-triager-connector' }),
      })
    );
  });

  it.each([undefined, 'different-account'])(
    'uses the template for a profile bound to %s',
    async (serviceAccountId) => {
      const executeAgent = jest.fn();
      const { route, response } = setup('judge', {
        agents: {
          getRegistry: async () => ({
            get: async () => ({ service_account_id: serviceAccountId }),
          }),
        },
        execution: { executeAgent },
      } as unknown as AgentBuilderPluginStart);

      await route.handle();

      expect(executeAgent).not.toHaveBeenCalled();
      expect(response.ok).toHaveBeenCalledWith({
        body: expect.objectContaining({
          calls: 0,
          results: [expect.objectContaining({ reason: 'agent_error' })],
        }),
      });
    }
  );
});
