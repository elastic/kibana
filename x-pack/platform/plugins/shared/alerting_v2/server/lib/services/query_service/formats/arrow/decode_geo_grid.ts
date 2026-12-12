/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const GEOHASH_BASE_32 = '0123456789bcdefghjkmnpqrstuvwxyz';
const GEOHASH_MAX_LEVEL = 12;
const GEOHASH_LEVEL_RADIX = 16n;
const GEOHASH_CHAR_RADIX = 32n;
const UNSIGNED_LONG_BITS = 64;

const toBigInt = (value: unknown): bigint => {
  if (typeof value !== 'bigint') {
    throw new Error(`expected a 64-bit integer, got ${typeof value}`);
  }

  return value;
};

/**
 * Formats an Arrow `geohash` cell id as the ES|QL JSON format does (`Geohash.stringEncode`).
 * The id holds the level in its low 4 bits, preceded by 5 bits per base-32 character.
 * Ported from `Geohash.stringEncode(long)` in Elasticsearch's
 * `libs/geo/src/main/java/org/elasticsearch/geometry/utils/Geohash.java`.
 */
export const decodeGeohash = (value: unknown): string => {
  let cellId = toBigInt(value);
  const level = Number(cellId % GEOHASH_LEVEL_RADIX);
  if (level < 1 || level > GEOHASH_MAX_LEVEL) {
    throw new Error(`invalid geohash level ${level}`);
  }
  cellId /= GEOHASH_LEVEL_RADIX;

  const chars = new Array<string>(level);
  for (let index = level - 1; index >= 0; index--) {
    chars[index] = GEOHASH_BASE_32[Number(cellId % GEOHASH_CHAR_RADIX)];
    cellId /= GEOHASH_CHAR_RADIX;
  }

  return chars.join('');
};

/**
 * Formats an Arrow `geohex` cell id as the ES|QL JSON format does (`Long.toHexString` of the H3 index).
 * Ported from `H3.h3ToString` in Elasticsearch's `libs/h3/src/main/java/org/elasticsearch/h3/H3.java`.
 */
export const decodeGeohex = (value: unknown): string =>
  BigInt.asUintN(UNSIGNED_LONG_BITS, toBigInt(value)).toString(16);

/**
 * Formats an Arrow `geotile` struct as the ES|QL JSON format does (`zoom/x/y`).
 * Ported from `GeoTileUtils.stringEncode(long)` in Elasticsearch's
 * `server/src/main/java/org/elasticsearch/search/aggregations/bucket/geogrid/GeoTileUtils.java`.
 */
export const decodeGeotile = (value: unknown): string => {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('zoom' in value) ||
    !('x' in value) ||
    !('y' in value)
  ) {
    throw new Error('expected a struct of zoom, x and y');
  }

  const { zoom, x, y } = value;
  if (![zoom, x, y].every(Number.isInteger)) {
    throw new Error('expected integer zoom, x and y');
  }

  return `${zoom}/${x}/${y}`;
};
