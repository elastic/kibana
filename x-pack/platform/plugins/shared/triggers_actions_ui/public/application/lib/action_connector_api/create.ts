/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { HttpSetup } from '@kbn/core/public';
import type { RewriteRequestCase, RewriteResponseCase } from '@kbn/actions-plugin/common';
import type { AccessDraft } from '@kbn/ols-ui';
import { BASE_ACTION_API_PATH } from '../../constants';
import type {
  ActionConnector,
  ActionConnectorProps,
  ActionConnectorWithoutId,
} from '../../../types';

const rewriteBodyRequest: RewriteResponseCase<
  Pick<
    ActionConnectorWithoutId,
    'actionTypeId' | 'name' | 'config' | 'secrets' | 'isInboundEventsEnabled' | 'specVersion'
  >
> = ({ actionTypeId, isInboundEventsEnabled, specVersion, ...res }) => ({
  ...res,
  connector_type_id: actionTypeId,
  ...(isInboundEventsEnabled !== undefined
    ? { is_inbound_events_enabled: isInboundEventsEnabled }
    : {}),
  ...(specVersion !== undefined ? { spec_version: specVersion } : {}),
});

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
  spec_version: specVersion,
  is_inbound_events_enabled: isInboundEventsEnabled,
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
});

export async function createActionConnector({
  http,
  connector,
  id,
  acl,
}: {
  http: HttpSetup;
  connector: Pick<
    ActionConnectorWithoutId,
    'actionTypeId' | 'name' | 'config' | 'secrets' | 'isInboundEventsEnabled' | 'specVersion'
  >;
  id?: string;
  /** Initial object-level access. The connector is created with it in the same request. */
  acl?: AccessDraft;
}): Promise<ActionConnector> {
  const path = id
    ? `${BASE_ACTION_API_PATH}/connector/${encodeURIComponent(id)}`
    : `${BASE_ACTION_API_PATH}/connector`;

  const res = await http.post<Parameters<typeof rewriteBodyRes>[0]>(path, {
    body: JSON.stringify({
      ...rewriteBodyRequest(connector),
      ...(acl ? { acl } : {}),
    }),
  });
  return rewriteBodyRes(res) as ActionConnector;
}
