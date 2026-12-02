/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Throws unless the value is a finite number of at least 1. A NaN or infinite value makes the
 * comparisons false, so the cap would never deny. A fraction is allowed: a limit of 2.5 caps at 3.
 */
export const assertAtLeastOne = (name: string, value: number): void => {
  if (!Number.isFinite(value) || value < 1) {
    throw new Error(`[${name}] must be a finite number of at least 1, got ${value}`);
  }
};
