/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ScoutServerConfig } from '../../../../../types';
import { servers as evalsTracingConfig } from '../../evals_tracing/stateful/classic.stateful.config';

/**
 * Evals config set for the dev-only WebMCP Discover tools
 * (`@kbn/evals-suite-webmcp`). Extends `evals_tracing` and opts the `webmcp`
 * plugin in: it is `devOnly` and disabled by default, and `enabled` must be
 * present at boot, which is why a config set is needed. Scout starts Kibana
 * from source with `--dev`, so the plugin is discovered and Discover's
 * `NODE_ENV`-guarded tool module is in the bundle.
 */
export const servers: ScoutServerConfig = {
  ...evalsTracingConfig,
  kbnTestServer: {
    ...evalsTracingConfig.kbnTestServer,
    serverArgs: [...evalsTracingConfig.kbnTestServer.serverArgs, '--webmcp.enabled=true'],
  },
};
