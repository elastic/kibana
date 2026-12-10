/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { decodeWkb } from './decode_wkb';

const POINT = 1;
const LINESTRING = 2;
const POLYGON = 3;
const MULTIPOINT = 4;
const MULTILINESTRING = 5;
const MULTIPOLYGON = 6;
const GEOMETRYCOLLECTION = 7;
const CIRCLE = 17;
const BBOX = 18;
const Z = 1000;

/** Writes the WKB parts of a geometry: a header (byte order and type), counts and coordinates. */
const wkbWriter = (littleEndian: boolean) => {
  const bytes = (size: number, write: (view: DataView) => void): number[] => {
    const view = new DataView(new ArrayBuffer(size));
    write(view);
    return Array.from(new Uint8Array(view.buffer));
  };

  return {
    header: (type: number) =>
      bytes(5, (view) => {
        view.setUint8(0, littleEndian ? 1 : 0);
        view.setInt32(1, type, littleEndian);
      }),
    count: (value: number) => bytes(4, (view) => view.setInt32(0, value, littleEndian)),
    coords: (...values: number[]) =>
      bytes(8 * values.length, (view) =>
        values.forEach((value, index) => view.setFloat64(8 * index, value, littleEndian))
      ),
  };
};

const { header, count, coords } = wkbWriter(true);
const bigEndian = wkbWriter(false);

const wkb = (...parts: number[][]): Uint8Array => Uint8Array.from(parts.flat());

describe('decodeWkb', () => {
  describe('coordinates', () => {
    it.each([
      [1, '1.0'],
      [-12.5, '-12.5'],
      [0, '0.0'],
      [-0, '-0.0'],
      [23.72749998781085, '23.72749998781085'],
      [0.001, '0.001'],
      [0.0001, '1.0E-4'],
      [1.5e-5, '1.5E-5'],
      [9999999.5, '9999999.5'],
      [1e7, '1.0E7'],
      [-123456789.123, '-1.23456789123E8'],
      [NaN, 'NaN'],
      [Infinity, 'Infinity'],
    ])('formats %p as Java Double.toString does', (value, formatted) => {
      expect(decodeWkb(wkb(header(POINT), coords(value, 0)))).toBe(`POINT (${formatted} 0.0)`);
    });
  });

  describe('geometries', () => {
    it.each([
      ['POINT (1.0 2.0)', wkb(header(POINT), coords(1, 2))],
      ['POINT (1.0 2.0 3.0)', wkb(header(POINT + Z), coords(1, 2, 3))],
      ['LINESTRING (1.0 2.0, 3.0 4.0)', wkb(header(LINESTRING), count(2), coords(1, 2, 3, 4))],
      [
        'POLYGON ((0.0 0.0, 4.0 0.0, 0.0 4.0, 0.0 0.0), (1.0 1.0, 2.0 1.0, 1.0 2.0, 1.0 1.0))',
        wkb(
          header(POLYGON),
          count(2),
          count(4),
          coords(0, 0, 4, 0, 0, 4, 0, 0),
          count(4),
          coords(1, 1, 2, 1, 1, 2, 1, 1)
        ),
      ],
      [
        'MULTIPOINT (1.0 2.0, 3.0 4.0)',
        wkb(header(MULTIPOINT), count(2), header(POINT), coords(1, 2), header(POINT), coords(3, 4)),
      ],
      [
        'MULTILINESTRING ((1.0 2.0, 3.0 4.0),(5.0 6.0, 7.0 8.0))',
        wkb(
          header(MULTILINESTRING),
          count(2),
          header(LINESTRING),
          count(2),
          coords(1, 2, 3, 4),
          header(LINESTRING),
          count(2),
          coords(5, 6, 7, 8)
        ),
      ],
      [
        'MULTIPOLYGON (((0.0 0.0, 1.0 0.0, 0.0 1.0, 0.0 0.0)),((5.0 5.0, 6.0 5.0, 5.0 6.0, 5.0 5.0)))',
        wkb(
          header(MULTIPOLYGON),
          count(2),
          header(POLYGON),
          count(1),
          count(4),
          coords(0, 0, 1, 0, 0, 1, 0, 0),
          header(POLYGON),
          count(1),
          count(4),
          coords(5, 5, 6, 5, 5, 6, 5, 5)
        ),
      ],
      [
        'GEOMETRYCOLLECTION (POINT (1.0 2.0),LINESTRING (3.0 4.0, 5.0 6.0))',
        wkb(
          header(GEOMETRYCOLLECTION),
          count(2),
          header(POINT),
          coords(1, 2),
          header(LINESTRING),
          count(2),
          coords(3, 4, 5, 6)
        ),
      ],
      ['CIRCLE (1.0 2.0 10.0)', wkb(header(CIRCLE), coords(1, 2, 10))],
      ['CIRCLE (1.0 2.0 3.0 10.0)', wkb(header(CIRCLE + Z), coords(1, 2, 10, 3))],
      ['BBOX (-10.0, 10.0, 20.0, -20.0)', wkb(header(BBOX), coords(-10, 10, 20, -20))],
    ])('formats %s', (wkt, bytes) => {
      expect(decodeWkb(bytes)).toBe(wkt);
    });

    it.each([
      ['LINESTRING EMPTY', wkb(header(LINESTRING), count(0))],
      ['POLYGON EMPTY', wkb(header(POLYGON), count(0))],
      ['MULTIPOINT EMPTY', wkb(header(MULTIPOINT), count(0))],
      ['MULTILINESTRING EMPTY', wkb(header(MULTILINESTRING), count(0))],
      ['MULTIPOLYGON EMPTY', wkb(header(MULTIPOLYGON), count(0))],
      ['GEOMETRYCOLLECTION EMPTY', wkb(header(GEOMETRYCOLLECTION), count(0))],
    ])('formats %s', (wkt, bytes) => {
      expect(decodeWkb(bytes)).toBe(wkt);
    });
  });

  describe('byte order', () => {
    it('reads big-endian geometries', () => {
      expect(decodeWkb(wkb(bigEndian.header(POINT), bigEndian.coords(1, 2)))).toBe(
        'POINT (1.0 2.0)'
      );
    });

    it('reads each child of a collection in its own byte order', () => {
      const bytes = wkb(
        header(GEOMETRYCOLLECTION),
        count(2),
        bigEndian.header(POINT),
        bigEndian.coords(1, 2),
        header(POINT),
        coords(3, 4)
      );

      expect(decodeWkb(bytes)).toBe('GEOMETRYCOLLECTION (POINT (1.0 2.0),POINT (3.0 4.0))');
    });
  });

  describe('invalid input', () => {
    it('throws on an unknown geometry type', () => {
      expect(() => decodeWkb(wkb(header(99), coords(1, 2)))).toThrow(
        'unknown WKB geometry type 99'
      );
    });

    it('throws on truncated bytes', () => {
      expect(() => decodeWkb(wkb(header(POINT), coords(1)))).toThrow(RangeError);
    });

    it('throws on bytes left after the geometry', () => {
      expect(() => decodeWkb(wkb(header(POINT), coords(1, 2, 3)))).toThrow(
        'unexpected 8 bytes after the geometry'
      );
    });

    it('throws on a value that is not bytes', () => {
      expect(() => decodeWkb('POINT (1 2)')).toThrow('expected bytes, got string');
    });
  });
});
