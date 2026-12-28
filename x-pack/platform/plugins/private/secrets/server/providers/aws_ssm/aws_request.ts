/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isAxiosError } from 'axios';
import { schema } from '@kbn/config-schema';
import { authTypeSpecs } from '@kbn/connector-specs';
import type { AWS_SSM_PROVIDER_TYPE, AwsSsmProviderCredentials } from '@kbn/secrets';
import type { SecretProviderAccess } from '../provider_definition';
import { SecretProviderRequestError } from '../provider_definition';

const AWS_ERROR_MESSAGE_MAX_LENGTH = 300;

// How AWS describes a refused request when it is asked for JSON.
const awsErrorSchema = schema.object(
  {
    Error: schema.object(
      { Code: schema.string(), Message: schema.string() },
      { unknowns: 'ignore' }
    ),
  },
  { unknowns: 'ignore' }
);

/** Makes the client of a provider sign its requests to AWS with the access key of the provider. */
export const signAwsRequests = async ({
  http,
  credentials,
  logger,
}: Pick<SecretProviderAccess<typeof AWS_SSM_PROVIDER_TYPE>, 'http' | 'logger'> & {
  credentials: AwsSsmProviderCredentials;
}): Promise<void> => {
  // The auth type reads nothing from its context: it only adds the interceptor that signs, and
  // the client already follows the network settings of secret providers.
  await authTypeSpecs.AwsCredentialsAuth.configure(
    { getCustomHostSettings: () => undefined, getToken: async () => null, logger, sslSettings: {} },
    http,
    credentials
  );
};

const describeAwsRefusal = (data: unknown): string | undefined => {
  try {
    const {
      Error: { Code, Message },
    } = awsErrorSchema.validate(data);
    return `${Code}: ${Message}`.slice(0, AWS_ERROR_MESSAGE_MAX_LENGTH);
  } catch {
    return undefined;
  }
};

/**
 * Turns a failed request to AWS into `SecretProviderRequestError`, with the reason AWS gave. An
 * error that does not come from the request is returned as it is.
 */
export const toAwsRequestError = ({
  error,
  operation,
}: {
  error: unknown;
  /** What the request was for, such as `check the access key`. */
  operation: string;
}): unknown => {
  if (!isAxiosError<unknown>(error)) {
    return error;
  }

  const { response, code, message } = error;
  if (!response) {
    return new SecretProviderRequestError(
      `AWS could not be reached to ${operation}: ${code ?? message}`
    );
  }

  const { status, data } = response;
  const refusal = describeAwsRefusal(data);
  return new SecretProviderRequestError(
    `AWS refused to ${operation} with status ${status}${refusal ? ` (${refusal})` : ''}`
  );
};
