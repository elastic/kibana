/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  computeFormSecretHash,
  decodeFormLinkId,
  encodeFormLinkId,
  FORM_SECRET_MAX_LENGTH,
  generateFormSecret,
  isFormSecretValid,
} from './form_secret';

const ref = { workflowId: 'workflow-1', spaceId: 'default', formId: 'default' };

describe('form secret', () => {
  it('makes a 43-character base64url secret', () => {
    const secret = generateFormSecret();
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generateFormSecret()).not.toBe(secret);
  });

  it('accepts the secret that made the hash', () => {
    const secret = generateFormSecret();
    expect(isFormSecretValid(ref, secret, computeFormSecretHash(ref, secret))).toBe(true);
  });

  it('rejects another secret', () => {
    const hash = computeFormSecretHash(ref, generateFormSecret());
    expect(isFormSecretValid(ref, generateFormSecret(), hash)).toBe(false);
  });

  it.each([
    ['workflow', { ...ref, workflowId: 'workflow-2' }],
    ['space', { ...ref, spaceId: 'other' }],
    ['form', { ...ref, formId: 'other' }],
  ])('rejects the hash of another %s', (_, otherRef) => {
    const secret = generateFormSecret();
    expect(isFormSecretValid(otherRef, secret, computeFormSecretHash(ref, secret))).toBe(false);
  });

  it('rejects a secret longer than a URL may carry, before the HMAC', () => {
    const secret = 'a'.repeat(FORM_SECRET_MAX_LENGTH + 1);
    expect(isFormSecretValid(ref, secret, computeFormSecretHash(ref, secret))).toBe(false);
  });

  it('rejects a malformed stored hash', () => {
    expect(isFormSecretValid(ref, generateFormSecret(), 'not-hex')).toBe(false);
  });
});

describe('form link id', () => {
  const formObjectId = '0d8a6f0e-5c2b-4c3e-9a51-7f3c2d1b8e64';

  it('reads back the form object id and the secret', () => {
    const secret = generateFormSecret();
    const formLinkId = encodeFormLinkId({ formObjectId, secret });
    expect(formLinkId).toMatch(/^[A-Za-z0-9_-]{64}$/);
    expect(decodeFormLinkId(formLinkId)).toEqual({ formObjectId, secret });
  });

  it.each([
    ['a short value', 'abc'],
    ['a long value', 'a'.repeat(80)],
    ['a character outside base64url', `${'a'.repeat(63)}=`],
    ['bytes that are not a UUID', 'B'.repeat(64)],
  ])('returns undefined for %s', (_, formLinkId) => {
    expect(decodeFormLinkId(formLinkId)).toBeUndefined();
  });
});
