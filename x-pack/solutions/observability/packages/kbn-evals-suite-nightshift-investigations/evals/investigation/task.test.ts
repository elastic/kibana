/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ConversationRoundStatus,
  ConversationRoundStepType,
  ToolResultType,
} from '@kbn/agent-builder-common';
import type { Investigation } from '@kbn/agentic-investigations-plugin/common';
import {
  INVESTIGATION_TIMEOUT_MS,
  STILL_IN_PROGRESS_ERROR_PREFIX,
  UNPERSISTED_CONVERSATION_ERROR,
  runInvestigation,
  waitForInvestigationToEnd,
} from './task';
import { ungradedPlaceholder } from './placeholder';
import { orcaAgentFailure } from './orca/report';

jest.mock('timers/promises', () => ({ setTimeout: jest.fn().mockResolvedValue(undefined) }));

const example = {
  input: { question: 'Investigate synthetic timeouts.' },
  metadata: { case_id: 'timeouts' },
};
const connector = { id: 'investigation-model' };

const investigation = (overrides: Partial<Investigation> = {}): Investigation => ({
  id: 'investigation',
  title: 'Investigate synthetic timeouts.',
  title_pending: false,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:05:00.000Z',
  agent_id: 'nightshift.investigation',
  metadata: { status: 'open', summary: 'Timeouts rose.', verdict: 'Synthetic timeouts increased.' },
  in_progress: false,
  subjects: [],
  proposals: [],
  ...overrides,
});

const notFound = () => Object.assign(new Error('Not Found'), { status: 404 });
const httpError = (status: number, message: string) =>
  Object.assign(new Error(message), { status });

it('executes the manual investigation and reads what it recorded from the shared API', async () => {
  const conversation = {
    rounds: [
      {
        trace_id: ['first-trace', 'agent-trace'],
        steps: [
          {
            type: ConversationRoundStepType.toolCall,
            tool_call_id: 'call',
            tool_id: 'nightshift_sandbox_bash',
            params: { command: 'echo synthetic' },
            results: [
              {
                tool_result_id: 'result',
                type: ToolResultType.other,
                data: { stdout: 'a'.repeat(4_000) },
              },
            ],
          },
        ],
      },
    ],
  };
  const fetch = jest
    .fn()
    .mockResolvedValueOnce({ investigation_id: 'investigation' })
    // The run has not created the conversation yet.
    .mockRejectedValueOnce(notFound())
    .mockResolvedValueOnce(investigation({ in_progress: true }))
    .mockResolvedValueOnce(
      investigation({
        severity: undefined,
        hypotheses: {
          hypotheses: [{ candidate: 'Load test', confidence: 0.9, status: 'confirmed' }],
          created_at: '2026-01-01T00:00:00.000Z',
        },
        proposals: [
          {
            id: 'p-1',
            title: 'Pause the load test',
            comment: 'Stop it',
            status: 'pending',
            impact: 'low',
            confidence: 'high',
            created_at: '2026-01-01T00:05:00.000Z',
          },
        ],
      } as Partial<Investigation>)
    )
    .mockResolvedValueOnce(conversation);
  const clock = jest.spyOn(Date, 'now').mockReturnValueOnce(1_000).mockReturnValue(4_500);

  const result = await runInvestigation(fetch, example, connector).finally(() =>
    clock.mockRestore()
  );

  expect(fetch).toHaveBeenNthCalledWith(1, '/internal/nightshift/investigations', {
    method: 'POST',
    body: JSON.stringify({
      subject: { type: 'manual' },
      message: example.input.question,
      connector_id: connector.id,
    }),
  });
  expect(fetch).toHaveBeenNthCalledWith(
    2,
    '/internal/investigations/investigations/investigation',
    {
      headers: { 'elastic-api-version': '1' },
    }
  );
  expect(result).toMatchObject({
    case_id: 'timeouts',
    investigation_id: 'investigation',
    conversation_id: 'investigation',
    workflow_status: 'complete',
    structured_report: {
      summary: 'Timeouts rose.',
      conclusion: 'Synthetic timeouts increased.',
      hypotheses: [expect.objectContaining({ candidate: 'Load test' })],
      proposals: [{ title: 'Pause the load test', comment: 'Stop it', status: 'pending' }],
    },
    traceId: 'agent-trace',
    traceIds: ['first-trace', 'agent-trace'],
    missingTraceRounds: 0,
    tracesIncomplete: false,
    time_to_report_ms: 3_500,
    conversation_round_count: 1,
  });
  expect(result.execution_error).toBeUndefined();
});

it('keeps multi-megabyte conversation evidence out of the persisted score output', async () => {
  const conversation = {
    rounds: [
      {
        trace_id: 'agent-trace',
        steps: [
          {
            type: ConversationRoundStepType.toolCall,
            results: Array.from({ length: 4 }, () => ({
              type: ToolResultType.other,
              data: { content: 'é'.repeat(900_000) },
            })),
          },
        ],
      },
    ],
  };
  expect(Buffer.byteLength(JSON.stringify(conversation))).toBeGreaterThan(5 * 1024 * 1024);
  const fetch = jest
    .fn()
    .mockResolvedValueOnce({ investigation_id: 'large-investigation' })
    .mockResolvedValueOnce(investigation({ id: 'large-investigation' }))
    .mockResolvedValueOnce(conversation);

  const output = await runInvestigation(fetch, example, connector);

  expect(output).not.toHaveProperty('conversation');
  expect(output).toMatchObject({
    investigation_id: 'large-investigation',
    conversation_id: 'large-investigation',
    conversation_round_count: 1,
    traceId: 'agent-trace',
  });
  expect(Buffer.byteLength(JSON.stringify(output))).toBeLessThan(1024 * 1024);
});

it('bounds an oversized report while retaining evidence identifiers', async () => {
  const fetch = jest
    .fn()
    .mockResolvedValueOnce({ investigation_id: 'large-report' })
    .mockResolvedValueOnce(
      investigation({
        id: 'large-report',
        hypotheses: {
          hypotheses: Array.from({ length: 50 }, () => ({
            candidate: 'é'.repeat(10_000),
            confidence: 0.5,
            status: 'investigating' as const,
          })),
          created_at: '2026-01-01T00:00:00.000Z',
        },
      })
    )
    .mockResolvedValueOnce({ rounds: [{ trace_id: 'partial-trace', steps: [] }] });

  const output = await runInvestigation(fetch, example, connector);

  expect(output).toMatchObject({
    investigation_id: 'large-report',
    traceId: 'partial-trace',
    report_truncated: true,
    structured_report: { conclusion: 'Synthetic timeouts increased.' },
  });
  expect(output.structured_report).not.toHaveProperty('hypotheses');
  expect(Buffer.byteLength(JSON.stringify(output))).toBeLessThan(1024 * 1024);
});

it('reports an investigation that finished without a conclusion, keeping its evidence', async () => {
  const fetch = jest
    .fn()
    .mockResolvedValueOnce({ investigation_id: 'no-verdict' })
    .mockResolvedValueOnce(
      investigation({ id: 'no-verdict', metadata: { status: 'open', summary: 'Partial' } })
    )
    .mockResolvedValueOnce({ rounds: [{ trace_id: 'partial-trace', steps: [] }] });

  const output = await runInvestigation(fetch, example, connector);

  expect(output).toMatchObject({
    workflow_status: 'complete',
    execution_error: 'Investigation finished without recording a conclusion',
    structured_report: { summary: 'Partial' },
    conversation_round_count: 1,
    traceId: 'partial-trace',
  });
  const placeholder = await ungradedPlaceholder.evaluate({
    input: example.input,
    metadata: example.metadata,
    output,
    expected: undefined,
  });
  expect(placeholder).toMatchObject({ score: 1, label: 'ungraded' });
});

it.each([
  [
    { type: 'failed', error: { code: 'internalError', message: 'connector timed out' } },
    'Investigation round failed: connector timed out',
  ],
  [{ type: 'aborted', aborted_by: { source: 'user' } }, 'Investigation round was aborted by user'],
])(
  'reports an interrupted round as its failure, not as a missing conclusion',
  async (interruption, executionError) => {
    const fetch = jest
      .fn()
      .mockResolvedValueOnce({ investigation_id: 'interrupted' })
      .mockResolvedValueOnce(
        investigation({ id: 'interrupted', metadata: { status: 'open', summary: 'Partial' } })
      )
      .mockResolvedValueOnce({ rounds: [{ trace_id: 'partial-trace', steps: [], interruption }] });

    const output = await runInvestigation(fetch, example, connector);

    expect(output).toMatchObject({
      workflow_status: 'complete',
      execution_error: executionError,
      structured_report: { summary: 'Partial' },
    });
  }
);

it('reports a round interrupted after the verdict as a failure, so ORCA leaves it unscored', async () => {
  const interruption = {
    type: 'failed',
    error: { code: 'internalError', message: 'connector timed out' },
  };
  const fetch = jest
    .fn()
    .mockResolvedValueOnce({ investigation_id: 'late-failure' })
    .mockResolvedValueOnce(investigation({ id: 'late-failure' }))
    .mockResolvedValueOnce({ rounds: [{ trace_id: 'late-trace', steps: [], interruption }] });

  const output = await runInvestigation(fetch, example, connector);

  expect(output).toMatchObject({
    workflow_status: 'complete',
    execution_error: 'Investigation round failed: connector timed out',
    structured_report: { conclusion: 'Synthetic timeouts increased.' },
  });
});

it('flags a finished investigation whose conversation never finished persisting', async () => {
  const clock = jest
    .spyOn(Date, 'now')
    .mockReturnValueOnce(0)
    .mockReturnValue(INVESTIGATION_TIMEOUT_MS + 60_000);
  const unfinished = {
    rounds: [{ trace_id: 'partial-trace', status: ConversationRoundStatus.inProgress, steps: [] }],
  };
  try {
    const fetch = jest
      .fn()
      .mockImplementation((path: string) =>
        Promise.resolve(
          path === '/internal/nightshift/investigations'
            ? { investigation_id: 'unpersisted' }
            : path.startsWith('/internal/investigations/')
              ? investigation({ id: 'unpersisted' })
              : unfinished
        )
      );

    expect(await runInvestigation(fetch, example, connector)).toMatchObject({
      workflow_status: 'complete',
      execution_error: UNPERSISTED_CONVERSATION_ERROR,
      conversation_round_count: 1,
      traceId: 'partial-trace',
      // The last round is not saved yet, so summed metrics such as cost go unscored.
      tracesIncomplete: true,
    });
  } finally {
    clock.mockRestore();
  }
});

it('keeps polling while a pending proposal ends in_progress before the round records its verdict', async () => {
  const running = {
    rounds: [{ trace_id: 'agent-trace', status: ConversationRoundStatus.inProgress, steps: [] }],
  };
  const finished = {
    rounds: [{ trace_id: 'agent-trace', status: ConversationRoundStatus.completed, steps: [] }],
  };
  const noVerdictYet = investigation({
    id: 'proposal-first',
    metadata: { status: 'open' },
    in_progress: false,
  });
  const recorded = investigation({ id: 'proposal-first' });
  const fetch = jest
    .fn()
    .mockResolvedValueOnce({ investigation_id: 'proposal-first' })
    .mockResolvedValueOnce(noVerdictYet)
    .mockResolvedValueOnce(running)
    .mockResolvedValueOnce(noVerdictYet)
    .mockResolvedValueOnce(finished)
    .mockResolvedValueOnce(recorded);

  const output = await runInvestigation(fetch, example, connector);

  expect(output).toMatchObject({
    workflow_status: 'complete',
    structured_report: { conclusion: 'Synthetic timeouts increased.' },
    conversation_round_count: 1,
    traceId: 'agent-trace',
  });
  expect(output.execution_error).toBeUndefined();
  expect(fetch).toHaveBeenCalledTimes(7);
  expect(fetch).toHaveBeenLastCalledWith(
    '/internal/nightshift/sandbox/sessions/proposal-first/_finish',
    { method: 'POST', body: JSON.stringify({ reason: 'eval' }) }
  );
});

it('reports an investigation start failure as execution evidence', async () => {
  const output = await runInvestigation(
    jest.fn().mockRejectedValue(new Error('Service unavailable')),
    example,
    connector
  );
  expect(output.execution_error).toBe('Service unavailable');
  expect(output.investigation_id).toBeUndefined();
});

it('bounds a start failure even when no investigation was created', async () => {
  const output = await runInvestigation(
    jest.fn().mockRejectedValue(new Error('x'.repeat(6 * 1024 * 1024))),
    example,
    connector
  );
  expect(output.execution_error).toContain('[truncated]');
  expect(Buffer.byteLength(JSON.stringify(output))).toBeLessThan(1024 * 1024);
  expect(output.investigation_id).toBeUndefined();
});

it('keeps polling when a read fails because a shard is not ready yet', async () => {
  const fetch = jest
    .fn()
    .mockResolvedValueOnce({ investigation_id: 'investigation' })
    .mockRejectedValueOnce(httpError(500, 'no shard available'))
    .mockResolvedValueOnce(investigation())
    .mockRejectedValueOnce(httpError(503, 'conversation index starting'))
    .mockResolvedValueOnce({ rounds: [{ trace_id: 'agent-trace', steps: [] }] });

  const output = await runInvestigation(fetch, example, connector);

  expect(output.execution_error).toBeUndefined();
  expect(output).toMatchObject({
    workflow_status: 'complete',
    traceId: 'agent-trace',
    structured_report: { conclusion: 'Synthetic timeouts increased.' },
  });
});

it('keeps the finished investigation when the read after the poll fails transiently', async () => {
  const fetch = jest
    .fn()
    .mockResolvedValueOnce({ investigation_id: 'investigation' })
    .mockResolvedValueOnce(investigation())
    .mockResolvedValueOnce({ rounds: [{ trace_id: 'agent-trace', steps: [] }] })
    .mockRejectedValueOnce(httpError(503, 'no shard available'));

  const output = await runInvestigation(fetch, example, connector);

  expect(output.execution_error).toBeUndefined();
  expect(output).toMatchObject({
    workflow_status: 'complete',
    structured_report: { conclusion: 'Synthetic timeouts increased.' },
  });
});

it('still fails when transient reads never recover before the timeout', async () => {
  const clock = jest
    .spyOn(Date, 'now')
    .mockReturnValueOnce(0)
    .mockReturnValue(INVESTIGATION_TIMEOUT_MS + 60_000);
  try {
    const fetch = jest
      .fn()
      .mockResolvedValueOnce({ investigation_id: 'unready' })
      .mockRejectedValue(httpError(500, 'no shard available'));
    expect(await runInvestigation(fetch, example, connector)).toMatchObject({
      investigation_id: 'unready',
      execution_error:
        'Investigation was not created within 30 minutes. Last read failed: no shard available',
    });
  } finally {
    clock.mockRestore();
  }
});

it('does not retry a poll that failed for a reason other than a transient server error', async () => {
  const fetch = jest
    .fn()
    .mockResolvedValueOnce({ investigation_id: 'rejected' })
    .mockRejectedValueOnce(httpError(400, 'bad investigation id'));

  expect(await runInvestigation(fetch, example, connector)).toMatchObject({
    execution_error: 'bad investigation id',
  });
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(fetch).toHaveBeenLastCalledWith('/internal/nightshift/sandbox/sessions/rejected/_finish', {
    method: 'POST',
    body: JSON.stringify({ reason: 'eval' }),
  });
});

it('retains the latest report and conversation when a later poll fails', async () => {
  const fetch = jest
    .fn()
    .mockResolvedValueOnce({ investigation_id: 'interrupted' })
    .mockResolvedValueOnce(
      investigation({
        id: 'interrupted',
        in_progress: true,
        metadata: { status: 'open', summary: 'Partial report' },
      })
    )
    .mockRejectedValueOnce(new Error('Polling failed'))
    .mockResolvedValueOnce({ rounds: [{ trace_id: 'partial-trace', steps: [] }] });

  expect(await runInvestigation(fetch, example, connector)).toMatchObject({
    execution_error: 'Polling failed',
    workflow_status: 'running',
    structured_report: { summary: 'Partial report' },
    conversation_id: 'interrupted',
    traceId: 'partial-trace',
  });
});

it('bounds polling and retains partial conversation evidence when an investigation times out', async () => {
  const clock = jest
    .spyOn(Date, 'now')
    .mockReturnValueOnce(0)
    .mockReturnValue(INVESTIGATION_TIMEOUT_MS + 60_000);
  try {
    const fetch = jest
      .fn()
      .mockResolvedValueOnce({ investigation_id: 'slow' })
      .mockResolvedValueOnce(investigation({ id: 'slow', in_progress: true }))
      .mockResolvedValueOnce({ rounds: [{ trace_id: 'partial-trace', steps: [] }] });
    const output = await runInvestigation(fetch, example, connector);
    expect(output).toMatchObject({
      investigation_id: 'slow',
      workflow_status: 'running',
      traceId: 'partial-trace',
      conversation_round_count: 1,
      execution_error: 'Investigation was still in progress after 30 minutes',
    });
    // It never reported, so it has no time to report rather than the time it was given up on.
    expect(output).not.toHaveProperty('time_to_report_ms');
  } finally {
    clock.mockRestore();
  }
});

it('reports a finished investigation whose conversation never persisted as the harness failure', async () => {
  const clock = jest
    .spyOn(Date, 'now')
    .mockReturnValueOnce(0)
    .mockReturnValue(INVESTIGATION_TIMEOUT_MS + 60_000);
  try {
    const fetch = jest
      .fn()
      .mockResolvedValueOnce({ investigation_id: 'lost' })
      .mockResolvedValueOnce(investigation({ id: 'lost', in_progress: false }))
      .mockResolvedValue({ rounds: [] });
    const output = await runInvestigation(fetch, example, connector);
    expect(output.execution_error).toBe(
      'Investigation finished but its conversation had no rounds after 30 minutes'
    );
    // Not the agent-timeout prefix, so ORCA leaves the run unscored rather than scoring it 0.
    expect(output.execution_error?.startsWith(STILL_IN_PROGRESS_ERROR_PREFIX)).toBe(false);
  } finally {
    clock.mockRestore();
  }
});

describe('recovery after a timeout on a finished investigation whose conversation was unreadable', () => {
  const pastDeadline = () =>
    jest
      .spyOn(Date, 'now')
      .mockReturnValueOnce(0)
      .mockReturnValueOnce(0)
      .mockReturnValue(INVESTIGATION_TIMEOUT_MS + 60_000);
  /** A snapshot that reads as finished before any verdict is recorded on it. */
  const noVerdictYet = investigation({
    id: 'recovered',
    metadata: { status: 'open', summary: 'Timeouts rose.' },
  });
  const finishedRound = { rounds: [{ trace_id: 'agent-trace', steps: [] }] };
  const failedRound = {
    rounds: [
      {
        trace_id: 'agent-trace',
        steps: [],
        interruption: {
          type: 'failed',
          error: { code: 'internalError', message: 'connector timed out' },
        },
      },
    ],
  };
  /**
   * Answers investigation and conversation reads from their own queues, repeating the last answer.
   * The last poll's conversation read fails transiently, so the timeout sees no rounds.
   */
  const routedFetch = (reads: {
    investigation: Array<Investigation | Error>;
    conversation: Array<object | Error>;
  }) => {
    const answer = <T>(queue: T[]) => {
      const next = queue.length > 1 ? queue.shift() : queue[0];
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
    };
    return jest
      .fn()
      .mockImplementation((path: string) =>
        path === '/internal/nightshift/investigations'
          ? Promise.resolve({ investigation_id: 'recovered' })
          : path.startsWith('/internal/investigations/')
            ? answer(reads.investigation)
            : answer(reads.conversation)
      );
  };
  const investigationReads = (fetch: jest.Mock) =>
    fetch.mock.calls.filter(([path]) => path.startsWith('/internal/investigations/')).length;

  let clock: jest.SpyInstance;
  beforeEach(() => {
    clock = pastDeadline();
  });
  afterEach(() => clock.mockRestore());

  it('grades the verdict that landed after the deadline, not the snapshot from before it', async () => {
    // The verdict lands as the round finishes, so a re-read before recovery reads that round still
    // sees the snapshot without it.
    let roundRead = false;
    const fetch = jest.fn().mockImplementation((path: string) => {
      if (path === '/internal/nightshift/investigations') {
        return Promise.resolve({ investigation_id: 'recovered' });
      }
      if (path.startsWith('/internal/investigations/')) {
        return Promise.resolve(roundRead ? investigation({ id: 'recovered' }) : noVerdictYet);
      }
      if (fetch.mock.calls.filter(([called]) => called === path).length === 1) {
        return Promise.reject(httpError(503, 'conversation index starting'));
      }
      roundRead = true;
      return Promise.resolve(finishedRound);
    });

    const output = await runInvestigation(fetch, example, connector);

    expect(output.execution_error).toBeUndefined();
    expect(output).toMatchObject({
      workflow_status: 'complete',
      structured_report: { conclusion: 'Synthetic timeouts increased.' },
      traceId: 'agent-trace',
      conversation_round_count: 1,
    });
  });

  it.each([
    ['fails transiently', httpError(503, 'no shard available')],
    ['finds nothing', notFound()],
  ])(
    'keeps the recovered conversation and snapshot when the re-read %s',
    async (_, rereadFailure) => {
      const fetch = routedFetch({
        investigation: [noVerdictYet, rereadFailure],
        conversation: [httpError(503, 'conversation index starting'), failedRound],
      });

      const output = await runInvestigation(fetch, example, connector);

      expect(output).toMatchObject({
        workflow_status: 'complete',
        execution_error: 'Investigation round failed: connector timed out',
        structured_report: { summary: 'Timeouts rose.' },
        traceId: 'agent-trace',
        conversation_round_count: 1,
      });
      // The agent's failure, which ORCA scores 0, not the provisional harness error it leaves out.
      expect(orcaAgentFailure(output)).toBe('Investigation round failed: connector timed out');
      expect(investigationReads(fetch)).toBe(2);
    }
  );

  it('leaves the run to the harness when the re-read fails for another reason', async () => {
    const fetch = routedFetch({
      investigation: [noVerdictYet, httpError(403, 'Forbidden')],
      conversation: [httpError(503, 'conversation index starting'), finishedRound],
    });

    const output = await runInvestigation(fetch, example, connector);

    expect(output.execution_error).toMatch(
      /^Investigation finished but its conversation had no rounds after 30 minutes/
    );
    expect(orcaAgentFailure(output)).toBeUndefined();
  });

  it('reports an investigation running again after the deadline as timed out, not complete', async () => {
    const fetch = routedFetch({
      investigation: [noVerdictYet, investigation({ id: 'recovered', in_progress: true })],
      conversation: [httpError(503, 'conversation index starting'), finishedRound],
    });

    const output = await runInvestigation(fetch, example, connector);

    expect(output).toMatchObject({
      workflow_status: 'running',
      execution_error: `${STILL_IN_PROGRESS_ERROR_PREFIX}30 minutes`,
      traceId: 'agent-trace',
      conversation_round_count: 1,
      // Rounds after the deadline may not be saved, so summed metrics such as cost go unscored.
      tracesIncomplete: true,
    });
    expect(orcaAgentFailure(output)).toBe(`${STILL_IN_PROGRESS_ERROR_PREFIX}30 minutes`);
  });
});

it('reads the investigation once more after a run that finished in time, and not again', async () => {
  const fetch = jest
    .fn()
    .mockResolvedValueOnce({ investigation_id: 'investigation' })
    .mockResolvedValueOnce(investigation({ metadata: { status: 'open' } }))
    .mockResolvedValueOnce({ rounds: [{ trace_id: 'agent-trace', steps: [] }] })
    .mockResolvedValueOnce(investigation())
    .mockResolvedValueOnce({ released: true });

  const output = await runInvestigation(fetch, example, connector);

  expect(output.execution_error).toBeUndefined();
  expect(output).toMatchObject({
    workflow_status: 'complete',
    structured_report: { conclusion: 'Synthetic timeouts increased.' },
    traceId: 'agent-trace',
  });
  expect(fetch).toHaveBeenCalledTimes(5);
  expect(fetch).toHaveBeenLastCalledWith(
    '/internal/nightshift/sandbox/sessions/investigation/_finish',
    { method: 'POST', body: JSON.stringify({ reason: 'eval' }) }
  );
});

it('reports an investigation that never appeared', async () => {
  const clock = jest
    .spyOn(Date, 'now')
    .mockReturnValueOnce(0)
    .mockReturnValue(INVESTIGATION_TIMEOUT_MS + 60_000);
  try {
    const fetch = jest
      .fn()
      .mockResolvedValueOnce({ investigation_id: 'missing' })
      .mockRejectedValue(notFound());
    expect(await runInvestigation(fetch, example, connector)).toMatchObject({
      investigation_id: 'missing',
      execution_error: 'Investigation was not created within 30 minutes',
    });
  } finally {
    clock.mockRestore();
  }
});

describe('waitForInvestigationToEnd', () => {
  const finished = { rounds: [{ status: ConversationRoundStatus.completed, steps: [] }] };

  it('waits until the investigation and its last round have ended', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValueOnce(investigation({ in_progress: true }))
      .mockResolvedValueOnce(investigation())
      .mockResolvedValueOnce(finished);

    await expect(waitForInvestigationToEnd(fetch, 'investigation', 60_000)).resolves.toBe(true);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('gives up once the investigation is still running at the deadline', async () => {
    const fetch = jest.fn().mockResolvedValue(investigation({ in_progress: true }));

    await expect(waitForInvestigationToEnd(fetch, 'investigation', 0)).resolves.toBe(false);
  });

  it('does not take an investigation that is not found yet as ended', async () => {
    const fetch = jest.fn().mockRejectedValue(notFound());

    await expect(waitForInvestigationToEnd(fetch, 'investigation', 0)).resolves.toBe(false);
  });
});
