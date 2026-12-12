/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toJavaFloatValue } from './java_format';

/**
 * Decodes one Arrow `dense_vector` element into the number the ES|QL JSON format yields.
 * Ported from the `DENSE_VECTOR` case of `PositionToXContent` in Elasticsearch's
 * `x-pack/plugin/esql/src/main/java/org/elasticsearch/xpack/esql/action/PositionToXContent.java`.
 */
export const decodeDenseVectorElement = (value: unknown): number => {
  if (typeof value !== 'number') {
    throw new Error(`expected a float, got ${typeof value}`);
  }

  return toJavaFloatValue(value);
};
