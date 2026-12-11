/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Tests may value-import the devOnly plugin; bundled Discover code may not.
import { runToolConformance } from '@kbn/webmcp-plugin/public/conformance';
import { defineTool } from '@kbn/webmcp-plugin/public/define_tool';
import { executeDefinition } from '@kbn/webmcp-plugin/public/pipeline';
import { FetchStatus } from '../../application/types';
import { FIXTURE_TIME_RANGE } from '../fixture_catalog';
import { encodeTarget, type DiscoverToolContext, type DiscoverToolSnapshot } from '../tool_context';
import { createOpenNewTabTool } from './open_new_tab';

/** A fake tab whose `openEsqlTab` makes a new tab active after a tick, as Discover does. */
const makeFakeTab = ({
  switches = true,
  settles = true,
}: { switches?: boolean; settles?: boolean } = {}) => {
  let snapshot: DiscoverToolSnapshot = {
    tabId: 'tab-1',
    query: { esql: 'FROM start' },
    timeRange: { from: 'now-15m', to: 'now' },
    fetchStatus: FetchStatus.COMPLETE,
  };
  const opened: Array<{ esql: string; timeRange: { from: string; to: string } }> = [];
  const ctx: DiscoverToolContext = {
    snapshot: () => snapshot,
    data: () => undefined,
    runEsql: () => {},
    setTimeRange: () => {},
    openEsqlTab: (esql, timeRange) => {
      opened.push({ esql, timeRange });
      if (!switches) return;
      // The new tab appears loading first, then its initial fetch completes.
      setTimeout(() => {
        snapshot = { tabId: 'tab-2', query: { esql }, timeRange, fetchStatus: FetchStatus.LOADING };
      }, 10);
      if (!settles) return;
      setTimeout(() => {
        snapshot = { ...snapshot, fetchStatus: FetchStatus.COMPLETE };
      }, 30);
    },
  };
  return { ctx, opened, target: () => encodeTarget(snapshot) };
};

const tool = createOpenNewTabTool(defineTool);

runToolConformance(tool, {
  makeCtx: () => makeFakeTab().ctx,
  validInput: { target: makeFakeTab().target() },
});

describe('discover_open_new_tab', () => {
  it('opens an ES|QL tab on the fixture range and returns the new tab’s target', async () => {
    const tab = makeFakeTab();
    const before = tab.target();
    const result = await executeDefinition(tool, tab.ctx, { target: before }, { callId: 'c' });
    expect(tab.opened).toEqual([{ esql: 'FROM webmcp_fixture', timeRange: FIXTURE_TIME_RANGE }]);
    expect(result).toEqual({
      ok: true,
      callId: 'c',
      data: {
        target: expect.stringMatching(/^tab-2\./),
        mode: 'esql',
        timeRange: FIXTURE_TIME_RANGE,
      },
    });
    expect(result.ok && result.data.target).not.toBe(before);
  });

  it('rejects a stale target without opening anything', async () => {
    const tab = makeFakeTab();
    const result = await executeDefinition(tool, tab.ctx, { target: 'tab-1.stale' });
    expect(result).toMatchObject({ ok: false, code: 'stale_target', effect: 'none' });
    expect(tab.opened).toEqual([]);
  });

  it('does not return while the new tab\u2019s initial fetch is still loading', async () => {
    const tab = makeFakeTab({ settles: false });
    const quick = { ...tool, limits: { ...tool.limits, deadlineMs: 80 } };
    const result = await executeDefinition(quick, tab.ctx, { target: tab.target() });
    expect(result.ok).toBe(false);
    expect(['deadline_exceeded', 'unknown_outcome']).toContain(!result.ok && result.code);
  });

  it('reports an unknown outcome if the new tab never becomes active before the deadline', async () => {
    const tab = makeFakeTab({ switches: false });
    const quick = { ...tool, limits: { ...tool.limits, deadlineMs: 60 } };
    const result = await executeDefinition(quick, tab.ctx, { target: tab.target() });
    expect(result.ok).toBe(false);
    expect(['deadline_exceeded', 'unknown_outcome']).toContain(!result.ok && result.code);
    expect(['unknown', 'applied']).toContain(!result.ok && result.effect);
    expect(tab.opened).toHaveLength(1);
  });
});
