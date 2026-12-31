/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NEVER, of, throwError } from 'rxjs';
import type { Observable } from 'rxjs';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { attachmentTools, ChatEventType } from '@kbn/agent-builder-common';
import { NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE } from '../../../../common/detection_case';
import { triageCandidate, triageCase } from '../../../test_utils/triager_fixtures';
import { createTriagerAgentRunner } from './create_agent_runner';

const cases = [triageCase(triageCandidate('a')), triageCase(triageCandidate('b'))];
const batchData = {
  cases: cases.map(({ candidate, judgeCase }) => ({
    detection_id: candidate.caseId,
    source_id: candidate.queue,
    case: judgeCase,
  })),
};
const roundEvent = (round: Record<string, unknown>) => ({
  type: ChatEventType.roundComplete,
  data: {
    round: {
      steps: [],
      response: { message: '', structured_output: { answers: [] } },
      model_usage: { input_tokens: 10, cached_input_tokens: 4, output_tokens: 3, model: 'm' },
      ...round,
    },
  },
});

const setup = (events$: Observable<unknown> | Error, abortSignal?: AbortSignal) => {
  const resolveConnectorId = jest.fn().mockResolvedValue('triager-connector');
  const executeAgent = jest.fn(async () => {
    if (events$ instanceof Error) {
      throw events$;
    }
    return { executionId: 'run-1', events$ };
  });
  const runner = createTriagerAgentRunner({
    agentBuilder: {
      agents: {
        getRegistry: async () => ({
          get: async () => ({
            service_account_id: 'kibana/nightshift_detection',
            configuration: { tools: [] },
          }),
        }),
      },
      execution: { executeAgent },
    } as never,
    request: httpServerMock.createKibanaRequest(),
    expectedServiceAccountId: 'kibana/nightshift_detection',
    resolveConnectorId,
    abortSignal,
    getBatchData: () => batchData,
    logger: loggingSystemMock.createLogger(),
  });
  return {
    executeAgent,
    resolveConnectorId,
    run: (timeoutMs = 60_000) => runner.run({ cases, timeoutMs }),
  };
};

describe('createTriagerAgentRunner', () => {
  it('runs the bound triager on the prebuilt cases', async () => {
    const { executeAgent, run } = setup(of(roundEvent({})));

    await run();

    expect(executeAgent).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'standalone',
        params: expect.objectContaining({
          agentId: 'nightshift.detection-triager',
          structuredOutput: true,
          nextInput: expect.objectContaining({
            attachments: [
              {
                type: NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE,
                data: batchData,
              },
            ],
          }),
        }),
      })
    );
  });

  it('distinguishes parallel reads, changed retries and repeated reads', async () => {
    const read = (group: string, from: string, status: string, intent: string) => ({
      type: 'tool_call',
      tool_id: 'platform.nightshift.detection_summarize_logs',
      tool_call_group_id: group,
      params: {
        scope: { type: 'source', source_id: 'logs', from, to: '2026-12-01T11:00:00Z' },
        _intent: intent,
      },
      results: [{ type: 'other', data: { status } }],
    });
    const steps = [
      read('one', '2026-12-01T09:00:00Z', 'window_too_wide', 'measure'),
      read('one', '2026-12-01T10:00:00Z', 'found', 'compare'),
      read('two', '2026-12-01T10:55:00Z', 'found', 'narrow'),
      read('three', '2026-12-01T10:55:00Z', 'found', 'check again'),
    ];
    const { run } = setup(of(roundEvent({ steps })));
    expect(await run()).toMatchObject({
      tools: {
        attempts: 4,
        explorationRounds: 3,
        refusals: 1,
        possibleRetries: 1,
        repeatedReads: 1,
      },
    });
  });

  it('recognizes a shorter history read after a timeout in a successful response', async () => {
    const steps = [3, 1].map((days) => ({
      type: 'tool_call',
      tool_id: 'platform.nightshift.detection_summarize_logs',
      tool_call_group_id: String(days),
      params: {
        scope: { type: 'evidence', detection_id: 'a', evidence_id: 'E1' },
        history_days: days,
      },
      results: [
        {
          type: 'other',
          data: {
            status: 'found',
            history:
              days === 3 ? { not_measured: true, reason: 'timed_out' } : { digest: { hours: 24 } },
          },
        },
      ],
    }));
    const { run } = setup(of(roundEvent({ steps })));
    expect(await run()).toMatchObject({
      tools: { failures: 0, historyAttempts: 2, possibleRetries: 1, repeatedReads: 0 },
    });
  });

  it('returns the answers, the refs each grounding call returned and the usage', async () => {
    const { run } = setup(
      of(
        roundEvent({
          response: { message: '', structured_output: { answers: [{ detection_id: 'a' }] } },
          steps: [
            {
              type: 'tool_call',
              tool_id: 'detection_summarize_logs',
              params: { scope: { detection_id: 'a' } },
              results: [{ type: 'other', data: { rows: [{ ref: 'E1-pattern#1' }, 'not a ref'] } }],
            },
            {
              type: 'tool_call',
              tool_id: attachmentTools.read,
              results: [
                {
                  type: 'other',
                  data: {
                    type: NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE,
                    data: JSON.stringify({
                      cases: [
                        {
                          detection_id: 'b',
                          case: { evidence: [{ summary: { ref: 'E2-example#1' } }] },
                        },
                        {
                          detection_id: 'a',
                          case: { evidence: [{ summary: { ref: 'E3-example#1' } }] },
                        },
                      ],
                    }),
                  },
                },
              ],
            },
            { type: 'reasoning', reasoning: 'thinking' },
          ],
        })
      )
    );

    expect(await run()).toMatchObject({
      status: 'completed',
      answers: { answers: [{ detection_id: 'a' }] },
      toolSteps: [
        { toolId: 'detection_summarize_logs', caseId: 'a', refs: ['E1-pattern#1'] },
        { toolId: attachmentTools.read, caseId: 'b', refs: ['E2-example#1'] },
        { toolId: attachmentTools.read, caseId: 'a', refs: ['E3-example#1'] },
      ],
      tools: { attempts: 2, refusals: 0, failures: 0 },
      usage: { model: 'm', promptTokens: 10, cachedTokens: 4, completionTokens: 3 },
    });
  });

  it.each([
    ['Detection case access or plan verification failed.', 'unavailable'],
    ['Detection case evidence plan mismatch.', 'plan_mismatch'],
  ])(
    'counts a withheld attachment (%s) and accepts a successful retry',
    async (message, groundingFailure) => {
      const read = (data: string) => ({
        type: 'tool_call',
        tool_id: attachmentTools.read,
        results: [
          { type: 'other', data: { type: NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE, data } },
        ],
      });
      const withheld = read(message);
      const failed = setup(of(roundEvent({ steps: [withheld] })));
      expect(await failed.run()).toMatchObject({
        status: 'error',
        groundingFailure,
        tools: { attempts: 1, failures: 1 },
        usage: { promptTokens: 10 },
      });

      const recovered = setup(
        of(roundEvent({ steps: [withheld, read(JSON.stringify(batchData))] }))
      );
      expect(await recovered.run()).toMatchObject({
        status: 'completed',
        tools: { attempts: 2, failures: 1 },
      });
    }
  );

  it('is an error when the start is refused, the stream errors or no round completes', async () => {
    expect(await setup(new Error('forbidden')).run()).toMatchObject({
      status: 'error',
      message: 'forbidden',
    });
    expect(await setup(throwError(() => new Error('stream broke'))).run()).toMatchObject({
      status: 'error',
      message: 'stream broke',
    });
    expect(await setup(of({ type: 'message_chunk' })).run()).toMatchObject({ status: 'error' });
  });

  it('is an error when the round was interrupted or has no structured answer', async () => {
    const failed = roundEvent({
      interruption: { type: 'failed', error: { message: 'model down' } },
    });
    expect(await setup(of(failed)).run()).toMatchObject({ status: 'error', message: 'model down' });
    const aborted = roundEvent({ interruption: { type: 'aborted' } });
    expect(await setup(of(aborted)).run()).toMatchObject({ status: 'error' });
    const none = roundEvent({ response: { message: 'text' } });
    expect(await setup(of(none)).run()).toMatchObject({ status: 'error' });
  });

  it('reports an unavailable connector without calling Agent Builder', async () => {
    const { executeAgent, resolveConnectorId, run } = setup(NEVER);
    resolveConnectorId.mockRejectedValue(new Error('connector unavailable'));
    expect(await run()).toMatchObject({ status: 'error', message: 'connector unavailable' });
    expect(executeAgent).not.toHaveBeenCalled();
  });

  it('aborts a run that outlasts the timeout and reports a timeout', async () => {
    const { run } = setup(NEVER);

    const result = await run(10);
    expect(result).toMatchObject({ status: 'timeout' });
    expect(result).not.toHaveProperty('usage');
    expect(result).not.toHaveProperty('tools');
  });

  it('reports a timeout when the timeout fires while the run is still starting', async () => {
    jest.useFakeTimers();
    try {
      const { executeAgent, run } = setup(NEVER);
      executeAgent.mockImplementation(() => new Promise(() => {}));
      const result = run(10);
      await jest.advanceTimersByTimeAsync(10);

      expect(executeAgent).toHaveBeenCalledTimes(1);
      expect(await result).toMatchObject({ status: 'timeout' });
    } finally {
      jest.useRealTimers();
    }
  });

  it('forwards caller cancellation to Agent Builder and stops waiting', async () => {
    const caller = new AbortController();
    const { executeAgent, run } = setup(NEVER, caller.signal);
    const started = new Promise<void>((resolve) => {
      executeAgent.mockImplementationOnce(async () => {
        resolve();
        return { executionId: 'run-1', events$: NEVER };
      });
    });
    const result = run();
    await started;

    caller.abort();

    expect(await result).toMatchObject({
      status: 'error',
      message: expect.stringContaining('cancelled'),
    });
    expect(executeAgent).toHaveBeenCalledWith(
      expect.objectContaining({ abortSignal: expect.objectContaining({ aborted: true }) })
    );
  });
});
