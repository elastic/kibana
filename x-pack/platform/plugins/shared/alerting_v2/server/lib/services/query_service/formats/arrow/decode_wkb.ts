/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const Z_TYPE_OFFSET = 1000;
const PLAIN_NOTATION_MIN = 1e-3;
const PLAIN_NOTATION_MAX = 1e7;

/**
 * Formats a double as Java's `Double.toString` does. Both pick the shortest digits that
 * round-trip, except for subnormals, where Java may print two digits (`4.9E-324` vs `5e-324`).
 * Ported from `java.lang.Double.toString`, which `WellKnownText` uses for every coordinate.
 */
const formatJavaDouble = (value: number): string => {
  if (Number.isNaN(value)) {
    return 'NaN';
  }
  if (!Number.isFinite(value)) {
    return value > 0 ? 'Infinity' : '-Infinity';
  }
  if (value === 0) {
    return Object.is(value, -0) ? '-0.0' : '0.0';
  }

  const magnitude = Math.abs(value);
  if (magnitude >= PLAIN_NOTATION_MIN && magnitude < PLAIN_NOTATION_MAX) {
    const plain = String(value);
    return plain.includes('.') ? plain : `${plain}.0`;
  }

  const [mantissa, exponent] = value.toExponential().split('e');
  return `${mantissa.includes('.') ? mantissa : `${mantissa}.0`}E${Number(exponent)}`;
};

class WkbReader {
  private readonly view: DataView;
  private offset = 0;
  private littleEndian = false;

  constructor(bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  public get remaining(): number {
    return this.view.byteLength - this.offset;
  }

  public readByteOrder(): void {
    this.littleEndian = this.view.getUint8(this.offset) !== 0;
    this.offset += 1;
  }

  public readInt(): number {
    const value = this.view.getInt32(this.offset, this.littleEndian);
    this.offset += 4;
    return value;
  }

  public readDouble(): string {
    const value = this.view.getFloat64(this.offset, this.littleEndian);
    this.offset += 8;
    return formatJavaDouble(value);
  }

  /** Skips the byte order and type of a child geometry, keeping its byte order. */
  public readChildHeader(): void {
    this.readByteOrder();
    this.readInt();
  }
}

const readCoordinate = (reader: WkbReader, hasZ: boolean): string => {
  const ordinates = [reader.readDouble(), reader.readDouble()];
  if (hasZ) {
    ordinates.push(reader.readDouble());
  }
  return ordinates.join(' ');
};

const readLineString = (reader: WkbReader, hasZ: boolean): string => {
  const length = reader.readInt();
  if (length === 0) {
    return 'EMPTY';
  }
  return `(${Array.from({ length }, () => readCoordinate(reader, hasZ)).join(', ')})`;
};

const readRings = (reader: WkbReader, hasZ: boolean): string => {
  const length = reader.readInt();
  if (length === 0) {
    return 'EMPTY';
  }
  return `(${Array.from({ length }, () => readLineString(reader, hasZ)).join(', ')})`;
};

/** Reads `count` child geometries; Elasticsearch separates them with a bare comma. */
const readChildren = (reader: WkbReader, readChild: () => string): string => {
  const length = reader.readInt();
  if (length === 0) {
    return 'EMPTY';
  }
  return `(${Array.from({ length }, readChild).join(',')})`;
};

const readGeometry = (reader: WkbReader): string => {
  reader.readByteOrder();
  const type = reader.readInt();
  const hasZ = type > Z_TYPE_OFFSET;

  switch (hasZ ? type - Z_TYPE_OFFSET : type) {
    case 1:
      return `POINT (${readCoordinate(reader, hasZ)})`;
    case 2:
      return `LINESTRING ${readLineString(reader, hasZ)}`;
    case 3:
      return `POLYGON ${readRings(reader, hasZ)}`;
    case 4: {
      const length = reader.readInt();
      if (length === 0) {
        return 'MULTIPOINT EMPTY';
      }
      const points = Array.from({ length }, () => {
        reader.readChildHeader();
        return readCoordinate(reader, hasZ);
      });
      return `MULTIPOINT (${points.join(', ')})`;
    }
    case 5:
      return `MULTILINESTRING ${readChildren(reader, () => {
        reader.readChildHeader();
        return readLineString(reader, hasZ);
      })}`;
    case 6:
      return `MULTIPOLYGON ${readChildren(reader, () => {
        reader.readChildHeader();
        return readRings(reader, hasZ);
      })}`;
    case 7:
      return `GEOMETRYCOLLECTION ${readChildren(reader, () => readGeometry(reader))}`;
    case 17: {
      const [x, y, radius] = [reader.readDouble(), reader.readDouble(), reader.readDouble()];
      return `CIRCLE (${hasZ ? `${x} ${y} ${reader.readDouble()} ${radius}` : `${x} ${y} ${radius}`})`;
    }
    case 18: {
      const bounds = Array.from({ length: hasZ ? 6 : 4 }, () => reader.readDouble());
      return `BBOX (${bounds.join(', ')})`;
    }
    default:
      throw new Error(`unknown WKB geometry type ${type}`);
  }
};

/**
 * Formats an Arrow `geoarrow.wkb` value as the ES|QL JSON format does
 * (`WellKnownText.fromWKB`), for geo and cartesian points and shapes.
 * Ported from `WellKnownText.fromWKB` in Elasticsearch's
 * `libs/geo/src/main/java/org/elasticsearch/geometry/utils/WellKnownText.java`.
 */
export const decodeWkb = (value: unknown): string => {
  if (!(value instanceof Uint8Array)) {
    throw new Error(`expected bytes, got ${typeof value}`);
  }

  const reader = new WkbReader(value);
  const wkt = readGeometry(reader);
  if (reader.remaining !== 0) {
    throw new Error(`unexpected ${reader.remaining} bytes after the geometry`);
  }
  return wkt;
};
