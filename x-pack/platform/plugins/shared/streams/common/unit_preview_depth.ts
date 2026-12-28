/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// The depth limits of the pipeline preview requests. They are apart from the request schemas so
// that the browser can check a record before it sends it, without loading the schemas.

/** How deep the draft can nest, counting objects and arrays. A draft is about ten levels deep. */
export const UNIT_PREVIEW_MAX_DEPTH = 128;

/**
 * How deep a record can nest, the record itself included. OTLP wraps every value, so a log body
 * with ten maps inside each other is about fifty levels deep. This allows more than a hundred,
 * so that a record the service returned is not rejected, and still stops well before the depth
 * that overflows the stack.
 */
export const UNIT_PREVIEW_RECORD_MAX_DEPTH = 512;

const isContainer = (value: unknown): value is object =>
  typeof value === 'object' && value !== null;

// The body size does not bound the depth: a few KB can nest thousands of levels, which overflows
// the stack of the recursive walks that follow (the route's excess key check, the YAML
// serialiser). So this goes level by level, without recursion, and runs before them.
export const isWithinDepth = (value: unknown, maxDepth: number): boolean => {
  let level = [value].filter(isContainer);

  for (let depth = 1; level.length > 0; depth++) {
    if (depth > maxDepth) {
      return false;
    }
    level = level.flatMap((container) => Object.values(container).filter(isContainer));
  }

  return true;
};

/**
 * Whether the `simulate` route takes the record: it nests no deeper than
 * `UNIT_PREVIEW_RECORD_MAX_DEPTH`. One deeper record makes the route refuse the whole request.
 */
export const isUnitPreviewRecordWithinDepth = (record: unknown): boolean =>
  isWithinDepth(record, UNIT_PREVIEW_RECORD_MAX_DEPTH);
