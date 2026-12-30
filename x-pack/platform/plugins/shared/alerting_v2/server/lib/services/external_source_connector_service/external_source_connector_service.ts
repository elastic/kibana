/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { ActionTypeDisabledError } from '@kbn/actions-plugin/server';
import type { ExternalSourceType } from '@kbn/alerting-v2-schemas';
import { PluginStart } from '@kbn/core-di';
import { Request } from '@kbn/core-di-server';
import type { KibanaRequest } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core-saved-objects-server';
import { inject, injectable } from 'inversify';
import { EXTERNAL_SOURCE_CONNECTOR_TYPE_IDS } from '../../../../common/external_sources/external_source_connector_type_ids';
import type { AlertingServerStartDependencies } from '../../../types';
import {
  ExternalSourceTypesService,
  type ExternalSourceTypesServiceContract,
} from '../external_source_types_service/external_source_types_service';

export interface ExternalSourceConnectorServiceContract {
  create(params: { type: ExternalSourceType; name: string }): Promise<string>;
  delete(id: string): Promise<void>;
}

/**
 * Creates and deletes the connectors that external sources receive events through, as the user of
 * the current request.
 */
@injectable()
export class ExternalSourceConnectorService implements ExternalSourceConnectorServiceContract {
  constructor(
    @inject(PluginStart<AlertingServerStartDependencies['actions']>('actions'))
    private readonly actions: AlertingServerStartDependencies['actions'],
    @inject(Request) private readonly request: KibanaRequest,
    @inject(ExternalSourceTypesService)
    private readonly typesService: ExternalSourceTypesServiceContract
  ) {}

  public async create({ type, name }: { type: ExternalSourceType; name: string }): Promise<string> {
    const actionsClient = await this.actions.getActionsClientWithRequest(this.request);
    try {
      const { id } = await actionsClient.create({
        action: {
          actionTypeId: EXTERNAL_SOURCE_CONNECTOR_TYPE_IDS[type],
          name,
          // Receive-only: with outbound actions off the connector needs no credentials or config.
          // A connector that sends and receives needs one direction on, and inbound defaults to off.
          isInboundEventsEnabled: true,
          isOutboundActionsEnabled: false,
          config: {},
          secrets: {},
        },
      });
      return id;
    } catch (e) {
      // The type can become unavailable between the caller's availability check and this create.
      if (e instanceof ActionTypeDisabledError) {
        throw this.typesService.createTypeUnavailableError(type);
      }
      throw e;
    }
  }

  public async delete(id: string): Promise<void> {
    const actionsClient = await this.actions.getActionsClientWithRequest(this.request);
    try {
      await actionsClient.delete({ id });
    } catch (e) {
      if (isNotFoundError(e)) {
        return;
      }
      throw e;
    }
  }
}

const isNotFoundError = (e: unknown): boolean =>
  (e instanceof Error && SavedObjectsErrorHelpers.isNotFoundError(e)) ||
  (Boom.isBoom(e) && e.output.statusCode === 404);
