/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isUnrecordedConstructorCall } from './canvas_arguments';

describe('isUnrecordedConstructorCall', () => {
  it.each([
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
  ])('allows %s, which the recorder emits', (rrType) => {
    expect(isUnrecordedConstructorCall({ rr_type: rrType, args: [[1, 2]] })).toBe(false);
  });

  it.each(['WebSocket', 'EventSource', 'Audio', 'Worker', 'Function', 'XMLHttpRequest', 'Image'])(
    'refuses %s',
    (rrType) => {
      expect(isUnrecordedConstructorCall({ rr_type: rrType, args: ['x'] })).toBe(true);
    }
  );

  it('leaves the other shapes rrweb emits alone', () => {
    expect(isUnrecordedConstructorCall({ rr_type: 'ArrayBuffer', base64: 'AAA=' })).toBe(false);
    expect(isUnrecordedConstructorCall({ rr_type: 'HTMLImageElement', src: 'data:,' })).toBe(false);
    expect(isUnrecordedConstructorCall({ rr_type: 'WebGLBuffer', index: 0 })).toBe(false);
    expect(isUnrecordedConstructorCall({ rr_type: 'Blob', data: [] })).toBe(false);
  });

  it('ignores payloads that are not constructor calls', () => {
    expect(isUnrecordedConstructorCall({ args: ['x'] })).toBe(false);
    expect(isUnrecordedConstructorCall({ rr_type: 'WebSocket' })).toBe(false);
  });
});
