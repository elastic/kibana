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
  const getAgent = jest.fn().mockResolvedValue({ configuration: { instructions: 'edited' } });
  const executeAgent = jest.fn(async () => {
    if (events$ instanceof Error) {
      throw events$;
    }
    return { executionId: 'run-1', events$ };
  });
  const runner = createTriagerAgentRunner({
    agentBuilder: {
      agents: { getRegistry: async () => ({ get: getAgent }) },
      execution: { executeAgent },
    } as never,
    request: httpServerMock.createKibanaRequest(),
    abortSignal,
    getBatchData: () => batchData,
    shippedInstructions: 'shipped',
    logger: loggingSystemMock.createLogger(),
  });
  return { executeAgent, getAgent, run: (timeoutMs = 60_000) => runner.run({ cases, timeoutMs }) };
};

describe('createTriagerAgentRunner', () => {
  it('runs the triager on the prebuilt cases with the instructions read for that call', async () => {
    const { executeAgent, run } = setup(of(roundEvent({})));

    await run();

    expect(executeAgent).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'standalone',
        params: expect.objectContaining({
          agentId: 'nightshift.detection-triager',
          structuredOutput: true,
          configurationOverrides: { instructions: 'edited' },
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

  it('records matching hashes for the shipped instructions and a different effective hash after an edit', async () => {
    const { getAgent, run } = setup(of(roundEvent({})));
    getAgent.mockResolvedValueOnce({ configuration: {} });

    const shipped = (await run()).instructionsVersion;
    const edited = (await run()).instructionsVersion;

    expect(shipped?.shipped).toEqual(expect.stringMatching(/^[a-f0-9]{64}$/));
    expect(shipped?.effective).toBe(shipped?.shipped);
    expect(edited?.shipped).toBe(shipped?.shipped);
    expect(edited?.effective).not.toBe(edited?.shipped);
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
    const result = run();
    await Promise.resolve();
    await Promise.resolve();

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
