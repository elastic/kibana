/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const PLAIN_NOTATION_MIN = 1e-3;
const PLAIN_NOTATION_MAX = 1e7;
const MAX_PLAIN_YEAR = 9999;
const YEAR_DIGITS = 4;
const JAVA_MIN_DIGITS = 2;
const FLOAT_MAX_DIGITS = 9;

const toPrecisionNumber = (value: number, digits: number): number =>
  Number(value.toPrecision(digits));

/**
 * Returns the number a JSON reader gets when Java prints a float with `Float.toString`: the
 * shortest decimal of at least two digits that rounds back to the float, the closest one on a tie.
 * Ported from `java.lang.Float.toString`, which Elasticsearch uses for `dense_vector` elements.
 */
export const toJavaFloatValue = (value: number): number => {
  if (!Number.isFinite(value) || value === 0) {
    return value;
  }

  for (let digits = JAVA_MIN_DIGITS; digits <= FLOAT_MAX_DIGITS; digits++) {
    const closest = toPrecisionNumber(value, digits);
    // Next to a power of two the float's rounding interval is lopsided, so a neighbour can fit when the closest does not.
    const step = 10 ** (Math.floor(Math.log10(Math.abs(closest))) - digits + 1);
    const [match] = [closest, closest - step, closest + step]
      .map((candidate) => toPrecisionNumber(candidate, digits))
      .filter((candidate) => Math.fround(candidate) === value)
      .sort((left, right) => Math.abs(left - value) - Math.abs(right - value));

    if (match !== undefined) {
      return match;
    }
  }

  throw new Error(`${value} is not a 32-bit float`);
};

/**
 * Formats a double as Java's `Double.toString` does: the shortest digits that round-trip, but
 * at least two, the closest ones when a single digit would do (`4.9E-324`, not `5.0E-324`).
 * Ported from `java.lang.Double.toString`, which Elasticsearch uses for doubles it renders as text.
 */
export const formatJavaDouble = (value: number): string => {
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

  const [mantissa, exponent] = toJavaExponential(value).split('e');
  return `${mantissa.includes('.') ? mantissa : `${mantissa}.0`}E${Number(exponent)}`;
};

const toJavaExponential = (value: number): string => {
  const shortest = value.toExponential();
  if (shortest.includes('.')) {
    return shortest;
  }

  // Only a subnormal's rounding interval is wide enough for this to differ from `d.0`.
  const twoDigits = value.toExponential(JAVA_MIN_DIGITS - 1);
  return Number(twoDigits) === value ? twoDigits : shortest;
};

/**
 * Formats epoch millis as the ES|QL JSON format formats a UTC date (`strict_date_optional_time`
 * with millis). It differs from `Date.toISOString` only in the year: four digits padded, a sign
 * only when negative or beyond 9999 (`-0001`, `+10000`).
 * Ported from `DEFAULT_DATE_TIME_FORMATTER` in Elasticsearch's
 * `x-pack/plugin/esql/src/main/java/org/elasticsearch/xpack/esql/type/EsqlDataTypeConverter.java`.
 */
export const formatJavaInstant = (millis: number): string => {
  const date = new Date(millis);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`instant ${millis} is out of range`);
  }

  const iso = date.toISOString();
  const afterYear = iso.slice(iso.indexOf('-', 1));
  const year = date.getUTCFullYear();
  const digits = String(Math.abs(year)).padStart(YEAR_DIGITS, '0');
  const sign = year < 0 ? '-' : year > MAX_PLAIN_YEAR ? '+' : '';

  return `${sign}${digits}${afterYear}`;
};
