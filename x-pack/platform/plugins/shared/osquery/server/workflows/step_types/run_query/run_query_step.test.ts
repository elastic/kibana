/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ExecutionError } from '@kbn/workflows/server';
import { OSQUERY_MAX_AGENTS_HEADER } from '../../../../common/constants';
import {
  DEADLINE_READ_GRACE_POLLS,
  MAX_WAIT_MS,
  POLL_POLICY,
  RESULTS_GRACE_MS,
  RESULTS_GRACE_POLL_MS,
  TARGET_AGENT_LIMIT,
} from '../../../../common/workflows/contract/budget';
import {
  agentLimitMessage,
  NO_AGENTS_FOUND_MESSAGE,
  RouteErrorCode,
} from '../../../../common/workflows/contract/route_messages';
import { runQueryStepDefinition } from './run_query_step';
import { apiError, createContextManager, createLogger, resultEdges } from '../../test_helpers';

const FIND = 'GET /api/osquery/saved_queries';
const POST = 'POST /api/osquery/live_queries';
const LIST = 'GET /api/osquery/live_queries';
const DETAILS = 'GET /api/osquery/live_queries/action-1';
const RESULTS = 'GET /api/osquery/live_queries/action-1/results/query-action-1';

const SAVED_QUERY = {
  id: 'procs',
  query: 'SELECT pid, name FROM processes',
  ecs_mapping: { 'process.name': { field: 'name' } },
};

const counters = (overrides: Record<string, number> = {}) => ({
  action_id: 'query-action-1',
  docs: 0,
  pending: 0,
  responded: 1,
  successful: 1,
  failed: 0,
  ...overrides,
});

const dispatchBody = {
  data: { action_id: 'action-1', agents: ['agent-1'], queries: [{ action_id: 'query-action-1' }] },
};

type Routes = Parameters<typeof createContextManager>[0];

const start = (routes: Routes, input: Record<string, unknown> = {}) => {
  const contextManager = createContextManager({
    [FIND]: () => ({ data: [SAVED_QUERY] }),
    [LIST]: () => ({ data: { items: [] } }),
    [POST]: () => dispatchBody,
    ...routes,
  });
  const result = runQueryStepDefinition.start!({
    input: { saved_query: 'procs', agent_ids: ['agent-1'], ...input },
    contextManager,
    logger: createLogger(),
  } as never);

  return { contextManager, result: Promise.resolve(result) };
};

const baseState = {
  action_id: 'action-1',
  deadline: new Date(Date.now() + 60_000).toISOString(),
  max_rows: 1000,
  agents_total: 1,
  queries: [{ query_id: 'procs', action_id: 'query-action-1', ecs_keys: ['process.name'] }],
};

/** The results route over `indexed` searchable documents: the requested page and the `total`. */
const resultsRoute = (indexed: number) =>
  jest.fn(({ query }: { query?: Record<string, unknown> }) => {
    const pageSize = Number(query?.pageSize ?? 200);
    const from = Number(query?.page ?? 0) * pageSize;

    return {
      data: { edges: resultEdges(Math.max(0, Math.min(pageSize, indexed - from))), total: indexed },
    };
  });

const pageSizes = (results: ReturnType<typeof resultsRoute>) =>
  results.mock.calls.map(([call]) => call.query?.pageSize);

const poll = (routes: Routes, state: Record<string, unknown> = {}) => {
  const contextManager = createContextManager(routes);

  return {
    contextManager,
    result: Promise.resolve(
      runQueryStepDefinition.poll!({
        state: { ...baseState, ...state },
        contextManager,
        logger: createLogger(),
        attempt: 1,
      } as never)
    ),
  };
};

describe('osquery.runQuery step', () => {
  describe('start', () => {
    it('fails before polling when no agent is eligible', async () => {
      const message = 'Agent agent-1 lacks the Osquery Manager integration';
      const { result } = start({ [POST]: () => apiError(400, message, 'AGENTS_NOT_ELIGIBLE') });
      await expect(result).rejects.toMatchObject({
        message,
        details: { code: 'AGENTS_NOT_ELIGIBLE' },
      });
    });

    it('keeps dropped IDs across polls and reports partial after successful responses', async () => {
      const agentIds = ['agent-1', 'agent-2'];
      const { result } = start(
        {
          [POST]: () => ({ data: { ...dispatchBody.data, agent_ids: agentIds } }),
        },
        { agent_ids: agentIds }
      );
      const { state } = (await result) as { state: Record<string, unknown> };
      const pending = (await poll(
        {
          [DETAILS]: () => ({
            data: { queries: [counters({ pending: 1, responded: 0, successful: 0 })] },
          }),
        },
        state
      ).result) as { state: Record<string, unknown> };
      expect(pending.state).toMatchObject({ dropped_agent_ids: ['agent-2'] });
      await expect(
        poll({ [DETAILS]: () => ({ data: { queries: [counters({})] } }) }, pending.state).result
      ).resolves.toMatchObject({
        output: { status: 'partial', dropped_agent_ids: ['agent-2'] },
      });
    });

    it.each([403, 404])('retains dropped IDs on a %s status read', async (status) => {
      await expect(
        poll({ [DETAILS]: () => apiError(status) }, { dropped_agent_ids: ['agent-2'] }).result
      ).resolves.toMatchObject({
        output: { status: 'failed', dropped_agent_ids: ['agent-2'] },
      });
    });

    it('sends exactly one POST with the saved query SQL, mapping and id, and no alert_ids', async () => {
      const { contextManager, result } = start({});

      const { state } = (await result) as { state: Record<string, unknown> };

      const posts = contextManager.callKibanaApi.mock.calls.filter(
        ([call]) => call.method === 'POST'
      );
      expect(posts).toHaveLength(1);
      expect(posts[0][0]).toMatchObject({
        path: '/api/osquery/live_queries',
        headers: { [OSQUERY_MAX_AGENTS_HEADER]: String(TARGET_AGENT_LIMIT) },
        body: {
          query: SAVED_QUERY.query,
          ecs_mapping: SAVED_QUERY.ecs_mapping,
          saved_query_id: 'procs',
          agent_ids: ['agent-1'],
        },
      });
      expect(Object.keys((posts[0][0] as { body: object }).body)).not.toEqual(
        expect.arrayContaining(['alert_ids', 'case_ids', 'event_ids', 'metadata', 'queries'])
      );
      expect(state).toMatchObject({
        action_id: 'action-1',
        agents_total: 1,
        max_rows: 1000,
        queries: [{ action_id: 'query-action-1', ecs_keys: ['process.name'] }],
      });
    });

    it('sets the deadline from wait_timeout', async () => {
      const before = Date.now();
      const { result } = start({}, { wait_timeout: '10m' });

      const { state } = (await result) as { state: { deadline: string } };
      const waited = new Date(state.deadline).getTime() - before;

      expect(waited).toBeGreaterThan(9 * 60 * 1000);
      expect(waited).toBeLessThanOrEqual(10 * 60 * 1000 + 1000);
    });

    it('rejects a wait_timeout above 30m before any call', async () => {
      const { contextManager, result } = start({}, { wait_timeout: '10h' });

      await expect(result).rejects.toMatchObject({ details: { code: 'INVALID_INPUT' } });
      expect(contextManager.callKibanaApi).not.toHaveBeenCalled();
    });

    const posted = (contextManager: ReturnType<typeof createContextManager>) =>
      contextManager.callKibanaApi.mock.calls.some(([call]) => call.method === 'POST');

    it('fails with MISSING_PRIVILEGE before dispatch when the caller cannot read saved queries', async () => {
      const { contextManager, result } = start({ [FIND]: () => apiError(403, 'Forbidden') });

      await expect(result).rejects.toMatchObject({ details: { code: 'MISSING_PRIVILEGE' } });
      expect(posted(contextManager)).toBe(false);
    });

    it('fails with MISSING_PRIVILEGE before dispatch when the caller cannot read live queries', async () => {
      const { contextManager, result } = start({ [LIST]: () => apiError(403, 'Forbidden') });

      const error = (await result.catch((e) => e)) as ExecutionError;

      expect(error.details).toEqual({ code: 'MISSING_PRIVILEGE' });
      expect(error.message).toMatch(/live_queries_read/);
      expect(posted(contextManager)).toBe(false);
    });

    it('probes live query read access with a one-item list', async () => {
      const { contextManager, result } = start({});

      await result;

      const probe = contextManager.callKibanaApi.mock.calls.find(
        ([call]) => call.method === 'GET' && call.path === '/api/osquery/live_queries'
      );
      expect(probe?.[0].query).toEqual({ pageSize: 1 });
    });

    it('sends policy targeting as agent_policy_ids and counts the agents first', async () => {
      const { contextManager, result } = start(
        { 'GET /internal/osquery/fleet_wrapper/agents': () => ({ total: 3 }) },
        { agent_ids: undefined, agent_policy_ids: ['pol-1'] }
      );

      await expect(result).resolves.toMatchObject({ state: { dropped_agent_ids: [] } });

      const post = contextManager.callKibanaApi.mock.calls.find(
        ([c]) => c.method === 'POST'
      )![0] as {
        body: Record<string, unknown>;
      };
      expect(post.body.agent_policy_ids).toEqual(['pol-1']);
      expect(post.body).not.toHaveProperty('agent_ids');
    });

    it.each([
      ['the pre-rename saved_query_id key', { saved_query: undefined, saved_query_id: 'procs' }],
      ['ad-hoc SQL', { query: 'select * from users' }],
      ['alert_ids', { alert_ids: ['alert-1'] }],
      ['no target', { agent_ids: undefined }],
    ])('rejects %s with INVALID_INPUT before any call', async (_name, input) => {
      const { contextManager, result } = start({}, input);

      await expect(result).rejects.toMatchObject({ details: { code: 'INVALID_INPUT' } });
      expect(contextManager.callKibanaApi).not.toHaveBeenCalled();
    });

    it('sends the Fleet platform values that linux expands to', async () => {
      const { contextManager, result } = start(
        {
          'GET /internal/osquery/fleet_wrapper/agents': () => ({
            groups: {
              platforms: [
                { id: 'ubuntu', size: 1 },
                { id: 'windows', size: 2 },
              ],
            },
          }),
        },
        { agent_ids: undefined, agent_platforms: ['linux'] }
      );

      await expect(result).resolves.toMatchObject({ state: { dropped_agent_ids: [] } });

      const post = contextManager.callKibanaApi.mock.calls.find(
        ([c]) => c.method === 'POST'
      )![0] as {
        body: Record<string, unknown>;
      };
      expect(post.body.agent_platforms).toEqual(['ubuntu']);
    });

    it('does not dispatch when a saved query is not found', async () => {
      const { contextManager, result } = start({ [FIND]: () => ({ data: [] }) });

      await expect(result).rejects.toMatchObject({ details: { code: 'SAVED_QUERY_NOT_FOUND' } });
      expect(contextManager.callKibanaApi.mock.calls.some(([c]) => c.method === 'POST')).toBe(
        false
      );
    });

    it('maps the route agent ceiling to TARGET_LIMIT_EXCEEDED', async () => {
      const { result } = start({
        [POST]: () =>
          apiError(400, agentLimitMessage(1001, 1000), RouteErrorCode.AGENT_LIMIT_EXCEEDED),
      });

      await expect(result).rejects.toMatchObject({ details: { code: 'TARGET_LIMIT_EXCEEDED' } });
    });

    it('maps the route 400 "No agents found" to AGENTS_NOT_IN_SPACE naming both causes', async () => {
      const { result } = start({
        [POST]: () => apiError(400, NO_AGENTS_FOUND_MESSAGE, RouteErrorCode.NO_AGENTS_FOUND),
      });

      const error = (await result.catch((e) => e)) as ExecutionError;

      expect(error.details).toEqual({ code: 'AGENTS_NOT_IN_SPACE' });
      expect(error.message).toMatch(/not in this space/);
      expect(error.message).toMatch(/online/);
    });

    it('does not map a 400 by its message alone', async () => {
      const { result } = start({ [POST]: () => apiError(400, NO_AGENTS_FOUND_MESSAGE) });

      await expect(result).rejects.toMatchObject({ details: { code: 'REQUEST_REJECTED' } });
    });

    it('maps a 403 on the POST to MISSING_PRIVILEGE', async () => {
      const { result } = start({ [POST]: () => apiError(403, 'forbidden') });

      await expect(result).rejects.toMatchObject({ details: { code: 'MISSING_PRIVILEGE' } });
    });

    it.each([
      ['a 5xx', apiError(503)],
      ['a network error', new Error('socket hang up')],
    ])('returns DISPATCH_UNCONFIRMED after %s and does not retry', async (_name, failure) => {
      const { contextManager, result } = start({ [POST]: () => failure });

      const output = (await result) as { output: Record<string, unknown> };

      expect(output.output).toMatchObject({
        status: 'failed',
        dropped_agent_ids: [],
        error_code: 'DISPATCH_UNCONFIRMED',
      });
      expect(
        contextManager.callKibanaApi.mock.calls.filter(([c]) => c.method === 'POST')
      ).toHaveLength(1);
    });

    it('reports the preflight agent count with DISPATCH_UNCONFIRMED for policy targets', async () => {
      const { result } = start(
        {
          'GET /internal/osquery/fleet_wrapper/agents': () => ({ total: 3 }),
          [POST]: () => apiError(503),
        },
        { agent_ids: undefined, agent_policy_ids: ['pol-1'] }
      );

      const output = (await result) as { output: Record<string, unknown> };

      expect(output.output).toMatchObject({
        dropped_agent_ids: [],
        error_code: 'DISPATCH_UNCONFIRMED',
        agents: { total: 3, responded: 0, pending: 3, failed: 0 },
      });
    });
  });

  describe('poll', () => {
    it('keeps polling while agents are pending', async () => {
      const { result } = poll({
        [DETAILS]: () => ({
          data: { queries: [counters({ pending: 1, responded: 0, successful: 0 })] },
        }),
      });

      expect(await result).toEqual({ state: expect.objectContaining({ action_id: 'action-1' }) });
    });

    it('returns success with rows tagged by agent and only the ecs_mapping keys', async () => {
      const { result } = poll({
        [DETAILS]: () => ({ data: { queries: [counters({ docs: 2 })] } }),
        [RESULTS]: resultsRoute(2),
      });

      const { output } = (await result) as { output: Record<string, any> };

      expect(output).toMatchObject({
        status: 'success',
        dropped_agent_ids: [],
        action_id: 'action-1',
        agents: { total: 1, responded: 1, pending: 0, failed: 0 },
        row_count: 2,
        truncated: false,
      });
      expect(output.rows).toHaveLength(2);
      expect(output.rows[0]).toEqual({
        agent: { id: 'agent-1', name: 'host-agent-1' },
        '@timestamp': '2026-10-19T10:00:00.000Z',
        columns: { pid: '0', name: 'bash' },
        ecs: { 'process.name': 'bash' },
      });
    });

    it('only counts rows while some are not searchable, and keeps no rows in state', async () => {
      const results = resultsRoute(200);
      const { result } = poll({
        [DETAILS]: () => ({ data: { queries: [counters({ docs: 400 })] } }),
        [RESULTS]: results,
      });

      expect(await result).toEqual({
        state: {
          ...baseState,
          deadline: expect.any(String),
          queries: [{ ...baseState.queries[0], indexed: 200, stalled_polls: 0 }],
        },
      });
      expect(pageSizes(results)).toEqual([1]);
    });

    it('counts a poll as stalled when the searchable count did not move', async () => {
      const { result } = poll(
        {
          [DETAILS]: () => ({ data: { queries: [counters({ docs: 20 })] } }),
          [RESULTS]: resultsRoute(5),
        },
        { queries: [{ ...baseState.queries[0], indexed: 5, stalled_polls: 1 }] }
      );

      const { state } = (await result) as { state: { queries: unknown[] } };

      expect(state.queries[0]).toMatchObject({ indexed: 5, stalled_polls: 2 });
    });

    it('resets the stall count when more rows became searchable', async () => {
      const { result } = poll(
        {
          [DETAILS]: () => ({ data: { queries: [counters({ docs: 20 })] } }),
          [RESULTS]: resultsRoute(8),
        },
        { queries: [{ ...baseState.queries[0], indexed: 5, stalled_polls: 2 }] }
      );

      const { state } = (await result) as { state: { queries: unknown[] } };

      expect(state.queries[0]).toMatchObject({ indexed: 8, stalled_polls: 0 });
    });

    it('reads the rows that exist once the searchable count stalled, before the deadline', async () => {
      const results = resultsRoute(5);
      const { result } = poll(
        {
          [DETAILS]: () => ({ data: { queries: [counters({ docs: 20 })] } }),
          [RESULTS]: results,
        },
        { queries: [{ ...baseState.queries[0], indexed: 5, stalled_polls: 2 }] }
      );

      const { output } = (await result) as { output: Record<string, unknown> };

      // 5 of the 20 counted rows exist and the count stopped moving: the result is not complete.
      expect(output).toMatchObject({
        status: 'partial',
        row_count: 20,
        truncated: true,
        error_code: 'RESULTS_UNREADABLE',
      });
      expect(output.rows).toHaveLength(5);
    });

    it('finishes as success when a duplicate response makes pending negative', async () => {
      const { result } = poll({
        [DETAILS]: () => ({
          data: { queries: [counters({ pending: -1, responded: 2, successful: 2 })] },
        }),
      });

      const { output } = (await result) as { output: Record<string, unknown> };

      expect(output).toMatchObject({
        status: 'success',
        agents: { total: 1, responded: 2, pending: 0, failed: 0 },
      });
    });

    it('reads every row once in ingest order when all of them are searchable', async () => {
      const results = resultsRoute(400);
      const { result } = poll({
        [DETAILS]: () => ({ data: { queries: [counters({ docs: 400 })] } }),
        [RESULTS]: results,
      });

      const { output } = (await result) as { output: { rows: unknown[]; truncated: boolean } };

      expect(output.rows).toHaveLength(400);
      expect(output.truncated).toBe(false);
      expect(pageSizes(results)).toEqual([1, 200, 200]);
      expect(results.mock.calls[1][0].query).toMatchObject({
        sort: 'event.ingested',
        sortOrder: 'asc',
      });
    });

    it('waits for rows that are not searchable yet while counters say done', async () => {
      const { result } = poll({
        [DETAILS]: () => ({ data: { queries: [counters({ docs: 20 })] } }),
        [RESULTS]: resultsRoute(0),
      });

      const reading = await result;

      expect(reading).toEqual({ state: expect.any(Object) });
      expect(reading).not.toHaveProperty('nextPollDelayMs');
    });

    it('keeps polling when the count read fails', async () => {
      const { result } = poll({
        [DETAILS]: () => ({ data: { queries: [counters({ docs: 20 })] } }),
        [RESULTS]: () => apiError(502),
      });

      expect(await result).toEqual({ state: expect.any(Object) });
    });

    describe('near the deadline', () => {
      const deadlineIn = (msFromNow: number) => new Date(Date.now() + msFromNow).toISOString();
      const pendingDetails = () => ({
        data: { queries: [counters({ pending: 1, responded: 0, successful: 0 })] },
      });

      it('asks for a poll just past the deadline so the grace is not skipped', async () => {
        // Freeze the clock so the delay does not depend on how long the test takes.
        const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(Date.now());
        const { result } = poll({ [DETAILS]: pendingDetails }, { deadline: deadlineIn(2000) });

        const { nextPollDelayMs } = (await result) as { nextPollDelayMs: number };

        nowSpy.mockRestore();

        // 2 s to the deadline plus the 250 ms margin.
        expect(nextPollDelayMs).toBe(2250);
      });

      it('caps the delay at the grace poll step when the deadline is within one policy delay', async () => {
        const { result } = poll(
          { [DETAILS]: pendingDetails },
          { deadline: deadlineIn(POLL_POLICY.maxMs - 1000) }
        );

        expect(await result).toEqual({
          state: expect.any(Object),
          nextPollDelayMs: RESULTS_GRACE_POLL_MS,
        });
      });

      it('leaves the delay to the poll policy while the deadline is further away', async () => {
        const { result } = poll(
          { [DETAILS]: pendingDetails },
          { deadline: deadlineIn(POLL_POLICY.maxMs + 5000) }
        );

        expect(await result).toEqual({ state: expect.any(Object) });
      });

      it('retries a read that returns fewer rows than were counted as searchable', async () => {
        const { result } = poll({
          [DETAILS]: () => ({ data: { queries: [counters({ docs: 5 })] } }),
          // The count says 5 rows are searchable but the read page holds 3.
          [RESULTS]: ({ query }: { query?: Record<string, unknown> }) =>
            Number(query?.pageSize) === 1
              ? { data: { edges: resultEdges(1), total: 5 } }
              : { data: { edges: resultEdges(3), total: 5 } },
        });

        expect(await result).toEqual({ state: expect.any(Object) });
      });
    });

    describe('after the deadline', () => {
      /** A deadline that passed `agoMs` ago. The grace after it lasts RESULTS_GRACE_MS. */
      const deadlineAgo = (agoMs: number) => new Date(Date.now() - agoMs).toISOString();
      const pastGrace = () => deadlineAgo(RESULTS_GRACE_MS + 1000);
      const insideGrace = () => deadlineAgo(1000);

      it('keeps waiting for result documents inside the grace and asks for the next poll', async () => {
        const results = resultsRoute(0);
        const { result } = poll(
          {
            [DETAILS]: () => ({ data: { queries: [counters({ docs: 5 })] } }),
            [RESULTS]: results,
          },
          { deadline: insideGrace() }
        );

        expect(await result).toEqual({
          state: expect.any(Object),
          nextPollDelayMs: RESULTS_GRACE_POLL_MS,
        });
        // Only counted, not read.
        expect(pageSizes(results)).toEqual([1]);
      });

      it('schedules the last poll of the grace shortly after its end', async () => {
        // Freeze the clock so the delay does not depend on how long the test takes.
        const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(Date.now());
        const { result } = poll(
          {
            [DETAILS]: () => ({ data: { queries: [counters({ docs: 5 })] } }),
            [RESULTS]: resultsRoute(0),
          },
          { deadline: deadlineAgo(RESULTS_GRACE_MS - 1000) }
        );

        const { nextPollDelayMs } = (await result) as { nextPollDelayMs: number };

        nowSpy.mockRestore();

        // 1 s of grace left plus the 250 ms margin, never the full poll step.
        expect(nextPollDelayMs).toBe(1250);
      });

      it('returns every row, as success, when the rows became searchable inside the grace', async () => {
        const { result } = poll(
          {
            [DETAILS]: () => ({ data: { queries: [counters({ docs: 5 })] } }),
            [RESULTS]: resultsRoute(5),
          },
          { deadline: insideGrace() }
        );

        const { output } = (await result) as { output: Record<string, unknown> };

        expect(output).toMatchObject({ status: 'success', row_count: 5, truncated: false });
        expect(output.rows).toHaveLength(5);
        expect(output).not.toHaveProperty('error_code');
      });

      it('ends the grace early once the searchable count stopped moving', async () => {
        const { result } = poll(
          {
            [DETAILS]: () => ({ data: { queries: [counters({ docs: 20 })] } }),
            [RESULTS]: resultsRoute(5),
          },
          {
            deadline: insideGrace(),
            queries: [{ ...baseState.queries[0], indexed: 5, stalled_polls: 2 }],
          }
        );

        const { output } = (await result) as { output: Record<string, unknown> };

        expect(output).toMatchObject({
          status: 'partial',
          row_count: 20,
          truncated: true,
          error_code: 'RESULTS_UNREADABLE',
        });
        expect(output.rows).toHaveLength(5);
      });

      it('starts the status read retries over after a successful read', async () => {
        const { result } = poll(
          {
            [DETAILS]: () => ({ data: { queries: [counters({ docs: 5 })] } }),
            [RESULTS]: resultsRoute(0),
          },
          { deadline: insideGrace(), deadline_read_failures: DEADLINE_READ_GRACE_POLLS }
        );

        const { state } = (await result) as { state: Record<string, unknown> };

        // Failures count consecutive reads: a later failure must not find the budget already spent.
        // The reset is a value, not a dropped key: the engine merges the returned state into the
        // stored one, so an omitted key would keep its old count after a resume.
        expect(state).toMatchObject({ deadline_read_failures: 0 });
      });

      it('counts a failure after a reset as the first one once the engine merged the state', async () => {
        const deadline = insideGrace();
        const stored = { deadline, deadline_read_failures: DEADLINE_READ_GRACE_POLLS };
        const { result: succeeded } = poll(
          {
            [DETAILS]: () => ({ data: { queries: [counters({ docs: 5 })] } }),
            [RESULTS]: resultsRoute(0),
          },
          stored
        );
        const { state: returned } = (await succeeded) as { state: Record<string, unknown> };

        // What the engine reads back on the next poll: the returned state merged over the stored one.
        const { result: failed } = poll(
          { [DETAILS]: () => apiError(502) },
          { ...stored, ...returned }
        );

        expect(await failed).toEqual({
          state: expect.objectContaining({ deadline_read_failures: 1 }),
        });
      });

      it('retries a failed count read inside the grace', async () => {
        const { result } = poll(
          {
            [DETAILS]: () => ({ data: { queries: [counters({ docs: 20 })] } }),
            [RESULTS]: () => apiError(502),
          },
          { deadline: insideGrace() }
        );

        expect(await result).toEqual({
          state: expect.any(Object),
          nextPollDelayMs: RESULTS_GRACE_POLL_MS,
        });
      });

      it('skips the count once the grace is over and returns the rows that exist as partial', async () => {
        const results = resultsRoute(5);
        const { result } = poll(
          {
            [DETAILS]: () => ({ data: { queries: [counters({ docs: 20 })] } }),
            [RESULTS]: results,
          },
          { deadline: pastGrace() }
        );

        const { output } = (await result) as { output: Record<string, unknown> };

        expect(output.rows).toHaveLength(5);
        expect(output).toMatchObject({
          status: 'partial',
          truncated: true,
          error_code: 'RESULTS_UNREADABLE',
        });
        expect(pageSizes(results)).toEqual([200]);
      });

      it('reports partial and RESULTS_UNREADABLE for a short read once the grace is over', async () => {
        const { result } = poll(
          {
            [DETAILS]: () => ({ data: { queries: [counters({ docs: 5 })] } }),
            [RESULTS]: () => ({ data: { edges: resultEdges(3), total: 5 } }),
          },
          { deadline: pastGrace() }
        );

        const { output } = (await result) as { output: Record<string, unknown> };

        expect(output).toMatchObject({
          status: 'partial',
          row_count: 5,
          truncated: true,
          error_code: 'RESULTS_UNREADABLE',
        });
        expect(output.rows).toHaveLength(3);
      });

      it('reports partial and RESULTS_UNREADABLE when no row ever became searchable', async () => {
        const { result } = poll(
          {
            [DETAILS]: () => ({ data: { queries: [counters({ docs: 20 })] } }),
            [RESULTS]: () => ({ data: { edges: [] } }),
          },
          { deadline: pastGrace() }
        );

        const { output } = (await result) as { output: Record<string, unknown> };

        // The agents counted 20 rows and none could be read: not a complete result.
        expect(output).toMatchObject({
          status: 'partial',
          rows: [],
          row_count: 20,
          truncated: true,
          error_code: 'RESULTS_UNREADABLE',
        });
      });

      it('reports RESULTS_UNREADABLE when the rows cannot be read once the grace is over', async () => {
        const { result } = poll(
          {
            [DETAILS]: () => ({ data: { queries: [counters({ docs: 20 })] } }),
            [RESULTS]: () => apiError(500),
          },
          { deadline: pastGrace() }
        );

        const { output } = (await result) as { output: Record<string, unknown> };

        expect(output).toMatchObject({
          status: 'partial',
          rows: [],
          row_count: 20,
          truncated: true,
          error_code: 'RESULTS_UNREADABLE',
        });
      });

      it('reports timed_out without the incomplete marker when no agent responded', async () => {
        const { result } = poll(
          {
            [DETAILS]: () => ({
              data: { queries: [counters({ docs: 0, responded: 0, successful: 0, pending: 1 })] },
            }),
          },
          { deadline: insideGrace() }
        );

        const { output } = (await result) as { output: Record<string, unknown> };

        expect(output).toMatchObject({ status: 'timed_out' });
        expect(output).not.toHaveProperty('error_code');
      });

      it('does not wait when every counted row is already searchable at the deadline', async () => {
        const results = resultsRoute(5);
        const { result } = poll(
          {
            [DETAILS]: () => ({ data: { queries: [counters({ docs: 5 })] } }),
            [RESULTS]: results,
          },
          { deadline: insideGrace() }
        );

        expect(await result).toHaveProperty('output');
      });

      it('does not mark rows cut by max_rows as incomplete', async () => {
        const { result } = poll(
          {
            [DETAILS]: () => ({ data: { queries: [counters({ docs: 103 })] } }),
            [RESULTS]: resultsRoute(103),
          },
          { deadline: pastGrace(), max_rows: 50 }
        );

        const { output } = (await result) as { output: Record<string, unknown> };

        expect(output).toMatchObject({ status: 'success', row_count: 103, truncated: true });
        expect(output.rows).toHaveLength(50);
        expect(output).not.toHaveProperty('error_code');
      });
    });

    it('truncates at max_rows and reports the total row_count', async () => {
      const { result } = poll(
        {
          [DETAILS]: () => ({ data: { queries: [counters({ docs: 25000 })] } }),
          [RESULTS]: resultsRoute(25000),
        },
        { max_rows: 300 }
      );

      const { output } = (await result) as {
        output: { rows: unknown[]; row_count: number; truncated: boolean };
      };

      expect(output.rows).toHaveLength(300);
      expect(output.row_count).toBe(25000);
      expect(output.truncated).toBe(true);
    });

    it('never asks for rows beyond the 10k window', async () => {
      const results = resultsRoute(50000);
      const { result } = poll(
        {
          [DETAILS]: () => ({ data: { queries: [counters({ docs: 50000 })] } }),
          [RESULTS]: results,
        },
        { max_rows: 10000 }
      );

      await result;

      expect(pageSizes(results).filter((size) => size === 200)).toHaveLength(50);
    });

    it('returns timed_out when nobody answered by the deadline', async () => {
      const { result } = poll(
        {
          [DETAILS]: () => ({
            data: { queries: [counters({ pending: 1, responded: 0, successful: 0 })] },
          }),
        },
        { deadline: new Date(Date.now() - 1000).toISOString() }
      );

      const { output } = (await result) as { output: Record<string, any> };

      expect(output).toMatchObject({ status: 'timed_out', agents: { pending: 1, responded: 0 } });
    });

    it('returns failed when every agent failed', async () => {
      const { result } = poll({
        [DETAILS]: () => ({ data: { queries: [counters({ failed: 1, successful: 0 })] } }),
      });

      const { output } = (await result) as { output: Record<string, unknown> };

      expect(output).toMatchObject({ status: 'failed', rows: [] });
    });

    it('returns partial when only some agents succeeded', async () => {
      const { result } = poll(
        {
          [DETAILS]: () => ({
            data: { queries: [counters({ pending: 1, responded: 1, successful: 1 })] },
          }),
          [RESULTS]: () => ({ data: { edges: [] } }),
        },
        { deadline: new Date(Date.now() - 1000).toISOString(), agents_total: 2 }
      );

      const { output } = (await result) as { output: Record<string, unknown> };

      expect(output).toMatchObject({ status: 'partial' });
    });

    it.each([401, 403])(
      'returns STATUS_UNREADABLE_FORBIDDEN on a %s and never throws',
      async (status) => {
        const { result } = poll({ [DETAILS]: () => apiError(status) });

        const { output } = (await result) as { output: Record<string, unknown> };

        expect(output).toMatchObject({
          status: 'failed',
          error_code: 'STATUS_UNREADABLE_FORBIDDEN',
          action_id: 'action-1',
        });
      }
    );

    it('returns ACTION_NOT_VISIBLE on a 404', async () => {
      const { result } = poll({ [DETAILS]: () => apiError(404) });

      const { output } = (await result) as { output: Record<string, unknown> };

      expect(output).toMatchObject({ status: 'failed', error_code: 'ACTION_NOT_VISIBLE' });
    });

    it('keeps polling through a transient 5xx and does not throw', async () => {
      const { result } = poll({ [DETAILS]: () => apiError(502) });

      expect(await result).toEqual({ state: expect.any(Object) });
    });

    it('keeps polling through a 5xx before the deadline even with zero agents in state', async () => {
      const { result } = poll({ [DETAILS]: () => apiError(502) }, { agents_total: 0 });

      expect(await result).toEqual({ state: expect.any(Object) });
    });

    it('retries a failed details read after the deadline before reporting anything', async () => {
      const { result } = poll(
        { [DETAILS]: () => apiError(502) },
        { deadline: new Date(Date.now() - 1000).toISOString() }
      );

      // The retry keeps the normal poll schedule: the grace cadence is for result documents.
      const reading = await result;
      expect(reading).toEqual({ state: expect.objectContaining({ deadline_read_failures: 1 }) });
      expect(reading).not.toHaveProperty('nextPollDelayMs');
    });

    it('reports the real outcome when a read after the deadline succeeds on retry', async () => {
      const { result } = poll(
        { [DETAILS]: () => ({ data: { queries: [counters()] } }) },
        { deadline: new Date(Date.now() - 1000).toISOString(), deadline_read_failures: 2 }
      );

      const { output } = (await result) as { output: Record<string, unknown> };

      expect(output).toMatchObject({ status: 'success' });
    });

    it('reports timed_out once the details read failed on every grace poll', async () => {
      const { result } = poll(
        { [DETAILS]: () => apiError(502) },
        { deadline: new Date(Date.now() - 1000).toISOString(), deadline_read_failures: 2 }
      );

      const { output } = (await result) as { output: Record<string, unknown> };

      expect(output).toMatchObject({ status: 'timed_out' });
    });

    describe('a results read that fails part way through', () => {
      /** Counts everything as searchable, serves the first page, then fails every later read. */
      const partialResults = () => {
        let servedFirstPage = false;

        return jest.fn(({ query }: { query?: Record<string, unknown> }) => {
          if (servedFirstPage) return apiError(502);
          // The poll's searchable-count read, before any page is asked for.
          if (Number(query?.pageSize) === 1) return { data: { edges: resultEdges(1), total: 400 } };
          servedFirstPage = true;

          return { data: { edges: resultEdges(200) } };
        });
      };

      it('keeps polling before the deadline instead of reporting the prefix', async () => {
        const { result } = poll({
          [DETAILS]: () => ({ data: { queries: [counters({ docs: 400 })] } }),
          [RESULTS]: partialResults(),
        });

        expect(await result).toEqual({ state: expect.any(Object) });
      });

      it('reads the rows again on the next poll inside the grace after the deadline', async () => {
        const { result } = poll(
          {
            [DETAILS]: () => ({ data: { queries: [counters({ docs: 400 })] } }),
            [RESULTS]: partialResults(),
          },
          { deadline: new Date(Date.now() - 1000).toISOString() }
        );

        expect(await result).toEqual({
          state: expect.any(Object),
          nextPollDelayMs: RESULTS_GRACE_POLL_MS,
        });
      });

      it('reports the rows read so far as cut short once the grace is over', async () => {
        const { result } = poll(
          {
            [DETAILS]: () => ({ data: { queries: [counters({ docs: 400 })] } }),
            [RESULTS]: partialResults(),
          },
          { deadline: new Date(Date.now() - RESULTS_GRACE_MS - 1000).toISOString() }
        );

        const { output } = (await result) as { output: { rows: unknown[]; truncated: boolean } };

        expect(output.rows).toHaveLength(200);
        expect(output).toMatchObject({
          status: 'partial',
          row_count: 400,
          truncated: true,
          error_code: 'RESULTS_UNREADABLE',
        });
      });
    });

    it('returns STATUS_UNREADABLE_FORBIDDEN when the results read is forbidden', async () => {
      const { result } = poll({
        [DETAILS]: () => ({ data: { queries: [counters({ docs: 1 })] } }),
        [RESULTS]: () => apiError(403),
      });

      const { output } = (await result) as { output: Record<string, unknown> };

      expect(output).toMatchObject({ error_code: 'STATUS_UNREADABLE_FORBIDDEN' });
    });
  });

  describe('definition', () => {
    it('uses the response action poll policy and both ceilings', () => {
      expect(runQueryStepDefinition.policy).toEqual({
        strategy: 'exponential',
        initialMs: 5000,
        maxMs: 30000,
        jitter: true,
      });
      expect(runQueryStepDefinition.ceilings).toEqual({ maxAttempts: 150, maxWaitMs: 30000 });
    });

    it('allows enough polls to wait out MAX_WAIT_MS at the shortest jittered delay', () => {
      // Jitter draws each delay between half of it and all of it. Every poll that is still pending
      // after the attempt ceiling fails the step after the query was dispatched, so the ceiling
      // has to cover the whole wait at the shortest delays, plus the grace polls after the deadline.
      let waitedMs = 0;
      let polls = 0;
      while (waitedMs < MAX_WAIT_MS) {
        waitedMs += Math.min(POLL_POLICY.initialMs * 2 ** polls, POLL_POLICY.maxMs) / 2;
        polls += 1;
      }

      expect(runQueryStepDefinition.ceilings?.maxAttempts).toBeGreaterThan(
        polls + DEADLINE_READ_GRACE_POLLS
      );
    });

    it('rejects ad-hoc SQL and requires exactly one target', () => {
      const schema = runQueryStepDefinition.inputSchema as any;
      const resolved = typeof schema === 'function' ? schema() : schema;

      expect(resolved.safeParse({ saved_query: 'a', agent_ids: ['x'] }).success).toBe(true);
      expect(
        resolved.safeParse({ saved_query: 'a', agent_ids: ['x'], wait_timeout: '30m' }).success
      ).toBe(true);
      expect(
        resolved.safeParse({ saved_query: 'a', agent_ids: ['x'], wait_timeout: '31m' }).success
      ).toBe(false);
      expect(
        resolved.safeParse({ saved_query: 'a', agent_ids: ['x'], wait_timeout: '1h' }).success
      ).toBe(false);
      // The format of the step-level `timeout`: compound durations are accepted, zero is not.
      expect(
        resolved.safeParse({ saved_query: 'a', agent_ids: ['x'], wait_timeout: '1m30s' }).success
      ).toBe(true);
      expect(
        resolved.safeParse({ saved_query: 'a', agent_ids: ['x'], wait_timeout: '90000ms' }).success
      ).toBe(true);
      expect(
        resolved.safeParse({ saved_query: 'a', agent_ids: ['x'], wait_timeout: '29m59s' }).success
      ).toBe(true);
      expect(
        resolved.safeParse({ saved_query: 'a', agent_ids: ['x'], wait_timeout: '30m1s' }).success
      ).toBe(false);
      expect(
        resolved.safeParse({ saved_query: 'a', agent_ids: ['x'], wait_timeout: '0s' }).success
      ).toBe(false);
      expect(
        resolved.safeParse({ saved_query: 'a', agent_ids: ['x'], wait_timeout: '1m1h' }).success
      ).toBe(false);
      expect(resolved.safeParse({ saved_query: 'a' }).success).toBe(false);
      expect(
        resolved.safeParse({ saved_query: 'a', agent_ids: ['x'], agent_platforms: ['linux'] })
          .success
      ).toBe(false);
      expect(
        resolved.safeParse({ saved_query: 'a', agent_platforms: ['linux', 'darwin', 'windows'] })
          .success
      ).toBe(true);
      expect(resolved.safeParse({ saved_query: 'a', agent_platforms: ['ubuntu'] }).success).toBe(
        false
      );
      expect(resolved.safeParse({ saved_query: 'a/b', agent_ids: ['x'] }).success).toBe(false);
      expect(
        resolved.safeParse({ saved_query: 'a', agent_ids: ['x'], query: 'select 1' }).success
      ).toBe(false);
      expect(
        resolved.safeParse({ saved_query: 'a', agent_ids: ['x'], alert_ids: ['alert-1'] }).success
      ).toBe(false);
    });
  });
});
