/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import { isString } from 'lodash';
import type { AuthMode, AuthTypeDef, ConnectorSpec } from '../connector_spec';
import * as authTypeSpecs from '../all_auth_types';
import { getSchemaForAuthType } from '.';
import { isEarsExperimentalAuthType } from './ears_experimental_utils';

/** Whether the `aws_identity_federation` auth type is offered, and the setup link it shows. */
export interface AwsIdentityFederationOptions {
  /** False when Kibana has no Workload Identity Issuer to mint tokens from. */
  enabled: boolean;
  /** CloudFormation quick-create link that provisions the role; undefined when it cannot be built. */
  launchUrl?: string;
}

interface GenerateOptions {
  isPfxEnabled?: boolean;
  isEarsEnabled?: boolean;
  isEarsExperimentalEnabled?: boolean;
  authMode?: AuthMode | '';
  awsIdentityFederation?: AwsIdentityFederationOptions;
}

const AWS_IDENTITY_FEDERATION_ID = 'aws_identity_federation';

/** Adds the launch link to the role ARN field without touching the shared auth type schema. */
const withAwsIdentityFederationLaunchUrl = (
  authType: string | AuthTypeDef,
  launchUrl: string
): AuthTypeDef => {
  const def: AuthTypeDef = isString(authType) ? { type: authType, defaults: {} } : authType;
  return {
    ...def,
    overrides: {
      ...def.overrides,
      meta: {
        ...def.overrides?.meta,
        roleArn: { ...def.overrides?.meta?.roleArn, launchUrl },
      },
    },
  };
};

export const generateSecretsSchemaFromSpec = (
  authSpec: ConnectorSpec['auth'],
  {
    isPfxEnabled,
    isEarsEnabled,
    isEarsExperimentalEnabled,
    authMode,
    awsIdentityFederation,
  }: GenerateOptions = {
    isPfxEnabled: true,
    isEarsEnabled: false,
    isEarsExperimentalEnabled: false,
  }
) => {
  const secretSchemas: z.core.$ZodTypeDiscriminable[] = [];
  for (const authType of authSpec?.types || []) {
    const authTypeId = isString(authType) ? authType : authType.type;
    if (authTypeId === AWS_IDENTITY_FEDERATION_ID && awsIdentityFederation?.enabled === false) {
      continue;
    }
    const schema = getSchemaForAuthType(
      authTypeId === AWS_IDENTITY_FEDERATION_ID && awsIdentityFederation?.launchUrl
        ? withAwsIdentityFederationLaunchUrl(authType, awsIdentityFederation.launchUrl)
        : authType
    );
    if (schema.id === 'pfx_certificate' && !isPfxEnabled) {
      continue;
    }
    if (schema.id === 'ears') {
      if (!isEarsEnabled) {
        continue;
      }
      if (isEarsExperimentalAuthType(authType) && !isEarsExperimentalEnabled) {
        continue;
      }
    }

    const authTypeSpec = Object.values(authTypeSpecs).find((spec) => spec.id === schema.id);
    const authTypeMode = authTypeSpec?.authMode ?? 'shared';

    const hasAuthModeFilter = Boolean(authMode);
    if (hasAuthModeFilter && authTypeMode !== authMode) {
      continue;
    }

    secretSchemas.push(schema.schema);
  }
  return secretSchemas.length > 0
    ? // to make zod types happy
      z
        .discriminatedUnion('authType', [secretSchemas[0], ...secretSchemas.slice(1)])
        .meta({ label: 'Authentication' })
    : z.object({});
};
