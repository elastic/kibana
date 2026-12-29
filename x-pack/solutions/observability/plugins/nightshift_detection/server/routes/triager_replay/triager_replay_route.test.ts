/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { delay, of } from 'rxjs';
import { ChatEventType } from '@kbn/agent-builder-common';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { DetectionTriagerAgentInstaller } from '../../agents/detection_triager/detection_triager_agent_installer';
import type { PluginInitializerContext } from '@kbn/core/server';
import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { TriagerMode } from '../../../common/detection_triage';
import { configSchema } from '../../config';
import type { AccountScope } from '../../lib/engine/account_scope';
import { buildCase } from '../../lib/judge_case/build_case';
import type { DetectionAccountService } from '../../lib/service_account/detection_account';
import { DetectionSignalStore } from '../../lib/signals/signal_store';
import { wrapReading } from '../../lib/signals/wrap_reading';
import { triagerAnswer } from '../../test_utils/triager_fixtures';
import type { EngineRouteContext } from '../engine_route_context';
import { TriagerReplayRoute } from './triager_replay_route';

const SPACE = 'replay-evals';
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

const setup = (mode: TriagerMode, agentBuilder?: AgentBuilderPluginStart) => {
  const readNewest = jest.fn().mockResolvedValue([signal]);
  const response = httpServerMock.createResponseFactory();
  const request = httpServerMock.createKibanaRequest();
  const account: Pick<
    DetectionAccountService,
    'assertServiceAccountActsForSpace' | 'asDetectionEngineAccount'
  > = {
    assertServiceAccountActsForSpace: async () => {},
    asDetectionEngineAccount: async ({ fn }) => fn(request),
  };
  const ensure = jest.fn().mockResolvedValue(undefined);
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
          get: (token: object) => (token === DetectionSignalStore ? { readNewest } : undefined),
        })
      ),
    } as unknown as AccountScope,
    { ensure } as unknown as DetectionTriagerAgentInstaller,
    {
      get: () => configSchema.validate({ triager: { spaceModes: { [SPACE]: mode } } }),
    } as PluginInitializerContext['config'],
    agentBuilder,
    loggingSystemMock.createLogger()
  );
  return { route, response, readNewest, ensure };
};

describe('TriagerReplayRoute', () => {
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
                    ...triagerAnswer(),
                    detection_id: signal.group_hash,
                  },
                ],
              },
            },
          },
        },
      }).pipe(delay(61_000)),
    });
    const getAgent = jest.fn(async (id: string) =>
      id === 'platform.nightshift.detection-triager'
        ? { readonly: true }
        : { readonly: false, configuration: { instructions: 'edited' } }
    );
    const { route, response, ensure } = setup('judge', {
      agents: {
        getRegistry: async () => ({ get: getAgent }),
      },
      execution: { executeAgent },
    } as unknown as AgentBuilderPluginStart);
    ensure.mockRejectedValueOnce(new Error('interactive profile unavailable'));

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

    expect(executeAgent).toHaveBeenCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({
          agentId: 'platform.nightshift.detection-triager',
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
    expect(getAgent.mock.calls).toEqual([['platform.nightshift.detection-triager']]);
    expect(ensure).toHaveBeenCalledWith(SPACE);
    expect(response.ok).toHaveBeenCalledWith({
      body: expect.objectContaining({
        calls: 1,
        results: [
          expect.objectContaining({
            caseId: signal.group_hash,
            answer: triagerAnswer(),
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
                shorterHistoryAttempts: 1,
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

  it('uses the template when no read-only replay agent can be resolved', async () => {
    const executeAgent = jest.fn();
    const { route, response } = setup('judge', {
      agents: { getRegistry: async () => ({ get: async () => ({ readonly: false }) }) },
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
  });
});
