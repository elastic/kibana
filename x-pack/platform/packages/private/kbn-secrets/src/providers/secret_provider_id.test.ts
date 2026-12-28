/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  generateSecretProviderId,
  isValidSecretProviderId,
  SECRET_PROVIDER_ID_MAX_LENGTH,
  SECRET_PROVIDER_ID_MIN_LENGTH,
} from './secret_provider_id';

describe('isValidSecretProviderId', () => {
  it.each([
    ['lowercase letters, digits and hyphens', 'aws-production-2'],
    ['the minimum length', 'a'.repeat(SECRET_PROVIDER_ID_MIN_LENGTH)],
    ['the maximum length', 'a'.repeat(SECRET_PROVIDER_ID_MAX_LENGTH)],
  ])('accepts %s', (_, id) => {
    expect(isValidSecretProviderId(id)).toBe(true);
  });

  it.each([
    ['an empty id', ''],
    ['an id under the minimum length', 'a'.repeat(SECRET_PROVIDER_ID_MIN_LENGTH - 1)],
    ['an id over the maximum length', 'a'.repeat(SECRET_PROVIDER_ID_MAX_LENGTH + 1)],
    ['uppercase letters', 'AWS-production'],
    ['an underscore', 'aws_production'],
    ['a space', 'aws production'],
    ['a leading hyphen', '-aws'],
    ['a trailing hyphen', 'aws-'],
    ['a path', '../aws'],
    ['a prototype key', '__proto__'],
  ])('refuses %s', (_, id) => {
    expect(isValidSecretProviderId(id)).toBe(false);
  });
});

describe('generateSecretProviderId', () => {
  it('derives the id from the name', () => {
    expect(generateSecretProviderId({ name: 'AWS Production', takenIds: new Set() })).toBe(
      'aws-production'
    );
  });

  it('skips the ids that are taken', () => {
    expect(
      generateSecretProviderId({
        name: 'AWS Production',
        takenIds: new Set(['aws-production', 'aws-production-1']),
      })
    ).toBe('aws-production-2');
  });

  it.each([
    ['only symbols', '!!!'],
    ['no Latin letters', '生产环境'],
    ['a single letter', 'a'],
  ])('returns a valid id for a name with %s', (_, name) => {
    const id = generateSecretProviderId({ name, takenIds: new Set() });

    expect(isValidSecretProviderId(id)).toBe(true);
  });

  it('returns a valid id for a name longer than an id can be', () => {
    const id = generateSecretProviderId({
      name: 'a'.repeat(SECRET_PROVIDER_ID_MAX_LENGTH + 50),
      takenIds: new Set(),
    });

    expect(isValidSecretProviderId(id)).toBe(true);
  });
});
