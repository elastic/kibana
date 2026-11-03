/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BehaviorSubject } from 'rxjs';
// Tests may value-import the devOnly plugin; bundled Discover code may not.
import { runToolConformance } from '@kbn/webmcp-plugin/public/conformance';
import { defineTool } from '@kbn/webmcp-plugin/public/define_tool';
import { executeDefinition } from '@kbn/webmcp-plugin/public/pipeline';
import { FetchStatus } from '../../application/types';
import type {
  DataDocumentsMsg,
  DataMainMsg,
  DataTotalHitsMsg,
} from '../../application/main/state_management/discover_data_state_container';
import { FIXTURE_QUERIES, FIXTURE_TIME_RANGE } from '../fixture_catalog';
import { encodeTarget, type DiscoverToolContext, type DiscoverToolSnapshot } from '../tool_context';
import { createRunFixtureQueryTool } from './run_fixture_query';

/**
 * A fake of the data-state container that reproduces the measured seam:
 * the controller appears asynchronously after `runEsql`, a new run aborts
 * and replaces the previous controller, and completion drives `main$`.
 */
const makeFakeTab = (
  overrides: Partial<DiscoverToolSnapshot> = {},
  behaviour: { completeAfterMs?: number; outcome?: 'complete' | 'error' | 'hang' } = {}
) => {
  const snapshot: DiscoverToolSnapshot = {
    tabId: 'tab-1',
    query: { esql: 'FROM start' },
    timeRange: { ...FIXTURE_TIME_RANGE },
    fetchStatus: FetchStatus.COMPLETE,
    ...overrides,
  };
  const main$ = new BehaviorSubject<DataMainMsg>({ fetchStatus: snapshot.fetchStatus });
  const documents$ = new BehaviorSubject<DataDocumentsMsg>({ fetchStatus: snapshot.fetchStatus });
  const totalHits$ = new BehaviorSubject<DataTotalHitsMsg>({ fetchStatus: snapshot.fetchStatus });
  let controller: AbortController | undefined;
  const runs: string[] = [];
  // One stable container object per fake tab, as in Discover.
  const data = { getAbortController: () => controller!, data$: { main$, documents$, totalHits$ } };
  const ctx: DiscoverToolContext = {
    snapshot: () => snapshot,
    data: () => data,
    openEsqlTab: () => {},
    setTimeRange: () => {},
    runEsql: (esql) => {
      runs.push(esql);
      snapshot.query = { esql };
      controller?.abort();
      setTimeout(() => {
        controller = new AbortController();
        main$.next({ fetchStatus: FetchStatus.LOADING });
        const mine = controller;
        const { completeAfterMs = 20, outcome = 'complete' } = behaviour;
        if (outcome === 'hang') return;
        setTimeout(() => {
          if (outcome === 'error') {
            main$.next({ fetchStatus: FetchStatus.ERROR, error: new Error('boom') });
            return;
          }
          const rows =
            FIXTURE_QUERIES[
              esql === 'FROM start'
                ? 'fx_all'
                : (Object.keys(FIXTURE_QUERIES).find(
                    (id) => FIXTURE_QUERIES[id as keyof typeof FIXTURE_QUERIES].esql === esql
                  ) as keyof typeof FIXTURE_QUERIES)
            ]?.expectedRows ?? 0;
          documents$.next({
            fetchStatus: FetchStatus.COMPLETE,
            result: new Array(rows).fill({}) as never,
          });
          totalHits$.next({ fetchStatus: FetchStatus.COMPLETE, result: rows });
          // Only the live request's completion is meaningful; emit regardless, as the real container does.
          void mine;
          main$.next({ fetchStatus: FetchStatus.COMPLETE });
        }, completeAfterMs);
      }, 10);
    },
  };
  return { ctx, snapshot, runs, main$, getController: () => controller };
};

const tool = createRunFixtureQueryTool(defineTool);
const validInput = () => ({
  target: encodeTarget(makeFakeTab().snapshot),
  queryId: 'fx_errors' as const,
});

runToolConformance(tool, { makeCtx: () => makeFakeTab().ctx, validInput: validInput() });

describe('discover_run_fixture_query', () => {
  it('runs the catalog query through runEsql and reports the matching completion', async () => {
    const tab = makeFakeTab();
    const result = await executeDefinition(tool, tab.ctx, validInput(), { callId: 'c' });
    expect(tab.runs).toEqual([FIXTURE_QUERIES.fx_errors.esql]);
    expect(result).toEqual({
      ok: true,
      callId: 'c',
      data: {
        target: expect.stringMatching(/^tab-1\./),
        queryId: 'fx_errors',
        fetchStatus: 'complete',
        rows: 33,
        totalHits: 33,
      },
    });
    // The returned target reflects the new query, not the one the agent started from.
    expect(result.ok && result.data.target).not.toBe(validInput().target);
  });

  it('rejects a stale target before dispatching anything', async () => {
    const tab = makeFakeTab({ query: { esql: 'FROM changed' } });
    const result = await executeDefinition(tool, tab.ctx, validInput());
    expect(result).toMatchObject({ ok: false, code: 'stale_target', effect: 'none' });
    expect(tab.runs).toEqual([]);
  });

  it('is unavailable outside ES|QL mode or off the fixture time range', async () => {
    const kuery = makeFakeTab({ query: { query: '', language: 'kuery' } });
    expect(
      await executeDefinition(tool, kuery.ctx, {
        target: encodeTarget(kuery.snapshot),
        queryId: 'fx_all',
      })
    ).toMatchObject({ ok: false, code: 'unavailable', effect: 'none' });

    const range = makeFakeTab({ timeRange: { from: 'now-15m', to: 'now' } });
    expect(
      await executeDefinition(tool, range.ctx, {
        target: encodeTarget(range.snapshot),
        queryId: 'fx_all',
      })
    ).toMatchObject({ ok: false, code: 'unavailable', effect: 'none' });
    expect(kuery.runs).toEqual([]);
    expect(range.runs).toEqual([]);
  });

  it('refuses an overlapping call for the same tab with busy', async () => {
    const tab = makeFakeTab({}, { completeAfterMs: 100 });
    const first = executeDefinition(tool, tab.ctx, validInput());
    await new Promise((r) => setTimeout(r, 5));
    // A fresh target for the tab's current state, so staleness is not what rejects it.
    const second = await executeDefinition(tool, tab.ctx, {
      target: encodeTarget(tab.snapshot),
      queryId: 'fx_all',
    });
    expect(second).toMatchObject({ ok: false, code: 'busy', effect: 'none' });
    expect(await first).toMatchObject({ ok: true });
    expect(tab.runs).toHaveLength(1);
  });

  it('reports a query error as query_failed with the effect applied', async () => {
    const tab = makeFakeTab({}, { outcome: 'error' });
    const result = await executeDefinition(tool, tab.ctx, validInput());
    expect(result).toMatchObject({ ok: false, code: 'query_failed', effect: 'applied' });
  });

  it('reports a superseding user query as stale_target with the effect applied', async () => {
    const tab = makeFakeTab({}, { completeAfterMs: 200 });
    const pending = executeDefinition(tool, tab.ctx, validInput());
    await new Promise((r) => setTimeout(r, 40)); // our controller exists by now
    tab.ctx.runEsql('FROM user_typed_something'); // the user submits another query
    const result = await pending;
    expect(result).toMatchObject({ ok: false, code: 'stale_target', effect: 'applied' });
  });

  it('reports the deadline as unknown outcome once applied', async () => {
    const tab = makeFakeTab({}, { outcome: 'hang' });
    const quick = { ...tool, limits: { ...tool.limits, deadlineMs: 60 } };
    const result = await executeDefinition(quick, tab.ctx, validInput());
    // The pipeline's deadline and the handler's own "call ended" path race on
    // the same abort; both classify the outcome as not known.
    expect(result.ok).toBe(false);
    expect(['deadline_exceeded', 'unknown_outcome']).toContain(!result.ok && result.code);
    expect(['unknown', 'applied']).toContain(!result.ok && result.effect);
  });
});
