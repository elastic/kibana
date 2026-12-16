/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NEVER, of, throwError } from 'rxjs';
import { AgentExecutionMode, ChatEventType } from '@kbn/agent-builder-common';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { KibanaRequest } from '@kbn/core/server';
import { fakeReader, foundRows, triagerCase, validAnswer } from '../../test_utils/triager_case';
import { CaseRunRegistry } from './case_run_registry';
import { createDetectionTriagerRunner } from './detection_triager_runner';
import { DETECTION_TRIAGER_INSTRUCTIONS_VERSION, NIGHTSHIFT_DETECTION_TRIAGER_AGENT_ID } from '.';

const messageComplete = (structuredOutput?: object) => ({
  type: ChatEventType.messageComplete,
  id: 'event-1',
  data: { message_id: 'm', message_content: '', structured_output: structuredOutput },
});

const toolResult = (data: object) => ({
  type: ChatEventType.toolResult,
  id: 'event-2',
  data: { tool_call_id: 'call-1', tool_id: 'tool', results: [{ type: 'other', data }] },
});

/** An `executeAgent` that, like the tool, records that `E1` returned 2 rows, then ends with `events`. */
const setup = ({
  events = [messageComplete(validAnswer)],
  executeResult,
  timeoutMs,
}: {
  events?: object[];
  executeResult?: () => Promise<unknown>;
  timeoutMs?: number;
} = {}) => {
  const registry = new CaseRunRegistry();
  const executeAgent = jest.fn().mockImplementation(async ({ executionId }) => {
    if (executeResult) return executeResult();
    const state = registry.get(executionId);
    if (state) state.returnedRows.E1 = 2;
    return { executionId, events$: of(...events) };
  });
  const runner = createDetectionTriagerRunner({
    execution: { executeAgent } as unknown as AgentBuilderPluginStart['execution'],
    request: {} as KibanaRequest,
    registry,
    reader: fakeReader(foundRows([])),
    timeoutMs,
  });
  return { runner, registry, executeAgent };
};

const run = (runner: ReturnType<typeof setup>['runner']) =>
  runner({ judgeCase: triagerCase, sourceId: 'source-1' });

describe('createDetectionTriagerRunner', () => {
  it('runs the agent on the case with a structured output schema, locally, and answers', async () => {
    const { runner, registry, executeAgent } = setup();

    const outcome = await run(runner);

    // The case is registered under the execution id for the run only.
    expect(registry.get(executeAgent.mock.calls[0][0].executionId)).toBeUndefined();
    expect(outcome).toEqual({
      status: 'answered',
      answer: validAnswer,
      corrections: [],
      instructions_version: DETECTION_TRIAGER_INSTRUCTIONS_VERSION,
    });
    expect(executeAgent).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: AgentExecutionMode.standalone,
        useTaskManager: false,
        params: expect.objectContaining({
          agentId: NIGHTSHIFT_DETECTION_TRIAGER_AGENT_ID,
          structuredOutput: true,
          outputSchema: expect.objectContaining({ type: 'object' }),
          nextInput: { message: JSON.stringify(triagerCase) },
        }),
      })
    );
  });

  it("reports the run's model usage, summed over its rounds, on the answer and on an invalid one", async () => {
    const roundComplete = (inputTokens: number, cachedInputTokens?: number) => ({
      type: ChatEventType.roundComplete,
      data: {
        round: {
          model_usage: {
            connector_id: 'connector-1',
            llm_calls: 2,
            input_tokens: inputTokens,
            output_tokens: 50,
            ...(cachedInputTokens === undefined ? {} : { cached_input_tokens: cachedInputTokens }),
          },
        },
      },
    });
    const rounds = [roundComplete(1_000, 400), roundComplete(500)];
    const usage = {
      llm_calls: 4,
      input_tokens: 1_500,
      output_tokens: 100,
      cached_input_tokens: 400,
    };

    const answered = await run(setup({ events: [messageComplete(validAnswer), ...rounds] }).runner);
    const invalid = await run(setup({ events: [messageComplete(), ...rounds] }).runner);

    expect(answered).toMatchObject({ status: 'answered', usage });
    expect(invalid).toMatchObject({ status: 'invalid', usage });
  });

  it('is refuted when the answer refutes the signal evidence E1 with a cited row', async () => {
    const refuting = {
      ...validAnswer,
      verdicts: [
        { evidence_id: 'E1', verdict: 'refutes', note: 'healthy', row_refs: ['E1#1'] },
        ...validAnswer.verdicts.slice(1),
      ],
    };
    const { runner } = setup({ events: [messageComplete(refuting)] });

    expect(await run(runner)).toMatchObject({ status: 'refuted' });
  });

  it('returns the corrections next to the answer', async () => {
    const lowering = { ...validAnswer, severity: 'low' };
    const { runner } = setup({ events: [messageComplete(lowering)] });

    expect(await run(runner)).toMatchObject({
      status: 'answered',
      answer: { severity: 'medium' },
      corrections: [{ code: 'unsupported_lowering' }],
    });
  });

  it.each([
    ['there is no structured output', [messageComplete()], 'no output'],
    ['the output does not match the schema', [messageComplete({ title: 'x' })], 'schema'],
    [
      'the answer cites evidence the case does not hold',
      [messageComplete({ ...validAnswer, join_event_id: 'event-9' })],
      'can join',
    ],
  ])('is invalid, with no guess, when %s', async (_name, events, reasonPart) => {
    const { runner } = setup({ events });

    const outcome = await run(runner);

    expect(outcome).toMatchObject({
      status: 'invalid',
      instructions_version: DETECTION_TRIAGER_INSTRUCTIONS_VERSION,
    });
    expect(outcome.status === 'invalid' && outcome.reason.toLowerCase()).toContain(reasonPart);
  });

  it.each([
    ['the agent cannot start', { executeResult: () => Promise.reject(new Error('no connector')) }],
    [
      'the run errors',
      {
        executeResult: () =>
          Promise.resolve({ executionId: 'x', events$: throwError(() => new Error('turn cap')) }),
      },
    ],
    [
      'a tool ran where the case is not held',
      { events: [toolResult({ status: 'missing_run_state' }), messageComplete(validAnswer)] },
    ],
  ])('fails, typed and with its reason, when %s', async (_name, overrides) => {
    const { runner, registry, executeAgent } = setup(overrides);

    const outcome = await run(runner);

    expect(outcome.status).toBe('failed');
    expect(registry.get(executeAgent.mock.calls[0][0].executionId)).toBeUndefined();
  });

  it('fails without registering the case when the timeout cannot be created', async () => {
    const { runner, registry } = setup({ timeoutMs: -1 });
    const register = jest.spyOn(registry, 'register');

    expect((await run(runner)).status).toBe('failed');
    expect(register).not.toHaveBeenCalled();
  });

  it('fails when the run does not end within the timeout', async () => {
    const { runner, registry, executeAgent } = setup({
      timeoutMs: 20,
      executeResult: () => Promise.resolve({ executionId: 'x', events$: NEVER }),
    });

    expect(await run(runner)).toEqual({
      status: 'failed',
      reason: 'The run was cancelled or timed out.',
    });
    expect(registry.get(executeAgent.mock.calls[0][0].executionId)).toBeUndefined();
  });

  it('fails and releases the case when the agent never finishes starting', async () => {
    const { runner, registry, executeAgent } = setup({
      timeoutMs: 20,
      executeResult: () => new Promise(() => {}),
    });

    expect(await run(runner)).toEqual({
      status: 'failed',
      reason: 'The run was cancelled or timed out.',
    });
    expect(registry.get(executeAgent.mock.calls[0][0].executionId)).toBeUndefined();
  });

  it('does not start the agent when the caller signal is already aborted', async () => {
    const { runner, executeAgent } = setup();

    const outcome = await runner({
      judgeCase: triagerCase,
      sourceId: 'source-1',
      signal: AbortSignal.abort(),
    });

    expect(outcome).toMatchObject({ status: 'failed' });
    expect(executeAgent).not.toHaveBeenCalled();
  });

  it('fails when the caller cancels the run', async () => {
    const { runner } = setup({
      executeResult: () => Promise.resolve({ executionId: 'x', events$: NEVER }),
    });
    const controller = new AbortController();

    const outcome = runner({
      judgeCase: triagerCase,
      sourceId: 'source-1',
      signal: controller.signal,
    });
    controller.abort();

    expect(await outcome).toMatchObject({ status: 'failed' });
  });
});
