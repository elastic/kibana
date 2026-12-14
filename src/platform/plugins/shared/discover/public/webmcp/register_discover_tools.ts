/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { RegistrationHandle, WebmcpStart } from '@kbn/webmcp-plugin/public';
import { createGetExperimentStateTool } from './definitions/get_experiment_state';
import { createOpenNewTabTool } from './definitions/open_new_tab';
import { createRunFixtureQueryTool } from './definitions/run_fixture_query';
import { createSetTimeRangeTool } from './definitions/set_time_range';
import type { DiscoverToolContext } from './tool_context';

/** The part of the plugin contract this module needs; keeps tests simple. */
export type DiscoverWebmcp = Pick<WebmcpStart, 'defineTool' | 'register'>;

/**
 * Registers Discover's pilot tools for the lifetime of `signal`. This module
 * is loaded only through the guarded dynamic import in
 * `useDiscoverWebmcpTools`, so it is absent from production bundles.
 *
 * Tools are registered in sequence; if a later one fails, the earlier ones
 * are disposed so the agent never sees a partial set.
 */
export async function registerDiscoverTools(
  webmcp: DiscoverWebmcp,
  ctx: DiscoverToolContext,
  signal: AbortSignal
): Promise<RegistrationHandle[]> {
  const definitions = [
    createGetExperimentStateTool(webmcp.defineTool),
    createRunFixtureQueryTool(webmcp.defineTool),
    createOpenNewTabTool(webmcp.defineTool),
    createSetTimeRangeTool(webmcp.defineTool),
  ];
  const handles: RegistrationHandle[] = [];

  for (const def of definitions) {
    const handle = await webmcp.register(def, ctx, signal);
    handles.push(handle);
    if (handle.status !== 'registered') {
      for (const earlier of handles) earlier.dispose();
      break;
    }
  }
  return handles;
}
