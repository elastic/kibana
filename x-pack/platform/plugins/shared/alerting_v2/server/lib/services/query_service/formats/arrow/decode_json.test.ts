/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { decodeJson } from './decode_json';

describe('decodeJson', () => {
  it('parses an object', () => {
    expect(decodeJson('{"service":{"name":"api"},"tags":["a","b"],"count":3}')).toEqual({
      service: { name: 'api' },
      tags: ['a', 'b'],
      count: 3,
    });
  });

  it('parses an empty object', () => {
    expect(decodeJson('{}')).toEqual({});
  });

  it('throws on text that is not JSON', () => {
    expect(() => decodeJson('service: api')).toThrow(SyntaxError);
  });

  it('throws on a value that is not text', () => {
    expect(() => decodeJson(Uint8Array.of(123, 125))).toThrow();
  });
});
