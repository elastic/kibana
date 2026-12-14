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
import { encodeTarget, type DiscoverToolContext, type DiscoverToolSnapshot } from '../tool_context';
import { createSetTimeRangeTool } from './set_time_range';

/** A fake tab whose time filter change is applied after a tick and triggers a refetch, as Discover does. */
const makeFakeTab = ({
  applies = true,
  refetches = true,
}: { applies?: boolean; refetches?: boolean } = {}) => {
  let snapshot: DiscoverToolSnapshot = {
    tabId: 'tab-1',
    query: { esql: 'FROM webmcp_fixture' },
    timeRange: { from: 'now-15m', to: 'now' },
    fetchStatus: FetchStatus.COMPLETE,
  };
  const main$ = new BehaviorSubject<DataMainMsg>({ fetchStatus: FetchStatus.COMPLETE });
  const documents$ = new BehaviorSubject<DataDocumentsMsg>({ fetchStatus: FetchStatus.COMPLETE });
  const totalHits$ = new BehaviorSubject<DataTotalHitsMsg>({ fetchStatus: FetchStatus.COMPLETE });
  let controller: AbortController | undefined;
  const set: Array<{ from: string; to: string }> = [];
  const data = { getAbortController: () => controller!, data$: { main$, documents$, totalHits$ } };
  const ctx: DiscoverToolContext = {
    snapshot: () => snapshot,
    data: () => data,
    runEsql: () => {},
    openEsqlTab: () => {},
    setTimeRange: (range) => {
      set.push(range);
      if (!applies) return;
      setTimeout(() => {
        snapshot = { ...snapshot, timeRange: range };
        if (!refetches) return;
        controller = new AbortController();
        main$.next({ fetchStatus: FetchStatus.LOADING });
        setTimeout(() => main$.next({ fetchStatus: FetchStatus.COMPLETE }), 20);
      }, 10);
    },
  };
  return { ctx, set, target: () => encodeTarget(snapshot) };
};

const tool = createSetTimeRangeTool(defineTool);

runToolConformance(tool, {
  makeCtx: () => makeFakeTab().ctx,
  validInput: {
    target: makeFakeTab().target(),
    from: '2026-01-01T00:00:00.000Z',
    to: '2026-01-02T00:00:00.000Z',
  },
});

describe('discover_set_time_range', () => {
  it('sets the range, follows the refetch, and returns a new target', async () => {
    const tab = makeFakeTab();
    const before = tab.target();
    const result = await executeDefinition(
      tool,
      tab.ctx,
      { target: before, from: '2026-01-01T00:00:00.000Z', to: '2026-01-02T00:00:00.000Z' },
      { callId: 'c' }
    );
    expect(tab.set).toEqual([{ from: '2026-01-01T00:00:00.000Z', to: '2026-01-02T00:00:00.000Z' }]);
    expect(result).toEqual({
      ok: true,
      callId: 'c',
      data: {
        target: expect.stringMatching(/^tab-1\./),
        timeRange: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-02T00:00:00.000Z' },
        fetchStatus: 'complete',
      },
    });
    expect(result.ok && result.data.target).not.toBe(before);
  });

  it('is a no-op when the range is already set', async () => {
    const tab = makeFakeTab();
    const result = await executeDefinition(tool, tab.ctx, {
      target: tab.target(),
      from: 'now-15m',
      to: 'now',
    });
    expect(result).toMatchObject({ ok: true, data: { fetchStatus: 'unchanged' } });
    expect(tab.set).toEqual([]);
  });

  it('accepts date math and rejects other text at the schema', async () => {
    const tab = makeFakeTab();
    expect(
      await executeDefinition(tool, tab.ctx, { target: tab.target(), from: 'now-7d/d', to: 'now' })
    ).toMatchObject({ ok: true });
    expect(
      await executeDefinition(tool, makeFakeTab().ctx, {
        target: 't',
        from: 'last week',
        to: 'now',
      })
    ).toMatchObject({ ok: false, code: 'invalid_input', effect: 'none' });
  });

  it('rejects a stale target without touching the time filter', async () => {
    const tab = makeFakeTab();
    const result = await executeDefinition(tool, tab.ctx, {
      target: 'tab-1.stale',
      from: 'now-1h',
      to: 'now',
    });
    expect(result).toMatchObject({ ok: false, code: 'stale_target', effect: 'none' });
    expect(tab.set).toEqual([]);
  });

  it('reports an unknown outcome if the range never shows up in the tab state', async () => {
    const tab = makeFakeTab({ applies: false });
    const quick = { ...tool, limits: { ...tool.limits, deadlineMs: 150 } };
    const result = await executeDefinition(quick, tab.ctx, {
      target: tab.target(),
      from: 'now-1h',
      to: 'now',
    });
    expect(result.ok).toBe(false);
    expect(['unknown_outcome', 'deadline_exceeded']).toContain(!result.ok && result.code);
    expect(['applied', 'unknown']).toContain(!result.ok && result.effect);
  });
});
