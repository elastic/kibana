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
import type { DiscoverToolContext, DiscoverToolSnapshot } from '../tool_context';
import { createGetExperimentStateTool } from './get_experiment_state';

const makeCtx = (snapshot?: DiscoverToolSnapshot): DiscoverToolContext => ({
  snapshot: () => snapshot,
  data: () => undefined,
  runEsql: () => {},
  openEsqlTab: () => {},
  setTimeRange: () => {},
});

const esqlTab: DiscoverToolSnapshot = {
  tabId: 'tab-1',
  query: { esql: 'FROM logs-secret | LIMIT 10' },
  timeRange: { from: 'now-15m', to: 'now' },
  fetchStatus: FetchStatus.COMPLETE,
};

const tool = createGetExperimentStateTool(defineTool);

runToolConformance(tool, { makeCtx: () => makeCtx(esqlTab) });

describe('discover_get_experiment_state', () => {
  it('is read-only and routed through the debugging category', () => {
    expect(tool.annotations).toEqual({
      readOnlyHint: true,
      consequentialHint: false,
      untrustedContentHint: false,
      debugging: true,
    });
  });

  it('returns the allowlisted summary including the query text', async () => {
    const result = await executeDefinition(tool, makeCtx(esqlTab), {}, { callId: 'c' });
    expect(result).toEqual({
      ok: true,
      callId: 'c',
      data: {
        target: expect.stringMatching(/^tab-1\./),
        mode: 'esql',
        query: 'FROM logs-secret | LIMIT 10',
        timeRange: { from: 'now-15m', to: 'now' },
        fetchStatus: 'complete',
      },
    });
  });

  it('omits the time range when the tab has none and reports dataView mode', async () => {
    const result = await executeDefinition(
      tool,
      makeCtx({ ...esqlTab, query: { query: '', language: 'kuery' }, timeRange: undefined }),
      {}
    );
    expect(result).toMatchObject({ ok: true, data: { mode: 'dataView' } });
    expect(result.ok && 'timeRange' in result.data).toBe(false);
  });

  it('is unavailable without an active tab', async () => {
    const result = await executeDefinition(tool, makeCtx(undefined), {});
    expect(result).toMatchObject({ ok: false, code: 'unavailable', effect: 'none' });
  });
});
