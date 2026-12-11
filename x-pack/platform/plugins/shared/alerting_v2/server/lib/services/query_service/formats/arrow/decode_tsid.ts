/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Formats an Arrow `_tsid` value as the ES|QL JSON format does (unpadded base64url).
 * Ported from `TimeSeriesIdFieldMapper.encodeTsid` in Elasticsearch's
 * `server/src/main/java/org/elasticsearch/index/mapper/TimeSeriesIdFieldMapper.java`.
 */
export const decodeTsid = (value: unknown): string => {
  if (!(value instanceof Uint8Array)) {
    throw new Error(`expected _tsid bytes, got ${typeof value}`);
  }

  return Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('base64url');
};
