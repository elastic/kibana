/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SECRET_DESCRIPTION_MAX_LENGTH,
  SECRET_PROVIDER_NAME_MAX_LENGTH,
  SecretValidationError,
} from '@kbn/secrets';
import { validateSecretProviderId, validateSecretProviderLabels } from './validate_provider';

describe('validateSecretProviderId', () => {
  it('accepts a valid id', () => {
    expect(() => validateSecretProviderId('aws-production')).not.toThrow();
  });

  it('refuses an invalid id', () => {
    expect(() => validateSecretProviderId('AWS Production')).toThrow(SecretValidationError);
    expect(() => validateSecretProviderId('AWS Production')).toThrow(/secret provider id/);
  });
});

describe('validateSecretProviderLabels', () => {
  it.each([
    ['a name with spaces and capitals', { name: 'AWS Production' }],
    ['a name of the maximum length', { name: 'n'.repeat(SECRET_PROVIDER_NAME_MAX_LENGTH) }],
    [
      'a description of the maximum length',
      { description: 'd'.repeat(SECRET_DESCRIPTION_MAX_LENGTH) },
    ],
    ['an empty description', { description: '' }],
    ['neither', {}],
  ])('accepts %s', (_, labels) => {
    expect(() => validateSecretProviderLabels(labels)).not.toThrow();
  });

  it.each([
    ['an empty name', { name: '' }, /secret provider name/],
    ['a blank name', { name: '   ' }, /secret provider name/],
    [
      'a name over the maximum length',
      { name: 'n'.repeat(SECRET_PROVIDER_NAME_MAX_LENGTH + 1) },
      /secret provider name/,
    ],
    [
      'a description over the maximum length',
      { description: 'd'.repeat(SECRET_DESCRIPTION_MAX_LENGTH + 1) },
      /secret provider description/,
    ],
  ])('refuses %s', (_, labels, message) => {
    expect(() => validateSecretProviderLabels(labels)).toThrow(SecretValidationError);
    expect(() => validateSecretProviderLabels(labels)).toThrow(message);
  });
});
