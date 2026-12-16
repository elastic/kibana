/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Request } from '@kbn/core-di-server';
import type { KibanaRequest, RouteSecurity } from '@kbn/core-http-server';
import {
  alertDeletionBodySchema,
  errorResponseSchema,
  type AlertDeletionBody,
} from '@kbn/alerting-v2-schemas';
import { inject, injectable } from 'inversify';
import { ALERTING_V2_API_PRIVILEGES } from '../../lib/security/privileges';
import { AlertDeletionService } from '../../lib/services/alert_deletion_service/alert_deletion_service';
import { ALERTING_V2_INTERNAL_ALERTS_DELETE_API_PATH } from '../constants';
import { BaseAlertingRoute } from '../base_alerting_route';
import { AlertingRouteContext } from '../alerting_route_context';
import { INVALID_SCHEMA_OR_PARAMETERS_DESCRIPTION } from '../route_descriptions';

@injectable()
export class RunAlertDeletionRoute extends BaseAlertingRoute {
  static method = 'post' as const;
  static path = ALERTING_V2_INTERNAL_ALERTS_DELETE_API_PATH;
  static security: RouteSecurity = {
    authz: {
      requiredPrivileges: [ALERTING_V2_API_PRIVILEGES.alertDeletion.write],
    },
  };
  static routeOptions = {
    access: 'internal' as const,
    summary: 'Run an alert deletion',
    description:
      'Schedule a background task that deletes the alerts in the current space selected by the thresholds. Only one alert deletion runs per space at a time.',
  } as const;
  static schemas = {
    request: {
      body: alertDeletionBodySchema,
    },
    response: {
      204: {
        description: 'The alert deletion was scheduled.',
      },
      400: {
        body: () => errorResponseSchema,
        description: INVALID_SCHEMA_OR_PARAMETERS_DESCRIPTION,
      },
      409: {
        body: () => errorResponseSchema,
        description: 'Indicates an alert deletion is already queued or running in the space.',
      },
    },
  };

  protected readonly routeName = 'run alert deletion';

  constructor(
    @inject(AlertingRouteContext) ctx: AlertingRouteContext,
    @inject(Request)
    private readonly request: KibanaRequest<unknown, unknown, AlertDeletionBody, 'post'>,
    @inject(AlertDeletionService) private readonly alertDeletionService: AlertDeletionService
  ) {
    super(ctx);
  }

  protected async execute() {
    const {
      active_alert_delete_threshold: activeThresholdDays,
      inactive_alert_delete_threshold: inactiveThresholdDays,
    } = this.request.body;
    await this.alertDeletionService.schedule({ activeThresholdDays, inactiveThresholdDays });
    return this.ctx.response.noContent();
  }
}
