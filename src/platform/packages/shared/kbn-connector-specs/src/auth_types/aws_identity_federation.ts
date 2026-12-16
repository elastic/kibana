/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import type { AxiosInstance } from 'axios';
import type { AuthContext, AuthTypeSpec } from '../connector_spec';
import * as i18n from './translations';
import { createAwsSigV4Interceptor, type AwsSigningCredentials } from './aws_sigv4_interceptor';

export const AWS_IDENTITY_FEDERATION_AUTH_ID = 'aws_identity_federation';

/** Audience the Workload Identity Issuer token is minted for when exchanged at AWS STS. */
export const AWS_STS_AUDIENCE = 'sts.amazonaws.com';

const ROLE_ARN_PATTERN = /^arn:aws[a-zA-Z-]*:iam::\d{12}:role\/[\w+=,.@/-]+$/;

const authSchema = lazySchema(() =>
  z
    .object({
      roleArn: z
        .string()
        .min(1, { message: i18n.AWS_IDENTITY_FEDERATION_ROLE_ARN_REQUIRED_MESSAGE })
        .regex(ROLE_ARN_PATTERN, { message: i18n.AWS_IDENTITY_FEDERATION_ROLE_ARN_INVALID_MESSAGE })
        .meta({
          label: i18n.AWS_IDENTITY_FEDERATION_ROLE_ARN_LABEL,
          helpText: i18n.AWS_IDENTITY_FEDERATION_ROLE_ARN_HELP_TEXT,
          // The server adds `launchUrl` when the deployment can build a CloudFormation
          // quick-create link; without it the widget is a plain text field.
          widget: 'launchLinkText',
          launchLabel: i18n.AWS_IDENTITY_FEDERATION_LAUNCH_CLOUDFORMATION_LABEL,
        }),
      externalId: z.string().min(1).optional().meta({
        sensitive: true,
        label: i18n.AWS_IDENTITY_FEDERATION_EXTERNAL_ID_LABEL,
        helpText: i18n.AWS_IDENTITY_FEDERATION_EXTERNAL_ID_HELP_TEXT,
      }),
    })
    .meta({ label: i18n.AWS_IDENTITY_FEDERATION_LABEL })
);

export type AwsIdentityFederationAuthSchema = z.infer<typeof authSchema>;

/**
 * Temporary AWS credentials as the framework hands them to this auth type: the server-side
 * strategy exchanges the Elastic workload identity token for them at AWS STS and returns
 * them serialized through `ctx.getToken`.
 */
export interface AwsTemporaryCredentials extends AwsSigningCredentials {
  sessionToken: string;
  /** ISO 8601 expiry of the credentials. */
  expiration: string;
}

export function parseAwsTemporaryCredentials(serialized: string): AwsTemporaryCredentials {
  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized);
  } catch {
    throw new Error('AWS identity federation returned credentials that are not valid JSON.');
  }
  const candidate = parsed as Partial<AwsTemporaryCredentials> | null;
  if (
    !candidate ||
    typeof candidate.accessKeyId !== 'string' ||
    typeof candidate.secretAccessKey !== 'string' ||
    typeof candidate.sessionToken !== 'string' ||
    typeof candidate.expiration !== 'string'
  ) {
    throw new Error('AWS identity federation returned an incomplete credential set.');
  }
  return {
    accessKeyId: candidate.accessKeyId,
    secretAccessKey: candidate.secretAccessKey,
    sessionToken: candidate.sessionToken,
    expiration: candidate.expiration,
  };
}

/**
 * AWS Identity Federation (SigV4 with temporary credentials)
 *
 * No AWS secret is stored on the connector. On each execution the framework obtains a
 * token for this Elastic project or deployment from the Workload Identity Issuer,
 * exchanges it at AWS STS (`AssumeRoleWithWebIdentity`) for temporary credentials of
 * the configured role, and signs every request to *.amazonaws.com with them.
 *
 * Available only where Kibana is given an issuer client (Elastic Cloud). Any connector
 * spec that lists `aws_credentials` can list this auth type as well: both install the
 * same SigV4 interceptor.
 */
export const AwsIdentityFederationAuth: AuthTypeSpec<AwsIdentityFederationAuthSchema> = {
  id: AWS_IDENTITY_FEDERATION_AUTH_ID,
  schema: authSchema,
  configure: async (
    ctx: AuthContext,
    axiosInstance: AxiosInstance,
    secret: AwsIdentityFederationAuthSchema
  ): Promise<AxiosInstance> => {
    const { roleArn, externalId } = secret;

    // Resolved on every signed request: the framework caches the credentials and
    // refreshes them before expiry, so a long execution never signs with stale ones.
    axiosInstance.interceptors.request.use(
      createAwsSigV4Interceptor(async () => {
        const serialized = await ctx.getToken({
          authType: AWS_IDENTITY_FEDERATION_AUTH_ID,
          roleArn,
          externalId,
        });
        if (!serialized) {
          throw new Error(
            'Unable to obtain AWS credentials through identity federation: no credentials were returned.'
          );
        }
        return parseAwsTemporaryCredentials(serialized);
      })
    );

    return axiosInstance;
  },
};
