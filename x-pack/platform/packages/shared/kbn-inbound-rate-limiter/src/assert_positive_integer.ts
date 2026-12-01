/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Throws unless the value is an integer of at least 1. A NaN, infinite, or fractional limit makes
 * the comparisons false, so the cap would never deny.
 */
export const assertPositiveInteger = (name: string, value: number): void => {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`[${name}] must be an integer of at least 1, got ${value}`);
  }
};
