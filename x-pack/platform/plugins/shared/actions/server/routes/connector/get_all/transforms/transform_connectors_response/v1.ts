/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConnectorWithExtraFindData } from '../../../../../application/connector/types';
import type { GetAllConnectorsResponseV1 } from '../../../../../../common/routes/connector/response';
import { omitIngestTokenHashFromConfig } from '../../../common_transforms/omit_ingest_token_hash';
import { omitOutboundEnabledFromConfig } from '../../../common_transforms/omit_outbound_enabled';

export const transformGetAllConnectorsResponse = (
  results: ConnectorWithExtraFindData[],
  {
    includeInboundEventsField,
    includeSpecVersionField,
  }: { includeInboundEventsField: boolean; includeSpecVersionField: boolean }
): GetAllConnectorsResponseV1 => {
  return results.map(
    ({
      id,
      name,
      config,
      actionTypeId,
      isPreconfigured,
      isDeprecated,
      referencedByCount,
      isMissingSecrets,
      isSystemAction,
      isConnectorTypeDeprecated,
      authMode,
      isInboundEventsEnabled,
      specVersion,
      isOutboundActionsEnabled,
    }) => ({
      id,
      name,
      config: omitOutboundEnabledFromConfig(omitIngestTokenHashFromConfig(config)),
      connector_type_id: actionTypeId,
      is_preconfigured: isPreconfigured,
      is_deprecated: isDeprecated,
      referenced_by_count: referencedByCount,
      is_missing_secrets: isMissingSecrets,
      is_system_action: isSystemAction,
      is_connector_type_deprecated: isConnectorTypeDeprecated,
      ...(authMode !== undefined ? { auth_mode: authMode } : {}),
      ...(includeInboundEventsField && isInboundEventsEnabled !== undefined
        ? { is_inbound_events_enabled: isInboundEventsEnabled }
        : {}),
      ...(includeSpecVersionField && specVersion !== undefined
        ? { spec_version: specVersion }
        : {}),
      ...(includeInboundEventsField && isOutboundActionsEnabled !== undefined
        ? { is_outbound_actions_enabled: isOutboundActionsEnabled }
        : {}),
    })
  );
};
