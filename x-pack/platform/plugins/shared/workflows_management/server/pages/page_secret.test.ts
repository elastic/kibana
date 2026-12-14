/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  computePageSecretHash,
  decodePageLinkId,
  encodePageLinkId,
  generatePageSecret,
  isPageSecretValid,
  PAGE_SECRET_MAX_LENGTH,
} from './page_secret';

const ref = { workflowId: 'workflow-1', spaceId: 'default', pageId: 'default' };

describe('page secret', () => {
  it('makes a 43-character base64url secret', () => {
    const secret = generatePageSecret();
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generatePageSecret()).not.toBe(secret);
  });

  it('accepts the secret that made the hash', () => {
    const secret = generatePageSecret();
    expect(isPageSecretValid(ref, secret, computePageSecretHash(ref, secret))).toBe(true);
  });

  it('rejects another secret', () => {
    const hash = computePageSecretHash(ref, generatePageSecret());
    expect(isPageSecretValid(ref, generatePageSecret(), hash)).toBe(false);
  });

  it.each([
    ['workflow', { ...ref, workflowId: 'workflow-2' }],
    ['space', { ...ref, spaceId: 'other' }],
    ['page', { ...ref, pageId: 'other' }],
  ])('rejects the hash of another %s', (_, otherRef) => {
    const secret = generatePageSecret();
    expect(isPageSecretValid(otherRef, secret, computePageSecretHash(ref, secret))).toBe(false);
  });

  it('rejects a secret longer than a URL may carry, before the HMAC', () => {
    const secret = 'a'.repeat(PAGE_SECRET_MAX_LENGTH + 1);
    expect(isPageSecretValid(ref, secret, computePageSecretHash(ref, secret))).toBe(false);
  });

  it('rejects a malformed stored hash', () => {
    expect(isPageSecretValid(ref, generatePageSecret(), 'not-hex')).toBe(false);
  });
});

describe('page link id', () => {
  const pageObjectId = '0d8a6f0e-5c2b-4c3e-9a51-7f3c2d1b8e64';

  it('reads back the page object id and the secret', () => {
    const secret = generatePageSecret();
    const pageLinkId = encodePageLinkId({ pageObjectId, secret });
    expect(pageLinkId).toMatch(/^[A-Za-z0-9_-]{64}$/);
    expect(decodePageLinkId(pageLinkId)).toEqual({ pageObjectId, secret });
  });

  it.each([
    ['a short value', 'abc'],
    ['a long value', 'a'.repeat(80)],
    ['a character outside base64url', `${'a'.repeat(63)}=`],
    ['bytes that are not a UUID', 'B'.repeat(64)],
  ])('returns undefined for %s', (_, pageLinkId) => {
    expect(decodePageLinkId(pageLinkId)).toBeUndefined();
  });
});
