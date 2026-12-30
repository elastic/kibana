/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const RUN_START = Date.UTC(2026, 0, 1);
/** Another start, of which every part differs, to find what depends on the time. */
export const OTHER_RUN_START = Date.UTC(2027, 1, 3, 4, 5, 6);
const SECOND = 1000;

/**
 * Runs `callback` with a clock that starts at the same instant every time, so a time a handler
 * sends is the same in each run and doesn't pass for a value that depends on the inputs. The clock
 * moves in whole seconds, so a handler that polls until a deadline still ends. It replaces the
 * global `Date`, so calls can't overlap.
 */
export const withRunClock = async <T>(
  callback: () => Promise<T>,
  runStart: number = RUN_START
): Promise<T> => {
  const OriginalDate = globalThis.Date;
  const startedAt = performance.now();
  const now = (): number =>
    runStart + Math.floor((performance.now() - startedAt) / SECOND) * SECOND;
  globalThis.Date = new Proxy(OriginalDate, {
    construct: (target, args) => Reflect.construct(target, args.length > 0 ? args : [now()]),
    apply: () => new OriginalDate(now()).toString(),
    get: (target, key) => (key === 'now' ? now : Reflect.get(target, key)),
  });
  try {
    return await callback();
  } finally {
    globalThis.Date = OriginalDate;
  }
};
