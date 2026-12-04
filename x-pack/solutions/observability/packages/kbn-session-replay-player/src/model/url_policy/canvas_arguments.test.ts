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

  it('refuses a constructor name that is not text, which still names a constructor as a key', () => {
    expect(isUnrecordedConstructorCall({ rr_type: ['WebSocket'], args: ['x'] })).toBe(true);
    expect(isUnrecordedConstructorCall({ rr_type: 7, args: [] })).toBe(true);
  });

  it('refuses a constructor call that also carries the keys of another payload', () => {
    expect(isUnrecordedConstructorCall({ id: 999, value: '', rr_type: 'Promise', args: [] })).toBe(
      true
    );
    expect(
      isUnrecordedConstructorCall({ id: 1, attributes: {}, rr_type: 'WebSocket', args: null })
    ).toBe(true);
  });

  it('ignores payloads that are not constructor calls', () => {
    expect(isUnrecordedConstructorCall({ args: ['x'] })).toBe(false);
    expect(isUnrecordedConstructorCall({ rr_type: 'WebSocket' })).toBe(false);
  });
});
