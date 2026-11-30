/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Rstest benchmark: sinon with Jest-sandbox-safe fake timers. sinon 22's `useFakeTimers()` fakes
// `process.nextTick` by default; under Jest that's the sandbox's copy of `process`, under Rstest the
// worker's real one, so Rstest's own failure reporting waits forever. Leave `nextTick` alone unless the
// caller chooses which timers to fake. The path bypasses the `sinon` alias that points here.
const sinon = require('../../../node_modules/sinon/lib/sinon.js');

const useFakeTimers = sinon.useFakeTimers.bind(sinon);
sinon.useFakeTimers = (config) => {
  const options =
    typeof config === 'number' || config instanceof Date ? { now: config } : { ...(config ?? {}) };
  if (!options.toFake && !options.toNotFake) options.toNotFake = ['nextTick'];
  return useFakeTimers(options);
};

module.exports = sinon;
