/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { readFileSync } from 'fs';
import { resolve } from 'path';
import { REPO_ROOT } from '@kbn/repo-info';
// Tests may value-import the devOnly plugin; bundled Discover code may not.
import { createFakeAdapter } from '@kbn/webmcp-plugin/public/adapter/adapter';
import { defineTool } from '@kbn/webmcp-plugin/public/define_tool';
import { createRegistry } from '@kbn/webmcp-plugin/public/registry';
import { FetchStatus } from '../application/types';
import { registerDiscoverTools } from './register_discover_tools';
import type { DiscoverToolContext } from './tool_context';

const ctx: DiscoverToolContext = {
  snapshot: () => ({
    tabId: 'tab-1',
    query: { esql: 'FROM logs' },
    timeRange: { from: 'now-15m', to: 'now' },
    fetchStatus: FetchStatus.COMPLETE,
  }),
  data: () => undefined,
  runEsql: () => {},
  openEsqlTab: () => {},
  setTimeRange: () => {},
};

const frozenProtocol = JSON.parse(
  readFileSync(
    resolve(REPO_ROOT, 'src/platform/plugins/shared/webmcp/research/protocol/protocol.json'),
    'utf8'
  )
) as { version: string; armBTools: string[] };

describe('registerDiscoverTools', () => {
  it('registers exactly the tool set frozen in the protocol manifest, in order', async () => {
    const adapter = createFakeAdapter();
    const registry = createRegistry({ adapter });
    const handles = await registerDiscoverTools(
      { defineTool, register: registry.register },
      ctx,
      new AbortController().signal
    );
    expect(handles.map((h) => h.name)).toEqual(frozenProtocol.armBTools);
  });

  it('registers the pilot tools through the plugin and they execute natively', async () => {
    const adapter = createFakeAdapter();
    const registry = createRegistry({ adapter });
    const controller = new AbortController();

    const handles = await registerDiscoverTools(
      { defineTool, register: registry.register },
      ctx,
      controller.signal
    );

    expect(handles.map((h) => [h.name, h.status])).toEqual([
      ['discover_get_experiment_state', 'registered'],
      ['discover_run_fixture_query', 'registered'],
      ['discover_open_new_tab', 'registered'],
      ['discover_set_time_range', 'registered'],
    ]);
    expect(adapter.live().map((t) => t.name)).toEqual([
      'discover_get_experiment_state',
      'discover_run_fixture_query',
      'discover_open_new_tab',
      'discover_set_time_range',
    ]);

    const result = await adapter.execute('discover_get_experiment_state', {});
    expect(result).toMatchObject({ ok: true, data: { mode: 'esql', fetchStatus: 'complete' } });

    controller.abort();
    expect(adapter.live()).toEqual([]);
  });

  it('disposes earlier registrations when a later one fails', async () => {
    const adapter = createFakeAdapter({ rejectNames: ['discover_set_time_range'] });
    const registry = createRegistry({ adapter });

    const handles = await registerDiscoverTools(
      { defineTool, register: registry.register },
      ctx,
      new AbortController().signal
    );

    expect(handles.map((h) => h.status)).toEqual(['disposed', 'disposed', 'disposed', 'failed']);
    expect(adapter.live()).toEqual([]);
  });
});
