/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Keeps the Vitest main runner process hanging in teardown after tests pass so
// `scripts/vitest_all`'s teardown hang watchdog is exercised deterministically.
export const setup = (): (() => Promise<void>) => {
  return async () => {
    setInterval(() => {}, 60_000);
    await new Promise<void>(() => {});
  };
};
