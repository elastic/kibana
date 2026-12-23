/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';

import type { RawAction } from '../../types';
import { resolveConnectorEventScheduleRequest } from './build_event_fake_request';

/**
 * Builds a request that runs as the connector's event identity: the API key of the last user who
 * saved the inbound connector. Returns `undefined` when the connector is not found in the space,
 * has inbound events off, or has no stored key. A connector that fails to decrypt is logged and
 * also returns `undefined`.
 */
export const getConnectorEventRequest = async ({
  connectorId,
  spaceId,
  getDecryptedConnectorAttributes,
  logger,
}: {
  connectorId: string;
  spaceId: string;
  getDecryptedConnectorAttributes: (connectorId: string, spaceId: string) => Promise<RawAction>;
  logger: Logger;
}): Promise<KibanaRequest | undefined> => {
  let attributes: RawAction;
  try {
    attributes = await getDecryptedConnectorAttributes(connectorId, spaceId);
  } catch (error) {
    if (!SavedObjectsErrorHelpers.isNotFoundError(error)) {
      logger.warn(
        `Failed to decrypt connector "${connectorId}" in space "${spaceId}" for its event identity: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
    return undefined;
  }

  if (attributes.hasInboundEventIdentity !== true) {
    return undefined;
  }

  return resolveConnectorEventScheduleRequest(attributes, spaceId);
};
