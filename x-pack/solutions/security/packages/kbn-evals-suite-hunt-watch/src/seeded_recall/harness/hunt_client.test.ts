/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KbnClient } from '@kbn/kbn-client';
import type { ToolingLog } from '@kbn/tooling-log';
import {
  HuntWatchClient,
  candidatesMatchBatch,
  isTerminal,
  redactCredentials,
} from './hunt_client';
import { HUNT_WATCH_SPACE_ENV } from './space';

interface Req {
  path: string;
  method?: string;
  query?: Record<string, unknown>;
  body?: { report_ids: string[] };
}

const log = {
  info: jest.fn(),
  error: jest.fn(),
  warning: jest.fn(),
  debug: jest.fn(),
} as unknown as ToolingLog;

const coordinatorOutput = (hitId: string) => ({
  status: 'tier1_only',
  run_id: 'run',
  tier1: {
    status: 'environment_hits_found',
    hits: [{ id: hitId, index: 'logs-x', matched: { ioc: { value: 'evil.example' } } }],
  },
  completeness: 'complete',
});

/**
 * Fake server with the semantics the real routes have (verified against
 * get_child_workflow_executions.ts): `/children` returns summaries with NO
 * step output and NO context; the output only comes from
 * `/executions/{id}?includeOutput&includeInput`.
 */
const makeServer = ({
  sweepStatuses = ['completed'],
  children,
}: {
  sweepStatuses?: string[];
  children: Array<{
    executionId: string;
    reportId: string;
    output?: unknown;
    conversationId?: string;
  }>;
}) => {
  const requests: Req[] = [];
  let sweepPolls = 0;
  const request = jest.fn(async (req: Req) => {
    requests.push(req);
    // The real router resolves the active space from a `/s/<id>` prefix.
    const path = req.path.replace(/^\/s\/[^/]+/, '');
    if (path === '/internal/alertzero/hunt/candidates') {
      return { data: { ids: req.body?.report_ids ?? [], skipped: [] } };
    }
    if (path === '/api/workflows/workflow/worker-1/executions') return { data: { results: [] } };
    if (path.endsWith('/run')) return { data: { workflowExecutionId: 'sweep-1' } };
    if (path === '/api/workflows/executions/sweep-1/children') {
      return {
        data: children.map((c) => ({
          workflowId: 'system-security-hunt-execute',
          executionId: c.executionId,
          status: 'completed',
          stepExecutions: [{ stepId: 'read_hunt_result' }], // no output: stripped server-side
        })),
      };
    }
    if (path === '/api/workflows/executions/sweep-1') {
      const status = sweepStatuses[Math.min(sweepPolls++, sweepStatuses.length - 1)];
      return { data: { status } };
    }
    const child = children.find((c) => path === `/api/workflows/executions/${c.executionId}`);
    if (child) {
      const full = req.query?.includeOutput === true && req.query?.includeInput === true;
      return {
        data: {
          status: 'completed',
          context: full
            ? {
                inputs: {
                  reportId: child.reportId,
                  ...(child.conversationId && {
                    investigationConversationId: child.conversationId,
                  }),
                },
              }
            : undefined,
          // Real shape (current main): `run_hunt_coordinator` returns only the async run
          // envelope; the coordinator body arrives through the `read_hunt_result` step,
          // which runs once per poll iteration — earlier reads see `running`, and only
          // the completed read carries `data.result` (a child with no `output` models a
          // run whose read never completed).
          stepExecutions: [
            {
              stepId: 'run_hunt_coordinator',
              output: { run_id: 'run', state: 'running', result_attachment_id: 'att-1' },
            },
            { stepId: 'read_hunt_result', output: { data: { state: 'running' } } },
            ...(child.output === undefined
              ? []
              : [
                  {
                    stepId: 'read_hunt_result',
                    output: full
                      ? { data: { state: 'completed', result: child.output } }
                      : undefined,
                  },
                ]),
          ],
        },
      };
    }
    throw new Error(`unexpected request ${req.method} ${req.path}`);
  });
  const refresh = jest.fn(async (_p: { index: string }) => ({}));
  const deleteByQuery = jest.fn(async (_p: unknown) => ({}));
  const client = new HuntWatchClient({ request } as unknown as KbnClient, log, {
    huntWorkerWorkflowId: 'worker-1',
    esClient: { indices: { refresh }, deleteByQuery },
    pollIntervalMs: 1,
    maxWaitMs: 50,
  });
  return { client, requests, request, refresh, deleteByQuery };
};

describe('HuntWatchClient.ingestThreatReport', () => {
  it('sends the document with nested objects, because the hunt reads _source nested', async () => {
    const request = jest.fn(async (_req: Record<string, unknown>) => ({
      data: { reportId: 'r1' },
    }));
    const client = new HuntWatchClient({ request } as unknown as KbnClient, log, {
      huntWorkerWorkflowId: 'worker-1',
      esClient: { indices: { refresh: jest.fn() }, deleteByQuery: jest.fn() },
    });
    await client.ingestThreatReport({
      'content.body_text': 'text',
      'extracted.iocs': [{ type: 'domain', value: 'a.example' }],
    });
    expect(request.mock.calls[0][0].body).toEqual({
      document: {
        content: { body_text: 'text' },
        extracted: { iocs: [{ type: 'domain', value: 'a.example' }] },
      },
    });
  });
});

describe('HuntWatchClient.deleteReports', () => {
  it('deletes exactly the ingested ids from the reports index', async () => {
    const { client, deleteByQuery } = makeServer({ children: [] });
    await client.deleteReports(['rep-1', 'rep-2']);
    expect(deleteByQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        index: '.kibana-threat-reports',
        query: { ids: { values: ['rep-1', 'rep-2'] } },
        refresh: true,
      })
    );
  });

  it('does nothing when nothing was ingested', async () => {
    const { client, deleteByQuery } = makeServer({ children: [] });
    await client.deleteReports([]);
    expect(deleteByQuery).not.toHaveBeenCalled();
  });
});

describe('isTerminal (B8)', () => {
  it.each(['completed', 'failed', 'cancelled', 'skipped', 'timed_out'])('%s is terminal', (s) => {
    expect(isTerminal(s)).toBe(true);
  });
  it.each(['running', 'pending', 'waiting', undefined, 'succeeded', 'finished'])(
    '%s is not',
    (s) => {
      expect(isTerminal(s)).toBe(false);
    }
  );
});

describe('HuntWatchClient.runHunts', () => {
  it('B1: reads each child via the execution route with includeInput/includeOutput and keys runs by reportId', async () => {
    const { client, requests } = makeServer({
      children: [
        { executionId: 'c1', reportId: 'rep-1', output: coordinatorOutput('d1') },
        { executionId: 'c2', reportId: 'rep-2', output: coordinatorOutput('d2') },
      ],
    });
    const { runs, invalidBatches } = await client.runHunts(['rep-1', 'rep-2']);
    expect(invalidBatches).toEqual([]);
    expect([...runs.keys()]).toEqual(['rep-1', 'rep-2']);
    expect(runs.get('rep-1')?.tier1_hits).toEqual([{ _id: 'd1', _index: 'logs-x' }]);
    const childReads = requests.filter((r) => /executions\/c[12]$/.test(r.path));
    expect(childReads).toHaveLength(2);
    for (const r of childReads)
      expect(r.query).toEqual({ includeInput: true, includeOutput: true });
  });

  it("keeps each hunt's Investigation conversation id, the key its model-call cost joins on", async () => {
    const { client } = makeServer({
      children: [
        {
          executionId: 'c1',
          reportId: 'rep-1',
          output: coordinatorOutput('d1'),
          conversationId: 'conv-1',
        },
        { executionId: 'c2', reportId: 'rep-2', output: coordinatorOutput('d2') },
      ],
    });
    const { conversationIds } = await client.runHunts(['rep-1', 'rep-2']);
    expect([...conversationIds]).toEqual([['rep-1', 'conv-1']]);
  });

  it('keeps the conversation id of a hunt that left no output, so its cost still joins', async () => {
    const { client } = makeServer({
      children: [{ executionId: 'c1', reportId: 'rep-1', conversationId: 'conv-1' }],
    });
    const { runs, conversationIds } = await client.runHunts(['rep-1']);
    expect(runs.has('rep-1')).toBe(false);
    expect(conversationIds.get('rep-1')).toBe('conv-1');
  });

  it('B8: a sweep that reports `completed` is read immediately, not polled to the deadline', async () => {
    const { client, requests } = makeServer({
      sweepStatuses: ['running', 'running', 'completed'],
      children: [{ executionId: 'c1', reportId: 'rep-1', output: coordinatorOutput('d1') }],
    });
    // One millisecond per reading, so the deadline does not depend on machine speed.
    let clock = 0;
    const now = jest.spyOn(Date, 'now').mockImplementation(() => clock++);
    try {
      const { runs } = await client.runHunts(['rep-1']);
      expect(runs.size).toBe(1);
    } finally {
      now.mockRestore();
    }
    const statusReads = requests.filter((r) => r.path.endsWith('/executions/sweep-1'));
    expect(statusReads).toHaveLength(3);
  });

  it('returns the sweep terminal status per report so a failed sweep is not read as a parse problem', async () => {
    const { client } = makeServer({ sweepStatuses: ['failed'], children: [] });
    const { runs, sweepStatusByReport } = await client.runHunts(['rep-1', 'rep-2']);
    expect(runs.size).toBe(0);
    expect([...sweepStatusByReport]).toEqual([
      ['rep-1', 'failed'],
      ['rep-2', 'failed'],
    ]);
  });

  it('reports `completed` for a sweep that finished', async () => {
    const { client } = makeServer({
      children: [{ executionId: 'c1', reportId: 'rep-1', output: coordinatorOutput('d1') }],
    });
    const { sweepStatusByReport } = await client.runHunts(['rep-1']);
    expect(sweepStatusByReport.get('rep-1')).toBe('completed');
  });

  it('B8: records the failure at the deadline when the sweep never terminates', async () => {
    const { client } = makeServer({ sweepStatuses: ['running'], children: [] });
    const { failureByReport } = await client.runHunts(['rep-1']);
    expect(failureByReport.get('rep-1')).toMatch(/did not reach a terminal status/);
  });

  it('B8: refreshes the reports index before the candidates call', async () => {
    const { client, requests, request, refresh } = makeServer({
      children: [{ executionId: 'c1', reportId: 'rep-1', output: coordinatorOutput('d1') }],
    });
    await client.runHunts(['rep-1']);
    expect(refresh).toHaveBeenCalledWith({ index: '.kibana-threat-reports' });
    expect(requests[0].path).toBe('/s/default/internal/alertzero/hunt/candidates');
    expect(refresh.mock.invocationCallOrder[0]).toBeLessThan(request.mock.invocationCallOrder[0]);
  });

  it('a child whose output is not a coordinator response is absent from runs (caller marks it INVALID)', async () => {
    const { client } = makeServer({
      children: [
        { executionId: 'c1', reportId: 'rep-1', output: { status: 'failed', error: 'boom' } },
        { executionId: 'c2', reportId: 'rep-2', output: coordinatorOutput('d2') },
      ],
    });
    const { runs } = await client.runHunts(['rep-1', 'rep-2']);
    expect([...runs.keys()]).toEqual(['rep-2']);
  });

  it('a child whose attachment read never completed (async run unfinished) is absent from runs', async () => {
    // Since the coordinator went async, a hunt can still be polling when the
    // sweep ends: no `read_hunt_result` step ever saw state `completed`, so
    // there is no coordinator body to read at all.
    const { client } = makeServer({
      children: [
        { executionId: 'c1', reportId: 'rep-1' },
        { executionId: 'c2', reportId: 'rep-2', output: coordinatorOutput('d2') },
      ],
    });
    const { runs } = await client.runHunts(['rep-1', 'rep-2']);
    expect([...runs.keys()]).toEqual(['rep-2']);
  });

  it('a candidates violation makes an invalid batch and never triggers the Worker', async () => {
    const requests: Req[] = [];
    const request = jest.fn(async (req: Req) => {
      requests.push(req);
      return { data: { ids: [], skipped: [{ id: 'rep-1', reason: 'not_found' }] } };
    });
    const client = new HuntWatchClient({ request } as unknown as KbnClient, log, {
      huntWorkerWorkflowId: 'worker-1',
      esClient: { indices: { refresh: async () => ({}) }, deleteByQuery: async () => ({}) },
    });
    const { runs, invalidBatches } = await client.runHunts(['rep-1']);
    expect(runs.size).toBe(0);
    expect(invalidBatches).toHaveLength(1);
    expect(invalidBatches[0].batch).toEqual(['rep-1']);
    expect(requests.some((r) => r.path.endsWith('/run'))).toBe(false);
  });

  it('an unstamped (not_usable) report invalidates its batch and never triggers the Worker', async () => {
    // Regression: the hunt-usable bar requires lineage.extraction_method; a
    // report the route reports not_usable must surface as an INVALID batch,
    // not a hunt over a shrunk batch.
    const request = jest.fn(async (req: Req) => {
      if (req.path.endsWith('/internal/alertzero/hunt/candidates')) {
        return { data: { ids: ['rep-0'], skipped: [{ id: 'rep-1', reason: 'not_usable' }] } };
      }
      throw new Error('sweep must not run for an invalid batch');
    });
    const client = new HuntWatchClient({ request } as unknown as KbnClient, log, {
      huntWorkerWorkflowId: 'worker-1',
      esClient: { indices: { refresh: async () => ({}) }, deleteByQuery: async () => ({}) },
    });
    const { runs, invalidBatches } = await client.runHunts(['rep-0', 'rep-1']);
    expect(runs.size).toBe(0);
    expect(invalidBatches).toHaveLength(1);
    expect(invalidBatches[0].response.skipped).toEqual([{ id: 'rep-1', reason: 'not_usable' }]);
  });

  it('batches at the route cap of 10 and serializes the sweeps', async () => {
    const ids = Array.from({ length: 23 }, (_, i) => `rep-${i}`);
    const batches: string[][] = [];
    const request = jest.fn(async (req: Req) => {
      if (req.path.endsWith('/internal/alertzero/hunt/candidates')) {
        batches.push(req.body?.report_ids ?? []);
        return { data: { ids: req.body?.report_ids ?? [], skipped: [] } };
      }
      if (req.path.endsWith('/worker-1/executions')) return { data: { results: [] } };
      if (req.path.endsWith('/run')) return { data: { workflowExecutionId: 'sweep-1' } };
      if (req.path.endsWith('/children')) return { data: [] };
      return { data: { status: 'completed' } };
    });
    const client = new HuntWatchClient({ request } as unknown as KbnClient, log, {
      huntWorkerWorkflowId: 'worker-1',
      esClient: { indices: { refresh: async () => ({}) }, deleteByQuery: async () => ({}) },
      pollIntervalMs: 1,
    });
    await client.runHunts(ids);
    expect(batches.map((b) => b.length)).toEqual([10, 10, 3]);
  });

  it('a same-length candidates response with a foreign id invalidates the batch', async () => {
    // Regression: the old guard compared lengths only, so a response
    // that swapped one requested id for a foreign one passed the control.
    const request = jest.fn(async (req: Req) => {
      if (req.path.endsWith('/internal/alertzero/hunt/candidates')) {
        return { data: { ids: ['rep-0', 'foreign-9'], skipped: [] } };
      }
      throw new Error('sweep must not run for an invalid batch');
    });
    const client = new HuntWatchClient({ request } as unknown as KbnClient, log, {
      huntWorkerWorkflowId: 'worker-1',
      esClient: { indices: { refresh: async () => ({}) }, deleteByQuery: async () => ({}) },
    });
    const { runs, invalidBatches } = await client.runHunts(['rep-0', 'rep-1']);
    expect(runs.size).toBe(0);
    expect(invalidBatches).toHaveLength(1);
  });

  it('a same-length candidates response with a duplicate id invalidates the batch', async () => {
    const request = jest.fn(async (req: Req) => {
      if (req.path.endsWith('/internal/alertzero/hunt/candidates')) {
        return { data: { ids: ['rep-0', 'rep-0'], skipped: [] } };
      }
      throw new Error('sweep must not run for an invalid batch');
    });
    const client = new HuntWatchClient({ request } as unknown as KbnClient, log, {
      huntWorkerWorkflowId: 'worker-1',
      esClient: { indices: { refresh: async () => ({}) }, deleteByQuery: async () => ({}) },
    });
    const { runs, invalidBatches } = await client.runHunts(['rep-0', 'rep-1']);
    expect(runs.size).toBe(0);
    expect(invalidBatches).toHaveLength(1);
  });
});

describe('HuntWatchClient space-scoped requests', () => {
  const SPACE = 'hunt-watch-eis';
  beforeEach(() => {
    process.env.HUNT_WATCH_SPACE_ID = SPACE;
  });
  afterEach(() => {
    delete process.env.HUNT_WATCH_SPACE_ID;
  });

  it('sends ingest, candidates, trigger and execution reads to the suite space', async () => {
    const { client, requests } = makeServer({
      children: [{ executionId: 'child-1', reportId: 'r1', output: coordinatorOutput('h1') }],
    });
    await client.runHunts(['r1']);

    const prefix = `/s/${SPACE}`;
    expect(requests.map((r) => r.path)).toEqual([
      `${prefix}/internal/alertzero/hunt/candidates`,
      `${prefix}/api/workflows/workflow/worker-1/executions`,
      `${prefix}/api/workflows/workflow/worker-1/run`,
      `${prefix}/api/workflows/executions/sweep-1`,
      `${prefix}/api/workflows/executions/sweep-1/children`,
      `${prefix}/api/workflows/executions/child-1`,
    ]);
  });

  it('URL-encodes the space id', async () => {
    process.env[HUNT_WATCH_SPACE_ENV] = 'hunt watch';
    const request = jest.fn(async (_req: Record<string, unknown>) => ({
      data: { reportId: 'r1' },
    }));
    const client = new HuntWatchClient({ request } as unknown as KbnClient, log, {
      huntWorkerWorkflowId: 'worker-1',
      esClient: { indices: { refresh: jest.fn() }, deleteByQuery: jest.fn() },
    });
    await client.ingestThreatReport({});
    expect(request.mock.calls[0][0].path).toBe(
      '/s/hunt%20watch/internal/threat_intel/ingest_threat_report'
    );
  });
});

describe('candidatesMatchBatch (per-batch ids == batch control)', () => {
  const ok = { ids: ['a', 'b'], skipped: [] };
  it('an exact set matches', () => {
    expect(candidatesMatchBatch(['a', 'b'], ok)).toBe(true);
  });
  it('order does not matter', () => {
    expect(candidatesMatchBatch(['b', 'a'], ok)).toBe(true);
  });
  it('a foreign id of the same length fails', () => {
    expect(candidatesMatchBatch(['a', 'c'], ok)).toBe(false);
  });
  it('a duplicate id of the same length fails', () => {
    expect(candidatesMatchBatch(['a', 'a'], { ids: ['a', 'b'], skipped: [] })).toBe(false);
    expect(candidatesMatchBatch(['a', 'b'], { ids: ['a', 'a'], skipped: [] })).toBe(false);
  });
  it('a length mismatch or any skipped entry fails', () => {
    expect(candidatesMatchBatch(['a'], ok)).toBe(false);
    expect(
      candidatesMatchBatch(['a', 'b'], {
        ids: ['a', 'b'],
        skipped: [{ id: 'a', reason: 'not_usable' }],
      })
    ).toBe(false);
  });
  it('a valid skip reason still invalidates the batch (the suite builds all-eligible batches)', () => {
    for (const reason of ['not_found', 'not_usable', 'open_proposal'] as const) {
      expect(
        candidatesMatchBatch(['a', 'b'], {
          ids: ['a'],
          skipped: [{ id: 'b', reason }],
        })
      ).toBe(false);
    }
  });
});

/**
 * A Worker with `concurrency: { strategy: drop, max: 1 }`: the slot list is what
 * the executions route returns, and a trigger that arrives while the slot is
 * held still returns an execution id, which ends `skipped` with no steps. A sweep
 * that hangs holds the slot until it is cancelled.
 */
const makeWorkerServer = ({
  holders = [[]],
  drops = 0,
  childStatus = 'completed',
  withResult = true,
  hangs = 0,
  cancelFails = false,
  budgets = {},
}: {
  hangs?: number;
  cancelFails?: boolean;
  budgets?: { slotWaitBudgetMs?: number; sweepBudgetMs?: number; maxWaitMs?: number };
  holders?: string[][];
  drops?: number;
  childStatus?: string;
  withResult?: boolean;
}) => {
  const events: string[] = [];
  let listCalls = 0;
  let triggers = 0;
  const hanging = new Set<string>();
  const request = jest.fn(async (req: Req) => {
    const path = req.path.replace(/^\/s\/[^/]+/, '');
    if (path === '/internal/alertzero/hunt/candidates') {
      return { data: { ids: req.body?.report_ids ?? [], skipped: [] } };
    }
    if (path === '/api/workflows/workflow/worker-1/executions') {
      const held = [...holders[Math.min(listCalls++, holders.length - 1)], ...hanging];
      events.push(`list:${held.join(',')}`);
      // Like the real route: without a recognised `statuses` filter, finished runs are listed too.
      const statuses = req.query?.statuses as string[] | undefined;
      const all = [
        { id: 'done-1', status: 'completed' },
        ...held.map((id) => ({ id, status: 'running' })),
      ];
      return { data: { results: all.filter((e) => !statuses || statuses.includes(e.status)) } };
    }
    if (path === '/api/workflows/workflow/worker-1/run') {
      events.push('run');
      const id = `sweep-${++triggers}`;
      if (triggers <= hangs) hanging.add(id);
      return { data: { workflowExecutionId: id } };
    }
    const cancel = /^\/api\/workflows\/executions\/([^/]+)\/cancel$/.exec(path);
    if (cancel && req.method === 'POST') {
      events.push(`cancel:${cancel[1]}`);
      if (cancelFails) throw new Error('503 sent ApiKey c2VjcmV0OmtleQ==');
      hanging.delete(cancel[1]);
      return { data: undefined };
    }
    const sweep = /executions\/sweep-(\d+)(\/children)?$/.exec(path);
    if (sweep) {
      const dropped = Number(sweep[1]) <= drops;
      if (sweep[2]) {
        return {
          data: dropped ? [] : [{ workflowId: 'system-security-hunt-execute', executionId: 'c1' }],
        };
      }
      if (Number(sweep[1]) <= hangs) {
        return { data: { status: hanging.has(`sweep-${sweep[1]}`) ? 'running' : 'cancelled' } };
      }
      return {
        data: dropped
          ? { status: 'skipped', stepExecutions: [] }
          : { status: 'completed', stepExecutions: [{ stepId: 'hunt', status: 'completed' }] },
      };
    }
    return {
      data: {
        status: childStatus,
        error: { message: 'connector failed, sent ApiKey c2VjcmV0OmtleQ==' },
        context: { inputs: { reportId: 'rep-1' } },
        stepExecutions: [
          { stepId: 'run_hunt_coordinator', status: 'completed' },
          ...(withResult
            ? [
                {
                  stepId: 'read_hunt_result',
                  status: 'completed',
                  output: { data: { state: 'completed', result: coordinatorOutput('d1') } },
                },
              ]
            : []),
        ],
      },
    };
  });
  const warning = jest.fn();
  const client = new HuntWatchClient(
    { request } as unknown as KbnClient,
    { ...log, warning } as unknown as ToolingLog,
    {
      huntWorkerWorkflowId: 'worker-1',
      esClient: { indices: { refresh: jest.fn() }, deleteByQuery: jest.fn() },
      pollIntervalMs: 1,
      maxWaitMs: 50,
      slotWaitBudgetMs: 30,
      ...budgets,
    }
  );
  return { client, events, warning };
};

describe('HuntWatchClient.runHunts and the single concurrency slot', () => {
  it('does not trigger until no Worker sweep holds the slot', async () => {
    const { client, events } = makeWorkerServer({ holders: [['sched'], ['sched'], []] });
    const { runs } = await client.runHunts(['rep-1']);
    expect(events).toEqual(['list:sched', 'list:sched', 'list:', 'run']);
    expect(runs.has('rep-1')).toBe(true);
  });

  it('triggers again when a scheduled sweep appears late and takes the slot first', async () => {
    const { client, events } = makeWorkerServer({ holders: [[], ['sched'], []], drops: 1 });
    const { runs, sweepStatusByReport } = await client.runHunts(['rep-1']);
    // Neither the other sweep nor our dropped or finished ones are cancelled.
    expect(events).toEqual(['list:', 'run', 'list:sched', 'list:', 'run']);
    expect(runs.has('rep-1')).toBe(true);
    expect(sweepStatusByReport.get('rep-1')).toBe('completed');
  });

  // Two batches: eleven reports, ten per trigger.
  const elevenReports = Array.from({ length: 11 }, (_, i) => `rep-${i + 1}`);

  it('stops triggering once the slot-wait budget is gone and names every unhunted report', async () => {
    const { client, events } = makeWorkerServer({ holders: [['stuck-1']] });
    const first = await client.runHunts(elevenReports);
    const later = await client.runHunts(['rep-12']);
    expect(events).not.toContain('run');
    expect([...first.failureByReport.keys()]).toEqual(elevenReports);
    expect(first.failureByReport.get('rep-11')).toMatch(/stuck-1.*concurrency slot/);
    expect(later.failureByReport.get('rep-12')).toBe(first.failureByReport.get('rep-1'));
  });

  it('shares one slot-wait budget across sweeps', async () => {
    const { client, events } = makeWorkerServer({
      holders: [...Array(10).fill(['sched']), [], ['stuck-2']],
      budgets: { slotWaitBudgetMs: 60_000 },
    });
    const spy = jest.spyOn(Date, 'now');
    let now = 0;
    spy.mockImplementation(() => (now += 4_000));
    try {
      const { failureByReport } = await client.runHunts(elevenReports);
      expect(events.filter((e) => e === 'run')).toHaveLength(1);
      expect(failureByReport.get('rep-11')).toContain('stuck-2');
      // The second wait gets only what the first one left.
      expect(events.filter((e) => e === 'list:stuck-2').length).toBeLessThan(8);
    } finally {
      spy.mockRestore();
    }
  });

  it('records a sweep that is dropped every time and goes on to the next batch', async () => {
    const { client } = makeWorkerServer({ drops: 3 });
    const { failureByReport, sweepStatusByReport } = await client.runHunts(elevenReports);
    expect(failureByReport.get('rep-1')).toMatch(/sweep-3 was dropped/);
    expect(failureByReport.has('rep-11')).toBe(false);
    expect(sweepStatusByReport.get('rep-11')).toBe('completed');
  });

  it('cancels a sweep that never finishes, so the next batch gets the slot', async () => {
    const { client, events } = makeWorkerServer({ hangs: 1 });
    const { failureByReport, sweepStatusByReport } = await client.runHunts(elevenReports);
    expect(failureByReport.get('rep-1')).toMatch(/sweep-1 did not reach a terminal status/);
    expect(events).toEqual(['list:', 'run', 'cancel:sweep-1', 'list:', 'run']);
    expect(sweepStatusByReport.get('rep-11')).toBe('completed');
  });

  it('keeps the run going when the cancel request fails, and logs why without credentials', async () => {
    const { client, warning } = makeWorkerServer({ hangs: 1, cancelFails: true });
    const { failureByReport } = await client.runHunts(elevenReports);
    expect(failureByReport.get('rep-1')).toMatch(/sweep-1 did not reach a terminal status/);
    expect(failureByReport.get('rep-11')).toMatch(/sweep-1.*concurrency slot/);
    const logged = warning.mock.calls.map(([m]) => String(m)).join('\n');
    expect(logged).toMatch(/cancelling sweep sweep-1 failed: .*503/);
    expect(logged).not.toContain('c2VjcmV0OmtleQ');
  });

  it('stops triggering once the sweep time budget is gone', async () => {
    const { client, events } = makeWorkerServer({ hangs: 99, budgets: { sweepBudgetMs: 20 } });
    const { failureByReport } = await client.runHunts(elevenReports);
    expect(events.filter((e) => e === 'run')).toHaveLength(1);
    expect(events).toContain('cancel:sweep-1');
    expect(failureByReport.get('rep-11')).toMatch(/sweep time budget/);
  });

  it('logs why a hunt left no result, without credentials', async () => {
    const { client, warning } = makeWorkerServer({ childStatus: 'failed', withResult: false });
    await client.runHunts(['rep-1']);
    const logged = warning.mock.calls.map(([m]) => String(m)).join('\n');
    expect(logged).toContain('no result for report rep-1');
    expect(logged).toContain('sweep sweep-1 (completed)');
    expect(logged).toContain('hunt c1 (failed)');
    expect(logged).toContain('run_hunt_coordinator:completed');
    expect(logged).toContain('connector failed');
    expect(logged).not.toContain('c2VjcmV0OmtleQ');
  });
});

describe('redactCredentials', () => {
  it.each([
    ['sent ApiKey abc123==', 'abc123'],
    ['ApiKey: abc123', 'abc123'],
    ['Authorization: Bearer abc.def', 'abc.def'],
    ['body {"api_key":"abc123"}', 'abc123'],
    ['login failed password=hunter2&x=1', 'hunter2'],
    ['{"password": "two words"}', 'two words'],
    ['GET https://elastic:s3cr@t@host:9200/_search failed', 's3cr'],
    ['body {\\"api_key\\":\\"abc123\\"}', 'abc123'],
    ['body {\\"password\\":\\"two words\\"}', 'words'],
    ['Authorization: Bearer "abc123"', 'abc123'],
  ])('removes the secret from %s', (text, secret) => {
    const redacted = redactCredentials(text);
    expect(redacted).not.toContain(secret);
    expect(redacted).toContain('REDACTED');
  });

  it.each([
    'connector failed: request timed out',
    'the api key is missing',
    'password must not be empty',
    'max_tokens: 4096 exceeded',
    'GET https://host:9200/a@b failed',
    'mail ops@example.com about rule_id: 42',
  ])('leaves %s unchanged', (text) => {
    expect(redactCredentials(text)).toBe(text);
  });
});
