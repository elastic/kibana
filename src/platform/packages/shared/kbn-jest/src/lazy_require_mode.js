/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Lazy requires defer the require of an import until a binding from it is first used. `packages`
// defers non-relative imports only; `all` defers relative imports too, so the named re-exports of
// barrel files become lazy getters.
const LAZY_REQUIRE_MODES = ['off', 'packages', 'all'];

/**
 * Throws unless `mode` is a lazy-require mode; `source` names where the value came from.
 *
 * @param {string} mode
 * @param {string} source
 * @returns {void}
 */
const assertLazyRequireMode = (mode, source) => {
  if (!LAZY_REQUIRE_MODES.includes(mode)) {
    throw new Error(`${source} must be one of ${LAZY_REQUIRE_MODES.join(', ')}, got "${mode}"`);
  }
};

/**
 * Returns the lazy-require mode for unit test configs: `all` unless `KBN_JEST_LAZY_REQUIRE` says
 * otherwise. Integration test presets always use `off`.
 *
 * @returns {'off' | 'packages' | 'all'}
 */
const getLazyRequireMode = () => {
  const mode = process.env.KBN_JEST_LAZY_REQUIRE || 'all';
  assertLazyRequireMode(mode, 'KBN_JEST_LAZY_REQUIRE');
  return mode;
};

module.exports = { assertLazyRequireMode, getLazyRequireMode };
