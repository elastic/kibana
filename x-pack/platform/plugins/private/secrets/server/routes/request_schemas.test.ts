/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AWS_SSM_PROVIDER_TYPE, SECRET_VALUE_MAX_LENGTH } from '@kbn/secrets';
import { createSecretProviderBodySchema, updateSecretProviderBodySchema } from './request_schemas';
import { AWS_SECRET_ACCESS_KEY, createAwsSsmProviderRequest } from '../providers/test_fixtures';

const body = (overrides: Record<string, unknown> = {}) => ({
  ...createAwsSsmProviderRequest(),
  ...overrides,
});
const fields = (count: number) =>
  Object.fromEntries(Array.from({ length: count }, (_, index) => [`field${index}`, 'value']));

describe('createSecretProviderBodySchema', () => {
  it('accepts a provider with and without an id and a description', () => {
    expect(createSecretProviderBodySchema.validate(body())).toEqual(body());
    expect(
      createSecretProviderBodySchema.validate(body({ id: 'aws-production', description: 'Prod' }))
    ).toEqual(body({ id: 'aws-production', description: 'Prod' }));
  });

  it.each([
    ['a type that is not one', body({ type: 'gcp_secret_manager' }), /\[type\]/],
    ['no auth type', body({ authType: undefined }), /\[authType\]/],
    ['no credentials', body({ credentials: undefined }), /\[credentials\]/],
    ['a nested config', body({ config: { region: { name: 'eu-west-1' } } }), /\[config.region\]/],
    ['a config with too many fields', body({ config: fields(17) }), /\[config\]/],
    ['credentials with too many fields', body({ credentials: fields(11) }), /\[credentials\]/],
    ['a credential that is not a string', body({ credentials: { key: 1 } }), /\[credentials.key\]/],
    ['a field that does not exist', body({ secrets: {} }), /\[secrets\]/],
  ])('refuses %s', (_, value, message) => {
    expect(() => createSecretProviderBodySchema.validate(value)).toThrow(message);
  });

  it('refuses a credential that is too long without repeating it', () => {
    const credential = AWS_SECRET_ACCESS_KEY.repeat(SECRET_VALUE_MAX_LENGTH / 10);
    const result = (() => {
      try {
        return createSecretProviderBodySchema.validate(
          body({ credentials: { secretAccessKey: credential } })
        );
      } catch (error) {
        return String(error);
      }
    })();

    expect(result).toEqual(expect.stringContaining('[credentials.secretAccessKey]'));
    expect(result).not.toEqual(expect.stringContaining(AWS_SECRET_ACCESS_KEY));
  });
});

describe('updateSecretProviderBodySchema', () => {
  it.each([
    ['nothing, which the client refuses', {}],
    ['a name', { name: 'AWS Prod' }],
    ['an empty description', { description: '' }],
    ['a config', { config: { region: 'us-east-1' } }],
    [
      'credentials',
      { credentials: { accessKeyId: 'AKIA', secretAccessKey: AWS_SECRET_ACCESS_KEY } },
    ],
  ])('accepts %s', (_, value) => {
    expect(updateSecretProviderBodySchema.validate(value)).toEqual(value);
  });

  it.each([
    ['a type', { type: AWS_SSM_PROVIDER_TYPE }, /\[type\]/],
    ['an auth type', { authType: 'aws_credentials' }, /\[authType\]/],
    ['an id', { id: 'aws-production' }, /\[id\]/],
  ])('refuses %s, which never changes', (_, value, message) => {
    expect(() => updateSecretProviderBodySchema.validate(value)).toThrow(message);
  });
});
