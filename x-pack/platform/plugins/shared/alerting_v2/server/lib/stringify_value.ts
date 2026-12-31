/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toString } from 'lodash';

/**
 * Turns a value of unknown shape into text. Missing values become an empty string, scalars
 * their usual text, arrays their elements joined by a comma, and other objects JSON, so they
 * stay readable instead of becoming `[object Object]`.
 */
export const stringifyValue = (value: unknown): string => {
  if (Array.isArray(value)) {
    return value.map(stringifyValue).join(',');
  }
  if (typeof value === 'object' && value !== null) {
    return JSON.stringify(value) ?? '';
  }
  return toString(value);
};
