/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import {
  AWS_SSM_ACCESS_KEY_ID_MAX_LENGTH,
  AWS_SSM_REGION_MAX_LENGTH,
  AWS_SSM_SECRET_ACCESS_KEY_MAX_LENGTH,
  isSupportedAwsRegion,
} from '@kbn/secrets';
import type { AwsSsmProviderConfig, AwsSsmProviderCredentials } from '@kbn/secrets';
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
const credentialsSchema = schema.object({
  accessKeyId: schema.string({ minLength: 1, maxLength: AWS_SSM_ACCESS_KEY_ID_MAX_LENGTH }),
  secretAccessKey: schema.string({
    minLength: 1,
    maxLength: AWS_SSM_SECRET_ACCESS_KEY_MAX_LENGTH,
  }),
});

export const parseAwsSsmConfig = (config: unknown): AwsSsmProviderConfig =>
  parseWithSchema({ schema: configSchema, value: config, what: 'AWS SSM provider config' });

export const parseAwsSsmCredentials = (credentials: unknown): AwsSsmProviderCredentials =>
  parseWithSchema({
    schema: credentialsSchema,
    value: credentials,
    what: 'AWS SSM provider credentials',
  });
