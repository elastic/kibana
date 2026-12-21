/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  defaultContentTypeFor,
  isJsonShapedBody,
  normalizeHeaders,
  normalizePathSlashes,
  parseJsonBody,
} from './api_client';

describe('normalizePathSlashes', () => {
  it('strips leading slashes so the path resolves against the base URL', () => {
    expect(normalizePathSlashes('/api/status')).toBe('api/status');
    expect(normalizePathSlashes('///api/status')).toBe('api/status');
    expect(normalizePathSlashes('api/status')).toBe('api/status');
  });
});

describe('isJsonShapedBody', () => {
  it('is true for the values that should be serialized', () => {
    expect(isJsonShapedBody({ a: 1 })).toBe(true);
    expect(isJsonShapedBody([1, 2])).toBe(true);
  });

  it('is false for binary and primitive bodies', () => {
    expect(isJsonShapedBody('raw')).toBe(false);
    expect(isJsonShapedBody(Buffer.from('raw'))).toBe(false);
    expect(isJsonShapedBody(new Uint8Array([1]))).toBe(false);
    expect(isJsonShapedBody(new ArrayBuffer(1))).toBe(false);
    expect(isJsonShapedBody(null)).toBe(false);
  });
});

describe('defaultContentTypeFor', () => {
  it('sends an object as JSON', () => {
    expect(defaultContentTypeFor({ a: 1 })).toBe('application/json');
    expect(defaultContentTypeFor([1, 2])).toBe('application/json');
  });

  it('sends a string as a form, which the SAML callback relies on', () => {
    // `apiClient.post('api/security/saml/callback', { body: 'SAMLResponse=...' })` passes no
    // content type, and Kibana does not parse the body without this one.
    expect(defaultContentTypeFor('SAMLResponse=abc')).toBe('application/x-www-form-urlencoded');
  });

  it('leaves binary bodies untyped', () => {
    expect(defaultContentTypeFor(Buffer.from('raw'))).toBeUndefined();
    expect(defaultContentTypeFor(new Uint8Array([1]))).toBeUndefined();
  });

  it('types nothing when there is no body', () => {
    expect(defaultContentTypeFor(undefined)).toBeUndefined();
  });
});

describe('parseJsonBody', () => {
  it('parses a body the server declared as JSON', () => {
    expect(parseJsonBody('{"ok":true}', 'application/json; charset=utf-8', 'GET api/x')).toEqual({
      ok: true,
    });
  });

  it('returns an empty object for an empty body, such as a 204', () => {
    expect(parseJsonBody('', 'application/json', 'GET api/x')).toEqual({});
  });

  it('leaves a body the server did not declare as JSON alone', () => {
    expect(parseJsonBody('{"sneaky":true}', 'text/plain', 'GET api/x')).toEqual({});
    expect(parseJsonBody('plain', undefined, 'GET api/x')).toEqual({});
  });

  it('names the request when JSON was declared but does not parse', () => {
    expect(() => parseJsonBody('{oops', 'application/json', 'GET api/x')).toThrow(
      /\[GET api\/x\] response was declared as JSON/
    );
  });
});

describe('normalizeHeaders', () => {
  it('drops the headers undici reports as undefined', () => {
    expect(
      normalizeHeaders({
        'content-type': 'application/json',
        'x-missing': undefined,
      })
    ).toEqual({ 'content-type': 'application/json' });
  });

  it('wraps a lone set-cookie in an array, as Node reports it', () => {
    // undici hands back a string for a single cookie, so `headers['set-cookie'][0]`, which
    // callers write, would read 's' instead of the cookie.
    expect(normalizeHeaders({ 'set-cookie': 'sid=abc; Path=/; HttpOnly' })).toEqual({
      'set-cookie': ['sid=abc; Path=/; HttpOnly'],
    });
  });

  it('leaves several cookies as they are', () => {
    expect(normalizeHeaders({ 'set-cookie': ['sid=abc', 'other=1'] })).toEqual({
      'set-cookie': ['sid=abc', 'other=1'],
    });
  });

  it('leaves other single-valued headers as strings', () => {
    expect(normalizeHeaders({ 'content-type': 'application/json' })).toEqual({
      'content-type': 'application/json',
    });
  });
});
