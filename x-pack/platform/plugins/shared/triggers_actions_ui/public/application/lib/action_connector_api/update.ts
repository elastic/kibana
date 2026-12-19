/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { HttpSetup } from '@kbn/core/public';
import type { RewriteRequestCase } from '@kbn/actions-plugin/common';
import { BASE_ACTION_API_PATH } from '../../constants';
import type {
  ActionConnector,
  ActionConnectorProps,
  ActionConnectorWithoutId,
} from '../../../types';

const rewriteBodyRes: RewriteRequestCase<
  ActionConnectorProps<Record<string, unknown>, Record<string, unknown>>
> = ({
  connector_type_id: actionTypeId,
  is_preconfigured: isPreconfigured,
  is_deprecated: isDeprecated,
  is_missing_secrets: isMissingSecrets,
  is_system_action: isSystemAction,
  is_connector_type_deprecated: isConnectorTypeDeprecated,
  auth_mode: authMode,
  is_inbound_events_enabled: isInboundEventsEnabled,
  spec_version: specVersion,
  is_outbound_actions_enabled: isOutboundActionsEnabled,
  ...res
}) => ({
  ...res,
  actionTypeId,
  isPreconfigured,
  isDeprecated,
  isMissingSecrets,
  isSystemAction,
  isConnectorTypeDeprecated,
  ...(authMode !== undefined ? { authMode } : {}),
  ...(isInboundEventsEnabled !== undefined ? { isInboundEventsEnabled } : {}),
  ...(specVersion !== undefined ? { specVersion } : {}),
  ...(isOutboundActionsEnabled !== undefined ? { isOutboundActionsEnabled } : {}),
});

export async function updateActionConnector({
  http,
  connector,
  id,
}: {
  http: HttpSetup;
  connector: Pick<
    ActionConnectorWithoutId,
    | 'name'
    | 'config'
    | 'secrets'
    | 'isInboundEventsEnabled'
    | 'isOutboundActionsEnabled'
    | 'specVersion'
  >;
  id: string;
}): Promise<ActionConnector> {
  const res = await http.put<Parameters<typeof rewriteBodyRes>[0]>(
    `${BASE_ACTION_API_PATH}/connector/${encodeURIComponent(id)}`,
    {
      body: JSON.stringify({
        name: connector.name,
        config: connector.config,
        secrets: connector.secrets,
        ...(connector.isInboundEventsEnabled !== undefined
          ? { is_inbound_events_enabled: connector.isInboundEventsEnabled }
          : {}),
        ...(connector.specVersion !== undefined ? { spec_version: connector.specVersion } : {}),
        ...(connector.isOutboundActionsEnabled !== undefined
          ? { is_outbound_actions_enabled: connector.isOutboundActionsEnabled }
          : {}),
      }),
    }
  );

  return rewriteBodyRes(res) as ActionConnector;
}
