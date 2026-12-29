/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const { TestEnvironment } = require('jest-environment-jsdom');

// Server code running in JSDom-based integration tests must reach real HTTP servers (ES snapshots,
// Kibana's own APIs, etc.), which JSDom's XMLHttpRequest-based fetch polyfill can't do because it
// enforces CORS. Node's fetch also rejects AbortSignals created by JSDom, so the abort classes come
// from Node too. `FormData` stays JSDom's: browser code appends JSDom `File`s, which Node's rejects.
const NODE_FETCH_GLOBALS = [
  'fetch',
  'Request',
  'Response',
  'Headers',
  'AbortController',
  'AbortSignal',
];

class JsdomWithNodeFetchEnvironment extends TestEnvironment {
  constructor(config, context) {
    super(config, context);
    for (const name of NODE_FETCH_GLOBALS) {
      this.global[name] = globalThis[name];
    }
  }
}

module.exports = JsdomWithNodeFetchEnvironment;
