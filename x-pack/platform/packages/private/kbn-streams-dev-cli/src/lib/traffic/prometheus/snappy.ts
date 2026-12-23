/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const MAX_LITERAL_BYTES = 65_536;
/** Tag of a literal whose length follows in two little-endian bytes (snappy format, 2.1). */
const LITERAL_WITH_16_BIT_LENGTH = 61 * 4;

const encodeVarint = (value: number): number[] => {
  const bytes: number[] = [];
  let rest = value;
  while (rest >= 0x80) {
    bytes.push((rest % 0x80) + 0x80);
    rest = Math.floor(rest / 0x80);
  }
  bytes.push(rest);
  return bytes;
};

/**
 * Wraps bytes in the snappy block format Prometheus remote write requires, without
 * compressing them: the block is the length followed by literal chunks. Every snappy
 * decoder reads it, and it keeps a compression library out of a development tool whose
 * payloads are a few kilobytes.
 */
export const encodeSnappyBlock = (data: Uint8Array): Uint8Array<ArrayBuffer> => {
  const chunks: number[] = encodeVarint(data.length);
  for (let offset = 0; offset < data.length; offset += MAX_LITERAL_BYTES) {
    const literal = data.subarray(offset, offset + MAX_LITERAL_BYTES);
    const lengthMinusOne = literal.length - 1;
    chunks.push(LITERAL_WITH_16_BIT_LENGTH, lengthMinusOne % 256, Math.floor(lengthMinusOne / 256));
    chunks.push(...literal);
  }
  return Uint8Array.from(chunks);
};
