/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import {
  AWS_CREDENTIALS_AUTH_TYPE,
  AWS_SSM_ACCESS_KEY_ID_MAX_LENGTH,
  AWS_SSM_AUTH_TYPES,
  AWS_SSM_REGION_MAX_LENGTH,
  AWS_SSM_SECRET_ACCESS_KEY_MAX_LENGTH,
  isAwsSsmAuthType,
  isSupportedAwsRegion,
  SecretValidationError,
} from '@kbn/secrets';
import type { AwsSsmAuthType, AwsSsmProviderAuth, AwsSsmProviderConfig } from '@kbn/secrets';
import { parseWithSchema } from '../parse_with_schema';

const UNSUPPORTED_REGION_MESSAGE =
  'must be an AWS Region such as "eu-west-1"; the Regions of China and of the isolated partitions are not supported';

const configSchema = schema.object({
  region: schema.string({
    maxLength: AWS_SSM_REGION_MAX_LENGTH,
    validate: (region) => (isSupportedAwsRegion(region) ? undefined : UNSUPPORTED_REGION_MESSAGE),
  }),
});

// No rule here may put a value in its error message: these are the credentials.
const accessKeySchema = schema.object({
  accessKeyId: schema.string({ minLength: 1, maxLength: AWS_SSM_ACCESS_KEY_ID_MAX_LENGTH }),
  secretAccessKey: schema.string({
    minLength: 1,
    maxLength: AWS_SSM_SECRET_ACCESS_KEY_MAX_LENGTH,
  }),
});

const CREDENTIALS_NAME = 'AWS SSM provider credentials';

// How the credentials of each auth type are checked.
const parseCredentialsByAuthType: Record<
  AwsSsmAuthType,
  (credentials: unknown) => AwsSsmProviderAuth
> = {
  [AWS_CREDENTIALS_AUTH_TYPE]: (credentials) => ({
    authType: AWS_CREDENTIALS_AUTH_TYPE,
    credentials: parseWithSchema({
      schema: accessKeySchema,
      value: credentials,
      what: CREDENTIALS_NAME,
    }),
  }),
};

export const parseAwsSsmAuthType = (authType: string): AwsSsmAuthType => {
  if (!isAwsSsmAuthType(authType)) {
    throw new SecretValidationError(
      `Invalid AWS SSM provider auth type: must be one of: ${AWS_SSM_AUTH_TYPES.join(', ')}`
    );
  }
  return authType;
};

export const parseAwsSsmConfig = (config: unknown): AwsSsmProviderConfig =>
  parseWithSchema({ schema: configSchema, value: config, what: 'AWS SSM provider config' });

/** Checks the credentials with the rules of the auth type, and returns them with it. */
export const parseAwsSsmCredentials = ({
  authType,
  credentials,
}: {
  authType: AwsSsmAuthType;
  credentials: unknown;
}): AwsSsmProviderAuth => parseCredentialsByAuthType[authType](credentials);
