/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Readable } from 'stream';
import { brotliCompressSync, deflateSync, gzipSync } from 'zlib';
import {
  decompressBody,
  defaultContentTypeFor,
  foldHeaderNames,
  normalizeHeaders,
  normalizePathSlashes,
  parseJsonBody,
  prepareBody,
} from './api_client';

describe('normalizePathSlashes', () => {
  it('strips leading slashes so the path resolves against the base URL', () => {
    expect(normalizePathSlashes('/api/status')).toBe('api/status');
    expect(normalizePathSlashes('///api/status')).toBe('api/status');
    expect(normalizePathSlashes('api/status')).toBe('api/status');
  });
});

describe('defaultContentTypeFor', () => {
  it('sends an object as JSON', () => {
    expect(defaultContentTypeFor({ a: 1 })).toBe('application/json');
    expect(defaultContentTypeFor([1, 2])).toBe('application/json');
  });

  it('sends URLSearchParams as a form', () => {
    expect(defaultContentTypeFor(new URLSearchParams({ a: '1' }))).toBe(
      'application/x-www-form-urlencoded'
    );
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

describe('foldHeaderNames', () => {
  it('lets a later header replace an earlier one that differs only in case', () => {
    // The saved objects import tests spread `COMMON_HEADERS` and then `formData.getHeaders()`.
    // Sent as two content-type headers, the route answers 415.
    expect(
      foldHeaderNames({
        'Content-Type': 'application/json;charset=UTF-8',
        'content-type': 'multipart/form-data; boundary=abc',
      })
    ).toEqual({ 'content-type': 'multipart/form-data; boundary=abc' });
  });

  it('lower-cases every name and keeps the values', () => {
    expect(foldHeaderNames({ 'kbn-xsrf': 'x', 'X-Elastic-Internal-Origin': 'kibana' })).toEqual({
      'kbn-xsrf': 'x',
      'x-elastic-internal-origin': 'kibana',
    });
  });

  it('returns an empty object for no headers', () => {
    expect(foldHeaderNames({})).toEqual({});
  });
});

describe('decompressBody', () => {
  const payload = Buffer.from('{"hello":"world"}');

  it('gunzips a gzip body, which the maps vector tile routes always send', () => {
    expect(decompressBody(gzipSync(payload), 'gzip')).toEqual(payload);
  });

  it('inflates a deflate body', () => {
    expect(decompressBody(deflateSync(payload), 'deflate')).toEqual(payload);
  });

  it('decompresses a brotli body', () => {
    expect(decompressBody(brotliCompressSync(payload), 'br')).toEqual(payload);
  });

  it('tolerates a trailing space in the header, as superagent did', () => {
    expect(decompressBody(gzipSync(payload), ' gzip ')).toEqual(payload);
  });

  it('reads the first value when undici reports the header as an array', () => {
    expect(decompressBody(gzipSync(payload), ['gzip'])).toEqual(payload);
  });

  it('returns a truncated gzip stream as far as it decoded, like browsers and curl', () => {
    const truncated = gzipSync(payload).subarray(0, gzipSync(payload).length - 4);

    expect(decompressBody(truncated, 'gzip').toString()).toBe(payload.toString());
  });

  it('leaves an uncompressed body alone', () => {
    expect(decompressBody(payload, undefined)).toEqual(payload);
    expect(decompressBody(payload, 'identity')).toEqual(payload);
  });

  it('leaves an empty body alone, which is what a HEAD response carries', () => {
    expect(decompressBody(Buffer.alloc(0), 'gzip')).toEqual(Buffer.alloc(0));
  });
});

describe('prepareBody', () => {
  it('serializes an object and an array as JSON', () => {
    expect(prepareBody({ a: 1 })).toBe('{"a":1}');
    expect(prepareBody([])).toBe('[]');
  });

  it('passes a string, a Buffer and a Uint8Array straight through', () => {
    expect(prepareBody('SAMLResponse=abc')).toBe('SAMLResponse=abc');
    expect(prepareBody(Buffer.from('abc'))).toEqual(Buffer.from('abc'));
    expect(prepareBody(new Uint8Array([1, 2]))).toEqual(new Uint8Array([1, 2]));
  });

  it('turns an ArrayBuffer into a Buffer, which undici accepts', () => {
    expect(prepareBody(new Uint8Array([1, 2]).buffer)).toEqual(Buffer.from([1, 2]));
  });

  it('hands a stream and the other transport types to undici, not to JSON.stringify', () => {
    // These come from @kbn/kbn-client's `isJsonShapedBody`. The local copy this replaced
    // only knew about Buffer, ArrayBuffer and Uint8Array, so each of these went out as JSON.
    const stream = Readable.from(['a']);
    const view = new DataView(new ArrayBuffer(1));
    const blob = new Blob(['a']);

    expect(prepareBody(stream)).toBe(stream);
    expect(prepareBody(view)).toBe(view);
    expect(prepareBody(blob)).toBe(blob);
  });

  it('encodes URLSearchParams, which undici would walk as pairs and reject', () => {
    expect(prepareBody(new URLSearchParams({ a: '1', b: '2' }))).toBe('a=1&b=2');
  });

  it('explains itself when handed a FormData, which only fetch can encode', () => {
    expect(() => prepareBody(new FormData())).toThrow(/form-data.*getBuffer/s);
  });

  it('sends no body for a value undici rejects, as superagent did', () => {
    // The synthetics specs post each of these in turn to check how a route validates input.
    // undici throws InvalidArgumentError on them, so the request has to go out bodyless.
    expect(prepareBody(false)).toBeUndefined();
    expect(prepareBody(0)).toBeUndefined();
    expect(prepareBody(null)).toBeUndefined();
    expect(prepareBody(undefined)).toBeUndefined();
  });
});
