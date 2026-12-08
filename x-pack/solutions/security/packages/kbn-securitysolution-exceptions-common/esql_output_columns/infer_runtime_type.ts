/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toIpRange } from './ip_range';
import { isIpValue, parseDateValue } from './validate_value';

/**
 * The types that an entry on a computed column is read as when the alerts that it matches are closed. The alerts index does not map a
 * computed column, and the type of the column is only known when the rule runs, so the type is guessed from the values of the entry.
 */
export type InferredRuntimeType = 'ip' | 'date' | 'keyword';

/** A date that names at least a day. A year, a month or a number is more likely a plain string than a date. */
const DAY_OR_MORE = /^\d{4}-\d{2}-\d{2}/;

const isIpOrCidr = (value: string): boolean =>
  value.includes('/') ? toIpRange(value) !== undefined : isIpValue(value);

const isDay = (value: string): boolean =>
  DAY_OR_MORE.test(value) && parseDateValue(value, 'date') !== undefined;

const getValues = ({ type, value }: { type: string; value?: unknown }): string[] => {
  if (type === 'match' && typeof value === 'string') {
    return [value];
  }
  if (type === 'match_any' && Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string');
  }
  return [];
};

/**
 * Guesses the type of the column of an entry from its values: `ip` when every value is an address or a CIDR block, `date` when every
 * value is a date that names a day or more, and `keyword` otherwise. A keyword runtime field compares text, which is right for
 * strings, numbers and booleans.
 */
export const inferRuntimeType = (entry: { type: string; value?: unknown }): InferredRuntimeType => {
  const values = getValues(entry);
  if (values.length === 0) {
    return 'keyword';
  }
  if (values.every(isIpOrCidr)) {
    return 'ip';
  }
  if (values.every(isDay)) {
    return 'date';
  }
  return 'keyword';
};
