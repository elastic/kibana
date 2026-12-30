/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { Logger } from '@kbn/core/server';
import type { IScopedClusterClient } from '@kbn/core-elasticsearch-server';
import { StatusError } from '../../../../lib/streams/errors/status_error';
import type { RouteHandlerScopedClients } from '../../../types';
import { createUnitApiKeyService, recordComponentApiKey } from '../create_unit_api_key_service';
import {
  createDestinationApiKeyPrivilegeCheck,
  createDestinationApiKeyRoleDescriptors,
  DESTINATION_API_KEY_CLUSTER_PRIVILEGE,
  interpretDestinationApiKeyPrivileges,
  STREAMS_DESTINATIONS_MANAGED_BY,
  type DestinationApiKeyPrivilegeResult,
} from './helpers';

export const getDestinationApiKeyPrivileges = async ({
  scopedClusterClient,
  isSecurityEnabled,
  patterns,
}: {
  scopedClusterClient: IScopedClusterClient;
  isSecurityEnabled: boolean;
  patterns: string[];
}): Promise<DestinationApiKeyPrivilegeResult> => {
  if (!isSecurityEnabled) {
    return { canCreate: false, failure: 'cluster', missingPatterns: [] };
  }
  if (patterns.length === 0) {
    return { canCreate: true, failure: 'none', missingPatterns: [] };
  }

  const response = await scopedClusterClient.asCurrentUser.security.hasPrivileges(
    createDestinationApiKeyPrivilegeCheck(patterns)
  );
  const missingPatterns = patterns.filter((pattern) => {
    const indexPrivileges = response.index[pattern];
    if (!indexPrivileges) {
      return true;
    }
    return !indexPrivileges.create_doc || !indexPrivileges.auto_configure;
  });

  return interpretDestinationApiKeyPrivileges({
    canManageApiKeys: response.cluster[DESTINATION_API_KEY_CLUSTER_PRIVILEGE] === true,
    missingPatterns,
  });
};

export const getDestinationApiKeyPrivilegeErrorMessage = (
  privileges: DestinationApiKeyPrivilegeResult
): string => {
  if (privileges.failure === 'cluster') {
    return i18n.translate('xpack.streams.destinations.missingApiKeyClusterPrivilegeErrorMessage', {
      defaultMessage: "Your account can't create API keys.",
    });
  }

  if (privileges.missingPatterns.length > 0) {
    return i18n.translate('xpack.streams.destinations.missingIndexPrivilegeErrorMessage', {
      defaultMessage: "Your account can't write to {patterns}.",
      values: { patterns: privileges.missingPatterns.join(', ') },
    });
  }

  return i18n.translate('xpack.streams.destinations.missingIndexPrivilegeFallbackErrorMessage', {
    defaultMessage: "Your account can't write to this destination's indices.",
  });
};

/** Throws 403 when the current user may not create a destination API key for these write patterns. */
export const assertCanCreateDestinationApiKey = async ({
  scopedClusterClient,
  isSecurityEnabled,
  patterns,
}: {
  scopedClusterClient: IScopedClusterClient;
  isSecurityEnabled: boolean;
  patterns: string[];
}): Promise<void> => {
  const privileges = await getDestinationApiKeyPrivileges({
    scopedClusterClient,
    isSecurityEnabled,
    patterns,
  });

  if (!privileges.canCreate) {
    throw new StatusError(getDestinationApiKeyPrivilegeErrorMessage(privileges), 403);
  }
};

/**
 * Creates an API key for a local Elasticsearch destination as the current user, scoped to the
 * destination's write patterns, and records it on the unit. Throws 403 without the privileges.
 */
export const createDestinationApiKey = async ({
  clients,
  logger,
  unitId,
  destinationId,
  patterns,
}: {
  clients: Pick<
    RouteHandlerScopedClients,
    | 'scopedClusterClient'
    | 'isSecurityEnabled'
    | 'unitSoClient'
    | 'canEncrypt'
    | 'invalidateApiKeysAsInternalUser'
  >;
  logger: Logger;
  unitId: string;
  destinationId: string;
  patterns: string[];
}): Promise<{ id: string; encoded: string }> => {
  const { scopedClusterClient, isSecurityEnabled } = clients;
  await assertCanCreateDestinationApiKey({ scopedClusterClient, isSecurityEnabled, patterns });

  const createdAt = new Date().toISOString();
  const { id, encoded } = await scopedClusterClient.asCurrentUser.security.createApiKey({
    name: `streams-destination-${destinationId}`,
    role_descriptors: createDestinationApiKeyRoleDescriptors(patterns),
    metadata: {
      managed_by: STREAMS_DESTINATIONS_MANAGED_BY,
      streams_destination_id: destinationId,
      streams_unit_id: unitId,
    },
  });

  await recordComponentApiKey({
    unitApiKeyService: createUnitApiKeyService({ clients, logger }),
    unitId,
    apiKey: {
      key_id: id,
      component_type: 'destination',
      component_id: destinationId,
      created_at: createdAt,
    },
    invalidate: clients.invalidateApiKeysAsInternalUser,
    logger,
  });

  return { id, encoded };
};
