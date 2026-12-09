/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { redactSecrets, tail } from './redact';

describe('redactSecrets', () => {
  it.each([
    ['https://elastic:changeme@localhost:9200/_cat', 'https://[redacted]@localhost:9200/_cat'],
    ['Authorization: Bearer abcdefghijklmnop', 'Authorization: Bearer [redacted]'],
    ['ApiKey Zm9vOmJhcmJhemJhemJheg==', 'ApiKey [redacted]'],
    ['api_key=supersecretvalue', 'api_key=[redacted]'],
    ['"password": "hunter22"', '"password": "[redacted]"'],
    ['token bkua_0123456789abcdef', 'token [redacted]'],
    ['key sk-abcdefghijklmnopqrstuvwxyz123', 'key [redacted]'],
  ])('redacts %j', (input, expected) => {
    expect(redactSecrets(input)).toBe(expected);
  });

  it('redacts long opaque strings but keeps ordinary log text', () => {
    const secret = 'A'.repeat(48);
    expect(redactSecrets(`value ${secret} done`)).toBe('value [redacted] done');
    expect(redactSecrets('Error: expect(received).toEqual(expected) // deep equality')).toBe(
      'Error: expect(received).toEqual(expected) // deep equality'
    );
  });
});

describe('tail', () => {
  it('keeps the end of long text', () => {
    expect(tail('abcdef', 3)).toBe('…def');
    expect(tail('abc', 3)).toBe('abc');
  });
});
