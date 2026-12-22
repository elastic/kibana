/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SECRET_DESCRIPTION_MAX_LENGTH,
  SECRET_NAME_MAX_LENGTH,
  SECRET_VALUE_MAX_LENGTH,
  SECRET_VALUE_MIN_LENGTH,
} from '@kbn/secrets';
import type { SecretMetadata } from '@kbn/secrets';
import {
  buildCreateSecretParams,
  buildUpdateSecretParams,
  getInitialSecretFormValues,
  getSecretDescriptionError,
  getSecretNameError,
  getSecretValueError,
} from './secret_form';

const VALUE = 'a'.repeat(SECRET_VALUE_MIN_LENGTH);

const secret: SecretMetadata = {
  name: 'existing_secret',
  description: 'The description',
  createdBy: null,
  createdAt: '2026-11-30T10:00:00.000Z',
  updatedBy: null,
  updatedAt: '2026-11-30T10:00:00.000Z',
};

describe('getInitialSecretFormValues', () => {
  it('fills the name and the description of an existing secret, but never the value', () => {
    expect(getInitialSecretFormValues(secret)).toStrictEqual({
      name: 'existing_secret',
      description: 'The description',
      value: '',
    });
  });
});

describe('getSecretNameError', () => {
  const getError = (name: string, existingNames: readonly string[] = []) =>
    getSecretNameError({ name, isEditing: false, existingNames });

  it('describes the format of a name that breaks it', () => {
    expect(getError('API_KEY')).toMatch(/lowercase letters/);
  });

  it('refuses a name that is too long, and says so instead of describing the format', () => {
    expect(getError('a'.repeat(SECRET_NAME_MAX_LENGTH))).toBeUndefined();
    expect(getError('a'.repeat(SECRET_NAME_MAX_LENGTH + 1))).toBe(
      `Use at most ${SECRET_NAME_MAX_LENGTH} characters.`
    );
  });

  it('refuses a name that is taken', () => {
    expect(getError('api_key', ['api_key', 'other'])).toBe(
      'A secret named "api_key" already exists.'
    );
    expect(getError('another_key', ['api_key', 'other'])).toBeUndefined();
  });

  it('does not check the name of an existing secret, because it cannot change', () => {
    expect(
      getSecretNameError({ name: 'Not A Valid Name', isEditing: true, existingNames: [] })
    ).toBeUndefined();
    expect(
      getSecretNameError({ name: 'api_key', isEditing: true, existingNames: ['api_key'] })
    ).toBeUndefined();
  });
});

describe('getSecretValueError', () => {
  it('requires a value for a new secret', () => {
    expect(getSecretValueError({ value: '', isEditing: false })).toBe(
      `The value must have at least ${SECRET_VALUE_MIN_LENGTH} characters.`
    );
  });

  it('refuses a value that is too long, and accepts the longest one allowed', () => {
    expect(
      getSecretValueError({ value: 'a'.repeat(SECRET_VALUE_MAX_LENGTH), isEditing: false })
    ).toBeUndefined();
    expect(
      getSecretValueError({ value: 'a'.repeat(SECRET_VALUE_MAX_LENGTH + 1), isEditing: false })
    ).toBe(`Use at most ${SECRET_VALUE_MAX_LENGTH} characters.`);
  });

  it('lets an existing secret keep its value, but checks a new one', () => {
    expect(getSecretValueError({ value: '', isEditing: true })).toBeUndefined();
    expect(getSecretValueError({ value: 'short', isEditing: true })).toBeDefined();
    expect(getSecretValueError({ value: VALUE, isEditing: true })).toBeUndefined();
  });
});

describe('getSecretDescriptionError', () => {
  it('refuses a description that is too long', () => {
    expect(getSecretDescriptionError('a'.repeat(SECRET_DESCRIPTION_MAX_LENGTH + 1))).toBe(
      `Use at most ${SECRET_DESCRIPTION_MAX_LENGTH} characters.`
    );
  });
});

describe('buildCreateSecretParams', () => {
  it('sends the name, the value and the description', () => {
    expect(
      buildCreateSecretParams({ name: 'api_key', description: 'Used by X', value: VALUE })
    ).toStrictEqual({
      name: 'api_key',
      description: 'Used by X',
      value: VALUE,
    });
  });
});

describe('buildUpdateSecretParams', () => {
  const build = (values: { description?: string; value?: string }) =>
    buildUpdateSecretParams({
      values: { name: secret.name, description: 'The description', value: '', ...values },
      secret,
    });

  it('sends only the new value when only the value changed', () => {
    expect(build({ value: VALUE })).toStrictEqual({
      name: 'existing_secret',
      value: VALUE,
      description: undefined,
    });
  });

  it('sends only the description when only the description changed', () => {
    expect(build({ description: 'Changed' })).toStrictEqual({
      name: 'existing_secret',
      value: undefined,
      description: 'Changed',
    });
  });

  it('sends both when both changed', () => {
    expect(build({ description: 'Changed', value: VALUE })).toStrictEqual({
      name: 'existing_secret',
      value: VALUE,
      description: 'Changed',
    });
  });

  it('sends an empty description, which clears the current one', () => {
    expect(build({ description: '' }).description).toBe('');
  });

  it('does not report the missing description of a secret as a change', () => {
    const { description, ...withoutDescription } = secret;

    expect(
      buildUpdateSecretParams({
        values: { name: secret.name, description: '', value: VALUE },
        secret: withoutDescription,
      }).description
    ).toBeUndefined();
  });
});
