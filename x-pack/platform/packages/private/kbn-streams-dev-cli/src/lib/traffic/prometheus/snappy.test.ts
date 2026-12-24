/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { encodeSnappyBlock } from './snappy';

/** Tag byte of a literal whose length follows in two bytes: type 0, length code 61. */
const LITERAL_TAG = 61 * 4;

/** Reads a block made only of literals: enough to check ours against the format. */
const decodeLiterals = (block: Uint8Array): { declaredLength: number; data: number[] } => {
  let offset = 0;
  let declaredLength = 0;
  for (let shift = 0; ; shift += 7) {
    const byte = block[offset++];
    declaredLength += (byte % 0x80) * 2 ** shift;
    if (byte < 0x80) {
      break;
    }
  }
  const data: number[] = [];
  while (offset < block.length) {
    expect(block[offset]).toBe(LITERAL_TAG);
    const length = block[offset + 1] + block[offset + 2] * 256 + 1;
    data.push(...block.subarray(offset + 3, offset + 3 + length));
    offset += 3 + length;
  }
  return { declaredLength, data };
};

describe('encodeSnappyBlock', () => {
  it('writes the uncompressed length, then the bytes as one literal', () => {
    expect([...encodeSnappyBlock(Uint8Array.from([7, 8, 9]))]).toEqual([
      3,
      LITERAL_TAG,
      2,
      0,
      7,
      8,
      9,
    ]);
  });

  it('writes nothing but the length for no bytes', () => {
    expect([...encodeSnappyBlock(new Uint8Array(0))]).toEqual([0]);
  });

  it('splits what does not fit one literal, losing nothing', () => {
    const data = Uint8Array.from({ length: 150_000 }, (_, index) => index % 251);

    const { declaredLength, data: decoded } = decodeLiterals(encodeSnappyBlock(data));

    expect(declaredLength).toBe(150_000);
    expect(decoded).toEqual([...data]);
  });
});
