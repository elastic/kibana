/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** AWS Systems Manager Parameter Store. */
export const AWS_SSM_PROVIDER_TYPE = 'aws_ssm';

export const AWS_SSM_REGION_MAX_LENGTH = 30;
export const AWS_SSM_ACCESS_KEY_ID_MAX_LENGTH = 128;
export const AWS_SSM_SECRET_ACCESS_KEY_MAX_LENGTH = 256;

/**
 * An AWS Systems Manager provider that proves who it is with an access key. Named as the auth
 * type of connectors that signs the same way.
 */
export const AWS_CREDENTIALS_AUTH_TYPE = 'aws_credentials';

/** The ways an AWS Systems Manager provider can authenticate. A new one is added here. */
export const AWS_SSM_AUTH_TYPES = [AWS_CREDENTIALS_AUTH_TYPE] as const;

export type AwsSsmAuthType = (typeof AWS_SSM_AUTH_TYPES)[number];

export const isAwsSsmAuthType = (authType: string): authType is AwsSsmAuthType =>
  AWS_SSM_AUTH_TYPES.some((awsSsmAuthType) => awsSsmAuthType === authType);

/** The config of an AWS Systems Manager provider. */
export interface AwsSsmProviderConfig {
  /** The AWS Region the parameters are read from, such as `eu-west-1`. */
  readonly region: string;
}

/** The access key an AWS Systems Manager provider signs its requests with. */
export interface AwsSsmProviderCredentials {
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
}

/**
 * How an AWS Systems Manager provider authenticates: an auth type with the credentials it takes.
 * With a second auth type, this becomes a union of such pairs.
 */
export interface AwsSsmProviderAuth {
  readonly authType: typeof AWS_CREDENTIALS_AUTH_TYPE;
  readonly credentials: AwsSsmProviderCredentials;
}
