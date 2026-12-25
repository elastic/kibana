/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { notFound } from '@hapi/boom';
import { STREAMS_V2_API_PRIVILEGES } from '../../../../../common/constants';
import { S3_ROLE_ARN_AUTH_FEATURE_FLAG, type S3RoleTrustResponse } from '../../../../../common';
import { createServerRoute } from '../../../create_server_route';

const STS_AUDIENCE = 'sts.amazonaws.com';

/** The trust values an AWS admin needs for a role that S3 destinations with a role ARN assume. */
export const getS3RoleTrustRoute = createServerRoute({
  endpoint: 'GET /internal/streams/destinations/_s3_role_trust',
  options: {
    access: 'internal',
    summary: 'Get the trust values of an S3 destination role',
    description:
      'Returns the audience, subject and Workload Identity Issuer URL that an AWS role trusts so unit collectors can assume it.',
  },
  security: {
    authz: {
      requiredPrivileges: [STREAMS_V2_API_PRIVILEGES.read],
    },
  },
  handler: async ({ context, server, resolveTargetId }): Promise<S3RoleTrustResponse> => {
    const { featureFlags } = await context.core;
    if (!(await featureFlags.getBooleanValue(S3_ROLE_ARN_AUTH_FEATURE_FLAG, false))) {
      throw notFound('S3 role ARN authentication is not enabled.');
    }
    const { issuerBaseUrl } = server.config.wii;
    const organizationId = server.cloud?.organizationId;
    return {
      audience: STS_AUDIENCE,
      subject: `project:${resolveTargetId()}`,
      ...(issuerBaseUrl && organizationId
        ? { issuer: `${issuerBaseUrl.replace(/\/+$/, '')}/orgs/${organizationId}` }
        : {}),
    };
  },
});
