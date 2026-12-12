/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { formatJavaDouble, formatJavaInstant } from './java_format';

const RANGE_SEPARATOR = '..';

const readBounds = (value: unknown): { from: unknown; to: unknown } => {
  if (typeof value !== 'object' || value === null || !('from' in value) || !('to' in value)) {
    throw new Error('expected a struct of from and to');
  }

  const { from, to } = value;
  return { from, to };
};

const toInstant = (bound: unknown): string => {
  if (typeof bound !== 'number') {
    throw new Error(`expected epoch millis, got ${typeof bound}`);
  }

  return formatJavaInstant(bound);
};

const toDouble = (bound: unknown, unbounded: number): string => {
  if (bound === null) {
    return formatJavaDouble(unbounded);
  }
  if (typeof bound !== 'number') {
    throw new Error(`expected a double, got ${typeof bound}`);
  }

  return formatJavaDouble(bound);
};

/**
 * Formats an Arrow `date_range` struct as the ES|QL JSON format does (`from..to` in UTC ISO-8601).
 * Ported from `EsqlDataTypeConverter.dateRangeToString` in Elasticsearch's
 * `x-pack/plugin/esql/src/main/java/org/elasticsearch/xpack/esql/type/EsqlDataTypeConverter.java`.
 */
export const decodeDateRange = (value: unknown): string => {
  const { from, to } = readBounds(value);
  return `${toInstant(from)}${RANGE_SEPARATOR}${toInstant(to)}`;
};

/**
 * Formats an Arrow `double_range` struct as the ES|QL JSON format does (`from..to` in Java
 * double notation). Arrow writes an open bound as null; JSON writes it as an infinity.
 * Ported from `EsqlDataTypeConverter.doubleRangeToString` in Elasticsearch's
 * `x-pack/plugin/esql/src/main/java/org/elasticsearch/xpack/esql/type/EsqlDataTypeConverter.java`.
 */
export const decodeDoubleRange = (value: unknown): string => {
  const { from, to } = readBounds(value);
  return `${toDouble(from, -Infinity)}${RANGE_SEPARATOR}${toDouble(to, Infinity)}`;
};
