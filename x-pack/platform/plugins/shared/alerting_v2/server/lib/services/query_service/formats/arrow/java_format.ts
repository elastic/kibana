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

/**
 * Formats a double as Java's `Double.toString` does. Both pick the shortest digits that
 * round-trip, except for subnormals, where Java may print two digits (`4.9E-324` vs `5e-324`).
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

  const [mantissa, exponent] = value.toExponential().split('e');
  return `${mantissa.includes('.') ? mantissa : `${mantissa}.0`}E${Number(exponent)}`;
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
