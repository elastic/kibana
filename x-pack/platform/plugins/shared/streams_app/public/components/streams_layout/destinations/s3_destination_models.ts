/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UnitDestination } from '@kbn/streams-schema';
import { DESTINATION_SIGNALS } from './destination_models';
import type { S3DestinationFormData } from './types';

/**
 * The streams-transpiler `roleARNPattern`, so the form rejects what the compiler rejects. The
 * IAM path is optional. With both slashes it is at most 512 characters of 0x21 to 0x7E, so 510
 * between them. The name takes 1 to 64 of `[\w+=,.@-]`.
 */
const S3_ROLE_ARN_PATTERN =
  /^arn:(aws[a-z-]*):iam::([0-9]{12}):role\/(?:[\x21-\x7E]{1,510}\/)?[\w+=,.@-]{1,64}$/;

export const validateS3RoleArn = (value: string): 'required' | 'invalid' | undefined => {
  const roleArn = value.trim();
  if (!roleArn) {
    return 'required';
  }
  return S3_ROLE_ARN_PATTERN.test(roleArn) ? undefined : 'invalid';
};

export const parseS3RoleArn = (
  value: string
): { partition: string; accountId: string } | undefined => {
  const match = S3_ROLE_ARN_PATTERN.exec(value.trim());
  if (!match) {
    return undefined;
  }
  const [, partition, accountId] = match;
  return { partition, accountId };
};

export const usesS3RoleArn = ({ authMethod }: S3DestinationFormData): boolean =>
  authMethod === 'role_arn';

export const s3CredentialNames = (
  id: string
): { accessKeyId: string; secretAccessKey: string } => ({
  accessKeyId: `${id}-access-key-id`,
  secretAccessKey: `${id}-secret-access-key`,
});

/**
 * Builds an S3 node. With a role ARN it has no key entries. Without one its keys are
 * `{ credential }` references, and the values travel as unit secrets.
 */
export const createS3UnitDestination = ({
  id,
  name,
  description,
  region,
  bucket,
  prefix,
  roleArn,
}: {
  id: string;
  name: string;
  description?: string;
  region: string;
  bucket: string;
  prefix: string;
  roleArn?: string;
}): UnitDestination => {
  const { accessKeyId, secretAccessKey } = s3CredentialNames(id);
  const trimmedDescription = description?.trim();
  return {
    id,
    name,
    ...(trimmedDescription ? { description: trimmedDescription } : {}),
    type: 's3',
    supported_telemetry: [...DESTINATION_SIGNALS],
    config: [
      { name: 'bucket', value: bucket },
      { name: 'region', value: region },
      ...(prefix ? [{ name: 'prefix', value: prefix }] : []),
      ...(roleArn
        ? [{ name: 'role_arn', value: roleArn }]
        : [
            { name: 'access_key_id', value: { credential: accessKeyId } },
            { name: 'secret_access_key', value: { credential: secretAccessKey } },
          ]),
    ],
  };
};
