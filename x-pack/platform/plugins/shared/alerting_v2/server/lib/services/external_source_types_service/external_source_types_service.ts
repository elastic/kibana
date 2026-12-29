/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EXTERNAL_SOURCE_TYPES,
  type ExternalSourceType,
  type ExternalSourceTypeAvailability,
  type ListExternalSourceTypesResponse,
} from '@kbn/alerting-v2-schemas';
import { PluginSetup, PluginStart } from '@kbn/core-di';
import { inject, injectable } from 'inversify';
import { EXTERNAL_SOURCE_CONNECTOR_TYPE_IDS } from '../../../../common/external_sources/external_source_connector_type_ids';
import type {
  AlertingServerSetupDependencies,
  AlertingServerStartDependencies,
} from '../../../types';

type ConnectorType = ReturnType<AlertingServerStartDependencies['actions']['listTypes']>[number];

export interface ExternalSourceTypesServiceContract {
  listTypes(): ListExternalSourceTypesResponse;
}

/**
 * Reports which external source types can be used on this cluster, from the actions plugin's view
 * of each type's connector type and whether connectors can receive events.
 */
@injectable()
export class ExternalSourceTypesService implements ExternalSourceTypesServiceContract {
  constructor(
    @inject(PluginSetup<AlertingServerSetupDependencies['actions']>('actions'))
    private readonly actionsSetup: AlertingServerSetupDependencies['actions'],
    @inject(PluginStart<AlertingServerStartDependencies['actions']>('actions'))
    private readonly actionsStart: AlertingServerStartDependencies['actions']
  ) {}

  public listTypes(): ListExternalSourceTypesResponse {
    const inboundEventsEnabled = this.actionsSetup
      .getActionsConfigurationUtilities()
      .isInboundEventsEnabled();
    const connectorTypesById = new Map(
      this.actionsStart.listTypes().map((connectorType) => [connectorType.id, connectorType])
    );

    return {
      inbound_events_enabled: inboundEventsEnabled,
      types: EXTERNAL_SOURCE_TYPES.map((type) =>
        toTypeAvailability({ type, connectorTypesById, inboundEventsEnabled })
      ),
    };
  }
}

const toTypeAvailability = ({
  type,
  connectorTypesById,
  inboundEventsEnabled,
}: {
  type: ExternalSourceType;
  connectorTypesById: ReadonlyMap<string, ConnectorType>;
  inboundEventsEnabled: boolean;
}): ExternalSourceTypeAvailability => {
  const connectorTypeId = EXTERNAL_SOURCE_CONNECTOR_TYPE_IDS[type];
  const connectorType = connectorTypesById.get(connectorTypeId);

  if (!connectorType) {
    return {
      type,
      connector_type_id: connectorTypeId,
      available: false,
      checks: {
        connector_type_registered: false,
        enabled_in_config: false,
        enabled_in_license: false,
      },
    };
  }

  const { enabledInConfig, enabledInLicense, minimumLicenseRequired } = connectorType;

  return {
    type,
    connector_type_id: connectorTypeId,
    available: inboundEventsEnabled && enabledInConfig && enabledInLicense,
    minimum_license_required: minimumLicenseRequired,
    checks: {
      connector_type_registered: true,
      enabled_in_config: enabledInConfig,
      enabled_in_license: enabledInLicense,
    },
  };
};
