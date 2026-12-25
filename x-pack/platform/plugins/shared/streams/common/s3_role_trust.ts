/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Core feature flag for the Role ARN choice of the S3 destination form and its trust route. */
export const S3_ROLE_ARN_AUTH_FEATURE_FLAG = 'streams.s3RoleArnAuth.enabled';

/** What an AWS role trusts so unit collectors can assume it with Workload Identity Issuer tokens. */
export interface S3RoleTrustResponse {
  audience: string;
  subject: string;
  /** Left out when the issuer base URL or the organization ID is not configured. */
  issuer?: string;
}
