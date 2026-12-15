/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { ActionsAuthorization, ActionsClient } from '@kbn/actions-plugin/server';
import type { ConnectorAdapterRegistry } from '../connector_adapters/connector_adapter_registry';
import { getSystemActionKibanaPrivileges } from '../connector_adapters/get_system_action_kibana_privileges';
import { bulkValidateConnectorAdapterActionParams } from '../connector_adapters/validate_rule_action_params';
import type { NormalizedSystemAction } from '../rules_client';
import {
  getConnectorsForIds,
  type ConnectorsById,
} from '../rules_client/lib/prefetch_connectors';
import type { RuleSystemAction } from '../types';
interface Params {
  actionsClient: ActionsClient;
  actionsAuthorization: ActionsAuthorization;
  connectorAdapterRegistry: ConnectorAdapterRegistry;
  systemActions: Array<RuleSystemAction | NormalizedSystemAction>;
  rule: { consumer: string; producer: string };
  connectors?: ConnectorsById;
}

export const validateAndAuthorizeSystemActions = async ({
  actionsClient,
  connectorAdapterRegistry,
  actionsAuthorization,
  rule,
  systemActions = [],
  connectors,
}: Params) => {
  if (systemActions.length === 0) {
    return;
  }

  /**
   * System actions may omit actionTypeId. Resolve connectors for those IDs
   * from the prefetched map when present, otherwise getBulk, so we can run
   * adapter schema validation and authz.
   */
  const systemActionCounts: Map<string, number> = systemActions.reduce((map, action) => {
    map.set(action.id, (map.get(action.id) || 0) + 1);
    return map;
  }, new Map<string, number>());

  const actionIds: string[] = Array.from(systemActionCounts.keys());

  let actionResults = getConnectorsForIds(connectors, actionIds);
  if (!actionResults) {
    actionResults = await actionsClient.getBulk({
      ids: actionIds,
      throwIfSystemAction: false,
    });
  }

  const actionTypes = await actionsClient.listTypes({ includeSystemActionTypes: true });

  const actionTypesWithAllowMultipleSystemActions = new Set(
    actionTypes.filter((type) => type.allowMultipleSystemActions).map((type) => type.id)
  );

  const systemActionsWithActionTypeId: RuleSystemAction[] = [];

  for (const systemAction of systemActions) {
    const isSystemAction = actionsClient.isSystemAction(systemAction.id);
    const foundAction = actionResults.find((actionRes) => actionRes.id === systemAction.id);

    if (!isSystemAction || !foundAction) {
      throw Boom.badRequest(`Action ${systemAction.id} is not a system action`);
    }

    if (
      systemActionCounts.has(systemAction.id) &&
      systemActionCounts.get(systemAction.id)! > 1 &&
      !actionTypesWithAllowMultipleSystemActions.has(foundAction.actionTypeId)
    ) {
      throw Boom.badRequest(`Cannot use action ${systemAction.id} more than once for this rule`);
    }

    systemActionsWithActionTypeId.push({
      ...systemAction,
      actionTypeId: foundAction.actionTypeId,
    });
  }

  bulkValidateConnectorAdapterActionParams({
    connectorAdapterRegistry,
    actions: systemActionsWithActionTypeId,
  });

  const additionalPrivileges = getSystemActionKibanaPrivileges({
    connectorAdapterRegistry,
    systemActions: systemActionsWithActionTypeId,
    rule: { consumer: rule.consumer, producer: rule.producer },
  });

  await actionsAuthorization.ensureAuthorized({ operation: 'execute', additionalPrivileges });
};
