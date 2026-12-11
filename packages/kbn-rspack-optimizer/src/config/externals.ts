/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import * as UiSharedDepsSrc from '@kbn/ui-shared-deps-src';

/**
 * Returns true when the import is `react-redux` originating from a kea
 * node_modules context.  kea depends on an older react-redux (v7) and
 * must be redirected to `react-redux-v7` so it shares the same React
 * context as the `<Provider>` used by consumers like enterprise_search.
 *
 * Use this in:
 * - externals callbacks: skip externalizing so the NormalModuleReplacementPlugin fires
 * - NormalModuleReplacementPlugin: redirect `react-redux` → `react-redux-v7`
 */
export function isKeaReactReduxImport(
  context: string | undefined,
  request: string | undefined
): boolean {
  return !!context && request === 'react-redux' && /node_modules[\\/]kea/.test(context);
}

/**
 * Get externals mapping for shared dependencies.
 *
 * Spreads the canonical externals from @kbn/ui-shared-deps-src (the single
 * source of truth) so that any addition there is automatically picked up here.
 */
export function getExternals(): Record<string, string> {
  return {
    ...UiSharedDepsSrc.externals,

    // Node.js built-ins (rspack-specific, for browser compatibility)
    'node:crypto': 'commonjs crypto',

    // mongodb driver uses Node.js TCP/TLS — never bundle for browser.
    // Handlers that import it via dynamic import('mongodb') will only
    // run server-side; this external prevents build-time resolution errors.
    mongodb: 'commonjs mongodb',
    // Server-only URI parsing helper for the mongodb driver; loaded via
    // dynamic import alongside 'mongodb' above, same rationale.
    'mongodb-connection-string-url': 'commonjs mongodb-connection-string-url',
    // Native SQL Server (TDS) driver — server-only, keep out of the browser bundle.
    mssql: 'commonjs mssql',
    // Native MySQL driver — keep out of the browser bundle (mirrors webpack).
    mysql2: 'commonjs mysql2',
    'mysql2/promise': 'commonjs mysql2/promise',
    // Native Oracle (TNS) driver, Thin mode — server-only, keep out of the browser bundle.
    oracledb: 'commonjs oracledb',
    // Redis client (RESP protocol) — server-only, keep out of the browser bundle.
    ioredis: 'commonjs ioredis',
    // LDAP client — server-only, keep out of the browser bundle.
    ldapts: 'commonjs ldapts',
    // Native PostgreSQL driver — server-only, keep out of the browser bundle.
    pg: 'commonjs pg',
  };
}
