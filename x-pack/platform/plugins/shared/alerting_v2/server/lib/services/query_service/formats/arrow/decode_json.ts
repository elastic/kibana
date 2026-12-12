/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Parses the JSON text Arrow carries for `_source` and `flattened` values into
 * the object the ES|QL JSON format returns.
 */
export const decodeJson = (value: unknown): unknown => {
  if (typeof value !== 'string') {
    throw new Error(`expected JSON text, got ${typeof value}`);
  }

  return JSON.parse(value);
};
