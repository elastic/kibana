/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { listExternalSourceTypesResponseSchema } from '@kbn/alerting-v2-schemas';
import type { RouteSecurity } from '@kbn/core-http-server';
import { inject, injectable } from 'inversify';
import { ExternalSourceTypesService } from '../../lib/services/external_source_types_service/external_source_types_service';
import { ALERTING_V2_API_PRIVILEGES } from '../../lib/security/privileges';
import { AlertingRouteContext } from '../alerting_route_context';
import { BaseAlertingRoute } from '../base_alerting_route';
import { ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_TYPES_API_PATH } from '../constants';

@injectable()
export class ListExternalSourceTypesRoute extends BaseAlertingRoute {
  static method = 'get' as const;
  static path = ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_TYPES_API_PATH;
  static security: RouteSecurity = {
    authz: {
      requiredPrivileges: [ALERTING_V2_API_PRIVILEGES.alerts.read],
    },
  };
  static routeOptions = {
    access: 'internal' as const,
    summary: 'List external source types',
    description:
      'Get every external source type and whether an external source of that type can be created on this cluster. The availability comes from the connector type of each external source type (its Kibana configuration and license) and from whether connectors can receive events.',
  } as const;
  static schemas = {
    response: {
      200: {
        body: () => listExternalSourceTypesResponseSchema,
        description: 'Returns every external source type with its availability on this cluster.',
      },
    },
  };

  protected readonly routeName = 'list external source types';

  constructor(
    @inject(AlertingRouteContext) ctx: AlertingRouteContext,
    @inject(ExternalSourceTypesService)
    private readonly externalSourceTypesService: ExternalSourceTypesService
  ) {
    super(ctx);
  }

  protected async execute() {
    return this.ctx.response.ok({ body: this.externalSourceTypesService.listTypes() });
  }
}
