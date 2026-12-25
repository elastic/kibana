/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { STREAMS_V2_API_PRIVILEGES } from '../../../../../common/constants';
import {
  MAX_RESOLVE_INDEX_PATTERN_LENGTH,
  MAX_RESOLVE_INDEX_PATTERNS,
} from '../../../../../common';
import { createServerRoute } from '../../../create_server_route';
import {
  getDestinationApiKeyPrivilegeErrorMessage,
  getDestinationApiKeyPrivileges,
} from './destination_api_key';
import { getS3RoleTrustRoute } from './s3_role_trust_route';

const patternsSchema = z
  .array(z.string().min(1).max(MAX_RESOLVE_INDEX_PATTERN_LENGTH))
  .min(1)
  .max(MAX_RESOLVE_INDEX_PATTERNS);

/**
 * Reports whether the current user can mint a destination API key for the
 * given write patterns. The key is clipped to the creator's privileges.
 */
const getDestinationApiKeyPrivilegesRoute = createServerRoute({
  endpoint: 'POST /internal/streams/destinations/api_key/privileges',
  options: {
    access: 'internal',
  },
  security: {
    authz: {
      requiredPrivileges: [STREAMS_V2_API_PRIVILEGES.manage],
    },
  },
  params: z.object({
    body: z.object({
      patterns: patternsSchema,
    }),
  }),
  handler: async ({ getScopedClients, request, params }) => {
    const { scopedClusterClient, isSecurityEnabled } = await getScopedClients({ request });
    const privileges = await getDestinationApiKeyPrivileges({
      scopedClusterClient,
      isSecurityEnabled,
      patterns: params.body.patterns,
    });
    return {
      ...privileges,
      ...(!privileges.canCreate && {
        errorMessage: getDestinationApiKeyPrivilegeErrorMessage(privileges),
      }),
    };
  },
});

export const internalDestinationRoutes = {
  ...getDestinationApiKeyPrivilegesRoute,
  ...getS3RoleTrustRoute,
};
