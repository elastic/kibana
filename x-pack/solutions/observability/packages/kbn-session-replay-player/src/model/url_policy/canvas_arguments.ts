/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Payload } from './fetch_attributes';

/**
 * rrweb serialises a canvas command argument that is a typed array, `DataView`, `ImageData` or
 * `ImageBitmap` as `{ rr_type: <constructor name>, args: [...] }`, and on replay calls
 * `new window[rr_type](...args)` in the page that runs the replayer. The name comes from the
 * recording, so only the constructors the recorder emits may be used; any other name would let a
 * recording make the viewer's browser construct, for example, a `WebSocket` or an `EventSource`.
 */
const RECORDED_CONSTRUCTORS: ReadonlySet<string> = new Set([
  'Float32Array',
  'Float64Array',
  'Int8Array',
  'Int16Array',
  'Int32Array',
  'Uint8Array',
  'Uint8ClampedArray',
  'Uint16Array',
  'Uint32Array',
  'DataView',
  'ImageData',
  'ImageBitmap',
]);

/**
 * Whether a payload asks the replayer to construct something the recorder never emits. It looks
 * at the keys rrweb dispatches on and at no other part of the payload's shape, and a name that is
 * not text counts as unrecorded: `window[['WebSocket']]` reads the same as `window.WebSocket`.
 */
export const isUnrecordedConstructorCall = (value: Payload): boolean =>
  'rr_type' in value &&
  'args' in value &&
  !(typeof value.rr_type === 'string' && RECORDED_CONSTRUCTORS.has(value.rr_type));
