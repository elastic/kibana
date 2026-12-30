/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client as EsClient } from '@elastic/elasticsearch';
import type { HttpHandler } from '@kbn/core/public';
import type { ToolingLog } from '@kbn/tooling-log';
import { DIAGNOSE_STEP_ID, RULE_TUNING_INVESTIGATE_TOOL_ID } from '../constants';
import type { RuleTuningVerdict } from '../workflow_task';
import {
  assertToolSpansReachable,
  createToolRoutingEvaluator,
  extractConversationId,
  toolSpanJoinClauses,
} from './tool_routing';

const log = {
  info: jest.fn(),
  debug: jest.fn(),
  warning: jest.fn(),
  error: jest.fn(),
} as unknown as ToolingLog;

const esWith = (
  handler: (query: string) => {
    columns: Array<{ name: string; type: string }>;
    values: Array<Array<number | string | null>>;
  }
) =>
  ({
    esql: { query: jest.fn(async ({ query }: { query: string }) => handler(query)) },
  }) as unknown as EsClient;

const counts = (tool: number, required: number, failed = 0) => ({
  columns: [
    { name: 'tool_calls', type: 'long' },
    { name: 'required_tool_calls', type: 'long' },
    { name: 'failed_tool_calls', type: 'long' },
  ],
  values: [[tool, required, failed]] as Array<Array<number | string | null>>,
});

const runSpans = (agentRuns: number, modelCalls: number) => ({
  columns: [
    { name: 'agent_runs', type: 'long' },
    { name: 'model_calls', type: 'long' },
  ],
  values: [[agentRuns, modelCalls]] as Array<Array<number | string | null>>,
});

/** A trace whose finished agent run is indexed, with the given tool counts. */
const finishedWith = (toolCounts: () => ReturnType<typeof counts>) =>
  esWith((q) => (q.includes('agent_runs') ? runSpans(1, 2) : toolCounts()));

const spans = (n: number) => ({
  columns: [{ name: 'tool_spans', type: 'long' }],
  values: [[n]] as Array<Array<number | string | null>>,
});

const result = (over: Partial<RuleTuningVerdict> = {}): RuleTuningVerdict =>
  ({
    change_type: 'exception',
    summary: 'single host dominates the FP cluster',
    traceId: 'trace-1',
    executionId: 'exec-1',
    executionStatus: 'completed',
    stepExecutions: [{ stepId: DIAGNOSE_STEP_ID, output: { conversation_id: 'conv-1' } }],
    ...over,
  }) as unknown as RuleTuningVerdict;

const evaluateWith = (client: EsClient, output: RuleTuningVerdict) =>
  createToolRoutingEvaluator({
    traceEsClient: client,
    log,
    recountDelayMs: 0,
    fetch: (async () => ({
      results: [{ id: 'find-security-rules', tool_ids: [RULE_TUNING_INVESTIGATE_TOOL_ID] }],
    })) as unknown as HttpHandler,
  }).evaluate({
    input: {},
    output,
    expected: {},
    metadata: undefined,
  } as never);

describe('extractConversationId', () => {
  it('reads the diagnose step conversation id', () => {
    expect(extractConversationId(result())).toBe('conv-1');
  });

  it('returns undefined when the diagnose step persisted none', () => {
    expect(
      extractConversationId(
        result({ stepExecutions: [{ stepId: DIAGNOSE_STEP_ID, output: {} }] as never })
      )
    ).toBeUndefined();
  });

  it('ignores a conversation_id persisted by a different step', () => {
    // Only the graded agent step's conversation carries the tool spans; joining on
    // another step's conversation would prove reachability of the wrong trace.
    expect(
      extractConversationId(
        result({
          stepExecutions: [
            { stepId: 'fetch_rule', output: { conversation_id: 'conv-other' } },
          ] as never,
        })
      )
    ).toBeUndefined();
  });
});

describe('toolSpanJoinClauses', () => {
  it('tries the workflow trace id before the conversation id', () => {
    const names = toolSpanJoinClauses({ traceId: 't', conversationId: 'c' }).map((c) => c.name);
    expect(names).toEqual(['workflow trace id', 'gen_ai.conversation.id']);
  });

  it('omits keys that are absent', () => {
    expect(toolSpanJoinClauses({ conversationId: 'c' })).toHaveLength(1);
    expect(toolSpanJoinClauses({})).toHaveLength(0);
  });
});

describe('createToolRoutingEvaluator', () => {
  it('scores 1 when the required tool was called on the workflow trace', async () => {
    const res = await evaluateWith(
      esWith(() => counts(3, 1)),
      result()
    );
    expect(res.score).toBe(1);
    expect(res.explanation).toContain('workflow trace id');
  });

  it('scores 0 when the finished run is indexed and none of its tool spans is the required tool', async () => {
    const res = await evaluateWith(
      finishedWith(() => counts(4, 0)),
      result()
    );
    expect(res.score).toBe(0);
  });

  it('is unmeasured when only some tool spans are indexed and the run is not finished', async () => {
    const client = esWith((q) => (q.includes('agent_runs') ? runSpans(0, 1) : counts(4, 0)));
    const res = await evaluateWith(client, result());
    expect(res.score).toBeNull();
    expect(res.label).toBe('unavailable');
    expect(res.explanation).toContain('finished agent run could not be established');
  });

  it('is unmeasured when tool spans exist and the run lookup fails on one key', async () => {
    const client = esWith((q) => {
      if (!q.includes('agent_runs')) return counts(4, 0);
      if (q.includes('trace.id')) throw new Error('es down');
      return runSpans(1, 2);
    });
    const res = await evaluateWith(client, result());
    expect(res.score).toBeNull();
    expect(res.explanation).toContain('finished agent run could not be established');
  });

  it.each([0, 4])(
    'takes the recount over the first read of %d other tool span(s)',
    async (before) => {
      let finished = false;
      const client = esWith((q) => {
        if (q.includes('agent_runs')) {
          finished = true;
          return runSpans(1, 2);
        }
        return finished ? counts(before + 1, 1) : counts(before, 0);
      });
      expect((await evaluateWith(client, result())).score).toBe(1);
    }
  );

  it('waits before the recount, so a late tool span is still counted', async () => {
    jest.useFakeTimers();
    try {
      let landed = false;
      const client = esWith((q) => {
        if (q.includes('agent_runs')) {
          setTimeout(() => (landed = true), 4_000);
          return runSpans(1, 2);
        }
        return landed ? counts(5, 1) : counts(4, 0);
      });
      const pending = createToolRoutingEvaluator({ traceEsClient: client, log }).evaluate({
        input: {},
        output: result(),
        expected: {},
        metadata: undefined,
      } as never);
      await jest.advanceTimersByTimeAsync(5_000);
      expect((await pending).score).toBe(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it.each([
    ['trace', 'trace.id'],
    ['conversation', 'conversation.id'],
  ])('is unmeasured when the %s join query fails and the other finds no call', async (_, key) => {
    const client = esWith((q) => {
      if (q.includes(key)) throw new Error('search_phase_execution_exception');
      return counts(4, 0);
    });
    const res = await evaluateWith(client, result());
    expect(res.score).toBeNull();
    expect(res.label).toBe('unavailable');
  });

  const expectFailedLookup = (res: { score?: number | null; explanation?: string | null }) => {
    expect(res.score).toBeNull();
    expect(res.explanation).toContain('A trace lookup for tool spans failed');
    expect(res.explanation).not.toMatch(/drift|export/);
  };

  it('names the failed lookup when no other one finds TOOL spans', async () => {
    const client = esWith((q) => {
      if (q.includes('STATS tool_spans')) return spans(57);
      if (q.includes('conversation.id')) throw new Error('es down');
      return counts(0, 0);
    });
    expectFailedLookup(await evaluateWith(client, result()));
  });

  it('names the failed lookup when the recount fails', async () => {
    let finished = false;
    const client = esWith((q) => {
      if (q.includes('agent_runs')) {
        finished = true;
        return runSpans(1, 2);
      }
      if (q.includes('STATS tool_spans')) return spans(57);
      if (q.includes('trace.id')) return counts(0, 0);
      if (finished) throw new Error('es down');
      return counts(4, 0);
    });
    expectFailedLookup(await evaluateWith(client, result()));
  });

  const partial = (toolCounts: ReturnType<typeof counts>) => ({
    ...toolCounts,
    is_partial: true,
  });

  const keysAndCounts = [
    ['trace.id', 0],
    ['trace.id', 4],
    ['conversation.id', 0],
    ['conversation.id', 4],
  ] as const;

  it.each(keysAndCounts)(
    'is unmeasured when the first %s count is partial with %d tool span(s) and no call',
    async (key, total) => {
      let finished = false;
      const client = esWith((q) => {
        if (q.includes('agent_runs')) {
          finished = true;
          return runSpans(1, 2);
        }
        if (q.includes('STATS tool_spans')) return spans(57);
        return !finished && q.includes(key) ? partial(counts(total, 0)) : counts(0, 0);
      });
      expectFailedLookup(await evaluateWith(client, result()));
    }
  );

  it.each(keysAndCounts)(
    'is unmeasured when the %s recount is partial with %d tool span(s) and no call',
    async (key, total) => {
      let finished = false;
      const client = esWith((q) => {
        if (q.includes('agent_runs')) {
          finished = true;
          return runSpans(1, 2);
        }
        if (q.includes('STATS tool_spans')) return spans(57);
        return finished && q.includes(key) ? partial(counts(total, 0)) : counts(total, 0);
      });
      expectFailedLookup(await evaluateWith(client, result()));
    }
  );

  it.each(['trace.id', 'conversation.id'])(
    'scores 1 when a partial %s count contains the required call',
    async (key) => {
      const client = esWith((q) => (q.includes(key) ? partial(counts(3, 1)) : counts(0, 0)));
      expect((await evaluateWith(client, result())).score).toBe(1);
    }
  );

  it('does not recount over a failed first lookup', async () => {
    let failed = false;
    const client = esWith((q) => {
      if (q.includes('agent_runs')) return runSpans(1, 2);
      if (q.includes('trace.id') && !failed) {
        failed = true;
        throw new Error('es down');
      }
      return counts(4, 0);
    });
    expectFailedLookup(await evaluateWith(client, result()));
  });

  it('does not score 0 on the trace join while the conversation join has the call', async () => {
    const client = esWith((q) => (q.includes('trace.id') ? counts(2, 0) : counts(1, 1)));
    const res = await evaluateWith(client, result());
    expect(res.score).toBe(1);
  });

  it('falls back to the conversation id when the trace join finds nothing', async () => {
    const client = esWith((q) => (q.includes('trace.id') ? counts(0, 0) : counts(2, 1)));
    const res = await evaluateWith(client, result());
    expect(res.score).toBe(1);
    expect(res.explanation).toContain('gen_ai.conversation.id');
  });

  it('never scores 0 when NO tool spans are reachable — that is unmeasured, not failure', async () => {
    const client = esWith((q) => (q.includes('STATS tool_spans') ? spans(0) : counts(0, 0)));
    const res = await evaluateWith(client, result());
    expect(res.score).toBeNull();
    expect(res.label).toBe('unavailable');
    expect(res.explanation).toContain('NO TOOL spans at all');
  });

  it('scores 0 when the finished agent run is indexed and made no tool call', async () => {
    const client = esWith((q) => (q.includes('agent_runs') ? runSpans(1, 2) : counts(0, 0)));
    const res = await evaluateWith(client, result());
    expect(res.score).toBe(0);
  });

  it.each([
    ['the agent span is not indexed yet', 0, 2],
    ['no model call is indexed', 1, 0],
  ])('is unmeasured when %s', async (_, agentRuns, modelCalls) => {
    const client = esWith((q) => {
      if (q.includes('agent_runs')) return runSpans(agentRuns, modelCalls);
      return q.includes('STATS tool_spans') ? spans(0) : counts(0, 0);
    });
    expect((await evaluateWith(client, result())).score).toBeNull();
  });

  it.each(['agent_runs', 'tool_calls'])('is unmeasured when a %s lookup fails', async (column) => {
    const client = esWith((q) => {
      // The run lookup fails on every key; the tool count fails on the second key only.
      if (q.includes(column) && (column === 'agent_runs' || q.includes('conversation.id'))) {
        throw new Error('es down');
      }
      if (q.includes('agent_runs')) return runSpans(1, 2);
      return q.includes('STATS tool_spans') ? spans(0) : counts(0, 0);
    });
    expect((await evaluateWith(client, result())).score).toBeNull();
  });

  it('diagnoses attribute drift when the cluster has spans that do not match', async () => {
    const client = esWith((q) => (q.includes('STATS tool_spans') ? spans(57) : counts(0, 0)));
    const res = await evaluateWith(client, result());
    expect(res.score).toBeNull();
    expect(res.explanation).toContain('57');
    expect(res.explanation).toContain('attribute drift');
  });

  it('is unavailable when the run carries no join keys at all', async () => {
    const res = await evaluateWith(
      esWith(() => counts(9, 9)),
      result({ traceId: undefined, stepExecutions: [] as never })
    );
    expect(res.score).toBeNull();
  });

  it('queries for the tool id the tuning review names, not the rule-creation tool', async () => {
    const seen: string[] = [];
    const client = esWith((q) => {
      seen.push(q);
      return counts(1, 1);
    });
    await evaluateWith(client, result());
    expect(RULE_TUNING_INVESTIGATE_TOOL_ID).toBe('investigate-rule.get_alerts_by_ids');
    expect(seen[0]).toContain(RULE_TUNING_INVESTIGATE_TOOL_ID);
    expect(seen[0]).not.toContain('security.create_detection_rule');
  });
});

describe('failed calls of the graded tool', () => {
  const expectUnscored = (
    res: { score?: number | null; label?: string | null; explanation?: string | null },
    failed: number
  ) => {
    expect(res.score).toBeNull();
    expect(res.label).toBe('unavailable');
    expect(res.explanation).toContain(`${failed} call(s) of ${RULE_TUNING_INVESTIGATE_TOOL_ID}`);
    expect(res.explanation).toContain('failed');
  };

  it('counts failures by span status, which every trace index maps', async () => {
    const seen: string[] = [];
    await evaluateWith(
      esWith((q) => {
        seen.push(q);
        return counts(1, 1);
      }),
      result()
    );
    expect(seen[0]).toContain('status.code == "Error"');
    expect(seen[0]).not.toContain('error.type');
  });

  it('scores 1 when one call succeeded and others failed', async () => {
    const res = await evaluateWith(
      esWith(() => counts(3, 3, 2)),
      result()
    );
    expect(res.score).toBe(1);
  });

  it('leaves the rule unscored when every call of a finished run failed', async () => {
    const res = await evaluateWith(
      finishedWith(() => counts(4, 2, 2)),
      result()
    );
    expectUnscored(res, 2);
  });

  it.each([
    ['trace', 'trace.id'],
    ['conversation', 'conversation.id'],
  ])('takes a success on one key over a failure on the %s key', async (_, key) => {
    const client = esWith((q) => (q.includes(key) ? counts(1, 1, 1) : counts(1, 1)));
    expect((await evaluateWith(client, result())).score).toBe(1);
  });

  it('keeps the failure when the other key holds other tool spans only', async () => {
    const client = esWith((q) => {
      if (q.includes('agent_runs')) return runSpans(1, 2);
      return q.includes('trace.id') ? counts(1, 1, 1) : counts(3, 0);
    });
    expectUnscored(await evaluateWith(client, result()), 1);
  });

  it('recounts a finished run and takes a success that arrived late', async () => {
    let finished = false;
    const client = esWith((q) => {
      if (q.includes('agent_runs')) {
        finished = true;
        return runSpans(1, 2);
      }
      return finished ? counts(2, 2, 1) : counts(1, 1, 1);
    });
    expect((await evaluateWith(client, result())).score).toBe(1);
  });

  it.each([
    ['the run is not finished', () => runSpans(0, 1), () => counts(1, 1, 1)],
    ['the recount sees no call', () => runSpans(1, 2), undefined],
  ])('is never 0 when %s', async (_, run, count) => {
    let finished = false;
    const client = esWith((q) => {
      if (q.includes('agent_runs')) {
        finished = true;
        return run();
      }
      if (count) return count();
      return finished ? counts(0, 0) : counts(1, 1, 1);
    });
    expectUnscored(await evaluateWith(client, result()), 1);
  });

  it('keeps the failed count when the recount cannot be read', async () => {
    let finished = false;
    const client = esWith((q) => {
      if (q.includes('agent_runs')) {
        finished = true;
        return runSpans(1, 2);
      }
      if (finished) throw new Error('es down');
      return counts(1, 1, 1);
    });
    expectUnscored(await evaluateWith(client, result()), 1);
  });

  it('scores 1 on a partial count with a successful call', async () => {
    const client = esWith(() => ({ ...counts(2, 2, 1), is_partial: true }));
    expect((await evaluateWith(client, result())).score).toBe(1);
  });

  it('is unmeasured on a partial count that holds failed calls only', async () => {
    const client = esWith((q) =>
      q.includes('agent_runs') ? runSpans(1, 2) : { ...counts(1, 1, 1), is_partial: true }
    );
    const res = await evaluateWith(client, result());
    expect(res.score).toBeNull();
    expect(res.explanation).toContain('A trace lookup for tool spans failed');
  });
});

describe('assertToolSpansReachable', () => {
  it('passes when spans are reachable on the first key', async () => {
    await expect(
      assertToolSpansReachable({ traceEsClient: esWith(() => spans(4)), probe: result(), log })
    ).resolves.toBeUndefined();
  });

  it('passes when only the conversation-id key reaches spans', async () => {
    const client = esWith((q) => (q.includes('trace.id') ? spans(0) : spans(2)));
    await expect(
      assertToolSpansReachable({ traceEsClient: client, probe: result(), log })
    ).resolves.toBeUndefined();
  });

  it('THROWS when no key reaches a span — arming evaluators here would be dishonest', async () => {
    await expect(
      assertToolSpansReachable({ traceEsClient: esWith(() => spans(0)), probe: result(), log })
    ).rejects.toThrow(/No agent TOOL spans are reachable/);
  });

  it('THROWS when the probe carried no join keys at all', async () => {
    // A probe with neither key cannot prove anything, so setup must fail rather than
    // pass vacuously and leave every trace evaluator N/A-ing the whole run.
    await expect(
      assertToolSpansReachable({
        traceEsClient: esWith(() => spans(9)),
        probe: result({ traceId: undefined, stepExecutions: [] as never }),
        log,
      })
    ).rejects.toThrow(/no join keys at all/);
  });
});

describe('createToolRoutingEvaluator with a catalog probe', () => {
  const catalogFetch = (results: Array<{ id: string; tool_ids?: string[] }>) =>
    jest.fn(async () => ({ results })) as unknown as HttpHandler;

  const failingCatalogFetch = () =>
    jest.fn(async () => {
      throw new Error('503 Service Unavailable');
    }) as unknown as HttpHandler;

  const evaluateWithCatalog = (
    fetch: HttpHandler,
    client: EsClient,
    output: RuleTuningVerdict = result()
  ) =>
    createToolRoutingEvaluator({ traceEsClient: client, log, fetch, recountDelayMs: 0 }).evaluate({
      input: {},
      output,
      expected: {},
      metadata: undefined,
    } as never);

  it('scores 0 as REAL when the catalog carries the graded tool but the run never called it', async () => {
    const res = await evaluateWithCatalog(
      catalogFetch([{ id: 'find-security-rules', tool_ids: [RULE_TUNING_INVESTIGATE_TOOL_ID] }]),
      finishedWith(() => counts(41, 0))
    );

    expect(res.score).toBe(0);
    expect(res.explanation).toContain('a real 0');
  });

  it('reports UNMEASURED (not 0) when the stack does not carry the graded tool', async () => {
    // The skill is absent from the eval stack's catalog, so every
    // example scored a 0 that said nothing about the workflow.
    const res = await evaluateWithCatalog(
      catalogFetch([{ id: 'find-security-rules' }]),
      finishedWith(() => counts(41, 0))
    );

    expect(res.score).toBeNull();
    expect(res.label).toBe('unavailable');
    expect(res.explanation).toContain('absent from this stack');
    expect(res.explanation).toContain(RULE_TUNING_INVESTIGATE_TOOL_ID);
  });

  it('is unmeasured when the catalog cannot be read', async () => {
    const res = await evaluateWithCatalog(
      failingCatalogFetch(),
      finishedWith(() => counts(41, 0))
    );

    expect(res.score).toBeNull();
    expect(res.label).toBe('unavailable');
    expect(res.explanation).toContain('could not be read');
  });

  it('is unmeasured when there is no way to read the catalog', async () => {
    const res = await createToolRoutingEvaluator({
      traceEsClient: finishedWith(() => counts(41, 0)),
      log,
      recountDelayMs: 0,
    }).evaluate({ input: {}, output: result(), expected: {}, metadata: undefined } as never);

    expect(res.score).toBeNull();
    expect(res.label).toBe('unavailable');
  });

  it('still scores 1 when the graded tool was called, without reading the catalog', async () => {
    const fetch = catalogFetch([{ id: 'find-security-rules' }]);
    const res = await evaluateWithCatalog(
      fetch,
      esWith(() => counts(41, 3))
    );

    expect(res.score).toBe(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reads the catalog once per evaluator across examples', async () => {
    const fetch = catalogFetch([{ id: 'find-security-rules' }]);
    const evaluator = createToolRoutingEvaluator({
      traceEsClient: finishedWith(() => counts(5, 0)),
      log,
      fetch,
      recountDelayMs: 0,
    });
    const args = { input: {}, output: result(), expected: {}, metadata: undefined } as never;

    await evaluator.evaluate(args);
    await evaluator.evaluate(args);

    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('reads the catalog again after a failed read, so a later 0 still counts', async () => {
    const fetch = jest
      .fn()
      .mockRejectedValueOnce(new Error('503 Service Unavailable'))
      .mockResolvedValue({
        results: [{ id: 'find-security-rules', tool_ids: [RULE_TUNING_INVESTIGATE_TOOL_ID] }],
      });
    const evaluator = createToolRoutingEvaluator({
      traceEsClient: finishedWith(() => counts(5, 0)),
      log,
      fetch: fetch as unknown as HttpHandler,
      recountDelayMs: 0,
    });
    const args = { input: {}, output: result(), expected: {}, metadata: undefined } as never;

    const scores = [];
    for (let i = 0; i < 3; i++) {
      scores.push((await evaluator.evaluate(args)).score);
    }

    expect(scores).toEqual([null, 0, 0]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
