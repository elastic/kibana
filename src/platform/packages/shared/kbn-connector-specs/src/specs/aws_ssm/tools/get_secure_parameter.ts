/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import type { ActionDefinition } from '../../../connector_spec';
import { callSsmApi } from '../aws_ssm_api';
import { PARAMETER_NAME_MAX_LENGTH, toIsoDate } from './shared';

const GetSecureParameterInputSchema = lazySchema(() =>
  z.object({
    name: z
      .string()
      .min(1)
      .max(PARAMETER_NAME_MAX_LENGTH)
      .describe(
        'The parameter name or path, e.g. "/myapp/prod/db-password". Append ":<version>" or ":<label>" to read a specific version, e.g. "/myapp/prod/db-password:3".'
      ),
  })
);
type GetSecureParameterInput = z.infer<typeof GetSecureParameterInputSchema>;

const GetSecureParameterResponseSchema = lazySchema(() =>
  z.object({
    Parameter: z
      .object({
        Name: z.string().optional(),
        Type: z.string().optional(),
        Value: z.string().optional(),
        Version: z.number().optional(),
        LastModifiedDate: z.number().optional(),
        DataType: z.string().optional(),
      })
      .optional(),
  })
);

export const getSecureParameter: ActionDefinition<GetSecureParameterInput> = {
  // The decrypted value must never reach an agent's context or conversation history, so only
  // workflows can call this.
  isTool: false,
  scope: 'read',
  description:
    'Read a Parameter Store parameter by name, decrypting a SecureString value with its KMS key: its type, value in plain text, version, data type and when it was last changed. String and StringList parameters are returned as they are. The decrypted value is stored in plain text with the workflow execution, like any other step output.',
  input: GetSecureParameterInputSchema,
  handler: async (ctx, { name }: GetSecureParameterInput) => {
    const data = await callSsmApi({
      ctx,
      operation: 'GetParameter',
      body: { Name: name, WithDecryption: true },
    });
    const { Parameter = {} } = GetSecureParameterResponseSchema.parse(data);
    const { Name, Type, Value, Version, LastModifiedDate, DataType } = Parameter;
    return {
      name: Name,
      type: Type,
      value: Value,
      version: Version,
      dataType: DataType,
      lastModifiedDate: toIsoDate(LastModifiedDate),
    };
  },
};
