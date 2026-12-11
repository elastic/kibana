/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { decodeDenseVectorElement } from './decode_dense_vector';

describe('decodeDenseVectorElement', () => {
  it('drops the float32 widening artifacts', () => {
    expect(decodeDenseVectorElement(0.30000001192092896)).toBe(0.3);
  });

  it('throws on a value that is not a number', () => {
    expect(() => decodeDenseVectorElement('0.3')).toThrow();
  });
});
