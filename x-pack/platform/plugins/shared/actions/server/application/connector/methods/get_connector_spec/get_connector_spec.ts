/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ConnectorAuditAction, connectorAuditEvent } from '../../../../lib/audit_events';
import {
  DEFAULT_CONNECTOR_SPEC_VERSION,
  createUnknownSpecVersionError,
  resolveConnectorSpecVersion,
} from '../../../../lib/resolve_connector_spec_version';
import { getRegisteredSpec } from '../../../../specs_client/lib/get_registered_spec';
import { serializeSpecDetail } from '../../../../specs_client/lib/serialize_spec_detail';
import type { GetConnectorSpecParams, GetConnectorSpecResult } from './types';

export async function getConnectorSpecAsJsonSchema({
  context,
  id,
  specVersion,
  configurationUtilities = context.actionTypeRegistry.getUtils(),
}: GetConnectorSpecParams): Promise<GetConnectorSpecResult> {
  try {
    await context.authorization.ensureAuthorized({ operation: 'get' });
  } catch (error) {
    context.auditLogger?.log(
      connectorAuditEvent({
        action: ConnectorAuditAction.GET,
        error,
      })
    );
    throw error;
  }

  const actionType =
    configurationUtilities.isCatalogEnabled() && context.actionTypeRegistry.has(id)
      ? context.actionTypeRegistry.get(id)
      : undefined;
  const resolvedSpec = actionType?.specs?.size
    ? resolveConnectorSpecVersion({ actionType, specVersion, configurationUtilities })
    : undefined;
  const registered = getRegisteredSpec(context.actionTypeRegistry, id, resolvedSpec?.selectedSpec);

  if (
    !resolvedSpec &&
    specVersion !== undefined &&
    specVersion !== DEFAULT_CONNECTOR_SPEC_VERSION
  ) {
    throw createUnknownSpecVersionError(specVersion, id);
  }

  const { spec } = registered;
  const detail = serializeSpecDetail(registered, configurationUtilities);

  return {
    metadata: { ...spec.metadata, specVersion: resolvedSpec?.resolvedSpecVersion },
    schema: detail.formSchema,
    isTestable: detail.isTestable,
    authTypeIds: detail.authTypeIds,
    hasInboundEvents: detail.hasInboundEvents,
    isInboundOnly: detail.isInboundOnly,
    isEarsExperimental: detail.isEarsExperimental,
    ...(detail.hasDynamicActions ? { hasDynamicActions: true } : {}),
    ...(detail.dynamicDiscoveryAction
      ? { dynamicDiscoveryAction: detail.dynamicDiscoveryAction }
      : {}),
    ...(detail.skill !== undefined ? { skill: detail.skill } : {}),
    actions: detail.actions.map(({ name, isTool, description, scope, inputSchema }) => ({
      name,
      isTool,
      ...(description !== undefined ? { description } : {}),
      scope,
      inputSchema,
    })),
  };
}
