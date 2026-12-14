/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createPlaywrightConfig } from '@kbn/scout';

/**
 * Dev-only WebMCP checks on the default Scout server config set: the plugin is on by default in
 * dev mode. SCOUT_WEBMCP=true makes Scout launch Chrome with WebMCP and a CDP port:
 *
 *   SCOUT_WEBMCP=true node scripts/scout run-tests --arch stateful --domain classic \
 *     --config src/platform/plugins/shared/webmcp/test/scout/ui/playwright.config.ts
 *
 * Add SCOUT_WEBMCP_HOLD_MS=<ms> to keep the logged-in Discover page open so an agent can attach
 * chrome-devtools-mcp to the browser (see the plugin README).
 */
export default createPlaywrightConfig({
  testDir: './tests',
  workers: 1,
});
