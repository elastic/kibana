/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SecretValidationError } from '@kbn/secrets';
import {
  parseSecretProviderConfig,
  parseSecretProviderConfigAndCredentials,
} from './provider_operations';
import { AWS_SSM_CONFIG, AWS_SSM_CREDENTIALS } from './test_fixtures';

// What the rules of a type accept and refuse is tested with the type, in its folder.
describe.each([
  [
    'parseSecretProviderConfig',
    (type: string) =>
      parseSecretProviderConfig({ type, authType: 'aws_credentials', config: AWS_SSM_CONFIG }),
  ],
  [
    'parseSecretProviderConfigAndCredentials',
    (type: string) =>
      parseSecretProviderConfigAndCredentials({
        type,
        authType: 'aws_credentials',
        config: AWS_SSM_CONFIG,
        credentials: AWS_SSM_CREDENTIALS,
      }),
  ],
])('%s', (_, parse) => {
  it.each(['gcp_secret_manager', '', 'constructor', '__proto__', 'toString'])(
    'refuses the type "%s"',
    (type) => {
      expect(() => parse(type)).toThrow(SecretValidationError);
      expect(() => parse(type)).toThrow(`Unknown secret provider type "${type}"`);
    }
  );
});
