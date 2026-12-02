/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { getConnectorSo } from '../../../../data/connector';
import { connectorSchema } from '../../schemas';
import type { Connector } from '../../types';
import { ConnectorAuditAction, connectorAuditEvent } from '../../../../lib/audit_events';
import { isConnectorDeprecated } from '../../lib';
import type { GetParams } from './types';
import { connectorFromInMemoryConnector } from '../../lib/connector_from_in_memory_connector';
import { getAuthMode } from '../../lib/get_auth_mode';
import { hasInboundEventIdentityAttributes } from '../../../../inbound/event_identity';
import { readInboundEventsEnabled } from '../../../../inbound/inbound_events_enabled';
import { readOutboundActionsEnabled } from '../../../../lib/outbound_actions_enabled';

export async function get({
  context,
  id,
  throwIfSystemAction = true,
}: GetParams): Promise<Connector> {
  const { actionTypeRegistry } = context;
  try {
    await context.authorization.ensureAuthorized({ operation: 'get' });
  } catch (error) {
    context.auditLogger?.log(
      connectorAuditEvent({
        action: ConnectorAuditAction.GET,
        savedObject: { type: 'action', id },
        error,
      })
    );
    throw error;
  }

  const foundInMemoryConnector = context.inMemoryConnectors.find(
    (connector) => connector.id === id
  );

  /**
   * Getting system connector is not allowed
   * if throwIfSystemAction is set to true.
   * Default behavior is to throw
   */
  if (
    foundInMemoryConnector !== undefined &&
    foundInMemoryConnector.isSystemAction &&
    throwIfSystemAction
  ) {
    throw Boom.notFound(`Connector ${id} not found`);
  }

  let connector: Connector;
  let hasIdentity = false;
  const eventsEnabled = foundInMemoryConnector?.isInboundEventsEnabled === true;

  if (foundInMemoryConnector !== undefined) {
    context.auditLogger?.log(
      connectorAuditEvent({
        action: ConnectorAuditAction.GET,
        savedObject: { type: 'action', id },
      })
    );

    connector = connectorFromInMemoryConnector({
      id,
      inMemoryConnector: foundInMemoryConnector,
      actionTypeRegistry,
    });
  } else {
    const result = await getConnectorSo({
      unsecuredSavedObjectsClient: context.unsecuredSavedObjectsClient,
      id,
    });
    const authMode = getAuthMode(result.attributes.authMode as Connector['authMode'] | undefined);
    hasIdentity = hasInboundEventIdentityAttributes(result.attributes);

    context.auditLogger?.log(
      connectorAuditEvent({
        action: ConnectorAuditAction.GET,
        savedObject: { type: 'action', id },
      })
    );

    connector = {
      id,
      actionTypeId: result.attributes.actionTypeId,
      isMissingSecrets: result.attributes.isMissingSecrets,
      name: result.attributes.name,
      config: result.attributes.config,
      isPreconfigured: false,
      isSystemAction: false,
      isDeprecated: isConnectorDeprecated(result.attributes),
      isConnectorTypeDeprecated: actionTypeRegistry.isDeprecated(result.attributes.actionTypeId),
      authMode,
      ...(result.attributes.specVersion !== undefined
        ? { specVersion: result.attributes.specVersion }
        : {}),
    };
  }

  // Try to validate the connector, but don't throw.
  try {
    connectorSchema.validate(connector);
  } catch (e) {
    context.logger.warn(`Error validating connector: ${connector.id}, ${e}`);
  }

  const isInboundEventsEnabled = readInboundEventsEnabled({
    actionTypeId: connector.actionTypeId,
    hasIdentity,
    eventsEnabled,
  });
  if (isInboundEventsEnabled !== undefined) {
    connector.isInboundEventsEnabled = isInboundEventsEnabled;
  }

  // An in-memory connector can hide its config, so the state is read from the raw config.
  const isOutboundActionsEnabled = readOutboundActionsEnabled({
    actionTypeId: connector.actionTypeId,
    config: (foundInMemoryConnector?.config ?? connector.config) as
      | Record<string, unknown>
      | undefined,
  });
  if (isOutboundActionsEnabled !== undefined) {
    connector.isOutboundActionsEnabled = isOutboundActionsEnabled;
  }

  return connector;
}
