/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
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
import { ALERTING_ERROR_CODES } from '../../errors/error_codes';
import { getExternalSourceTypeUnavailableMessage } from '../../errors/external_source_error_messages';

type ConnectorType = ReturnType<AlertingServerStartDependencies['actions']['listTypes']>[number];

export interface ExternalSourceTypesServiceContract {
  listTypes(): ListExternalSourceTypesResponse;
  assertTypeAvailable(type: ExternalSourceType): void;
  createTypeUnavailableError(type: ExternalSourceType): Boom.Boom;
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
    const inboundEventsEnabled = this.isInboundEventsEnabled();
    const connectorTypesById = this.getConnectorTypesById();

    return {
      inbound_events_enabled: inboundEventsEnabled,
      types: EXTERNAL_SOURCE_TYPES.map((type) =>
        toTypeAvailability({ type, connectorTypesById, inboundEventsEnabled })
      ),
    };
  }

  /** Throws `EXTERNAL_SOURCE_TYPE_UNAVAILABLE` (403) when an external source of `type` cannot be created. */
  public assertTypeAvailable(type: ExternalSourceType): void {
    const { availability, inboundEventsEnabled } = this.getTypeAvailability(type);
    if (!availability.available) {
      throw toTypeUnavailableError({ availability, inboundEventsEnabled });
    }
  }

  /**
   * Returns the `EXTERNAL_SOURCE_TYPE_UNAVAILABLE` (403) error for `type`, with its current
   * availability, whether or not the type is available now.
   */
  public createTypeUnavailableError(type: ExternalSourceType): Boom.Boom {
    return toTypeUnavailableError(this.getTypeAvailability(type));
  }

  private getTypeAvailability(type: ExternalSourceType): {
    availability: ExternalSourceTypeAvailability;
    inboundEventsEnabled: boolean;
  } {
    const inboundEventsEnabled = this.isInboundEventsEnabled();
    return {
      availability: toTypeAvailability({
        type,
        connectorTypesById: this.getConnectorTypesById(),
        inboundEventsEnabled,
      }),
      inboundEventsEnabled,
    };
  }

  private isInboundEventsEnabled(): boolean {
    return this.actionsSetup.getActionsConfigurationUtilities().isInboundEventsEnabled();
  }

  private getConnectorTypesById(): ReadonlyMap<string, ConnectorType> {
    return new Map(
      this.actionsStart.listTypes().map((connectorType) => [connectorType.id, connectorType])
    );
  }
}

const toTypeUnavailableError = ({
  availability: { type, connector_type_id: connectorTypeId, minimum_license_required, checks },
  inboundEventsEnabled,
}: {
  availability: ExternalSourceTypeAvailability;
  inboundEventsEnabled: boolean;
}): Boom.Boom =>
  Boom.forbidden(getExternalSourceTypeUnavailableMessage({ type, connectorTypeId }), {
    code: ALERTING_ERROR_CODES.EXTERNAL_SOURCE_TYPE_UNAVAILABLE,
    details: {
      type,
      connector_type_id: connectorTypeId,
      inbound_events_enabled: inboundEventsEnabled,
      ...(minimum_license_required !== undefined ? { minimum_license_required } : {}),
      checks,
    },
  });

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
