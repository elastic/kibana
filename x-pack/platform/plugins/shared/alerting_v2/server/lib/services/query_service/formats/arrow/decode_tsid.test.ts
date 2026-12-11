/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { decodeTsid } from './decode_tsid';

describe('decodeTsid', () => {
  it('formats the bytes as unpadded base64url', () => {
    expect(decodeTsid(Uint8Array.from([0xfb, 0xff, 0xbf, 0x01]))).toBe('-_-_AQ');
  });

  it('formats only the bytes in view of a sliced array', () => {
    const bytes = Uint8Array.from([0x00, 0x24, 0x7b, 0x00]);

    expect(decodeTsid(bytes.subarray(1, 3))).toBe('JHs');
  });

  it('throws on a value that is not bytes', () => {
    expect(() => decodeTsid('JHs')).toThrow();
  });
});
