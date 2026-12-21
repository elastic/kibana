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
