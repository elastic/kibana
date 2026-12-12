/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describe, expect, it } from 'vitest';

// Emits >512 MiB (larger than V8's maximum string length) and then fails an assertion.
// `scripts/vitest_all` must stream the 600 MiB output through its ring-buffered log file
// without crashing with `RangeError: Invalid string length` and strictly report exit code 10.
describe('negative canary: log buffer overload', () => {
  it('streams more than a JS string can hold without crashing the runner and reports failure', async () => {
    const oneMb = 'x'.repeat(1024 * 1024);
    const targetMb = Number(process.env.NEGATIVE_LOG_MB ?? 600);

    for (let index = 0; index < targetMb; index += 1) {
      if (!process.stdout.write(oneMb)) {
        await new Promise<void>((resolve) => process.stdout.once('drain', () => resolve()));
      }
    }

    expect('log_buffer_overload').toBe('caught');
  }, 60_000);
});
