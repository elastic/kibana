/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Transform, type Readable } from 'stream';
import Wreck from '@hapi/wreck';

const WRECK_READ_CLEANUP_APPLIED = Symbol.for('@kbn/server-http-tools/wreck-read-cleanup');

type WreckReadCallback = (err: Error | null, payload?: unknown) => void;
type WreckReadFn = (
  this: unknown,
  res: Readable,
  options: Record<string, unknown>,
  callback: WreckReadCallback
) => void;

interface WreckClientPrototype {
  _read?: WreckReadFn;
  [WRECK_READ_CLEANUP_APPLIED]?: boolean;
}

/**
 * Ensures `@hapi/wreck`'s internal `_read` unpipes its source stream on early
 * error termination so the detached `Recorder` stops receiving chunks while the
 * request stream drains. When the source passed to `_read` is itself a
 * `Transform` stream (such as `@hapi/subtext`'s `gunzip` or `inflate` decoder),
 * it is also destroyed so drained bytes do not buffer there. Readable-only
 * request streams (`IncomingMessage`, `Http2ServerRequest`) are left intact.
 *
 * Remove once `@hapi/wreck` unpipes and cleans up `Recorder` on early read
 * termination upstream. The payload timeout tests in `http_server.test.ts`
 * guard against upstream `_read` changes.
 */
export const ensureWreckReadCleanup = (): void => {
  const wreckPrototype = Object.getPrototypeOf(Wreck) as WreckClientPrototype | null;
  if (wreckPrototype?.[WRECK_READ_CLEANUP_APPLIED]) {
    return;
  }

  if (!wreckPrototype || typeof wreckPrototype._read !== 'function') {
    throw new Error(
      'Unable to attach payload stream cleanup: @hapi/wreck prototype._read is missing'
    );
  }

  const originalRead = wreckPrototype._read;

  wreckPrototype._read = function patchedWreckRead(
    this: unknown,
    res: Readable,
    options: Record<string, unknown>,
    callback: WreckReadCallback
  ): void {
    return originalRead.call(this, res, options, (err, payload) => {
      if (err) {
        if (typeof res?.unpipe === 'function') {
          res.unpipe();
        }

        // Wreck's finish() already attaches an error listener on `res` before
        // invoking the callback, so destroying a Transform decoder here is safe
        // and lets the raw HTTP request stream drain without further buffering.
        if (res instanceof Transform && !res.destroyed) {
          res.destroy();
        }
      }

      return callback(err, payload);
    });
  };

  wreckPrototype[WRECK_READ_CLEANUP_APPLIED] = true;
};
