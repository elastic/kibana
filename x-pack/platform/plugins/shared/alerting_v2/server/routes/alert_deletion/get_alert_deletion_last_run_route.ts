/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RouteSecurity } from '@kbn/core-http-server';
import {
  alertDeletionLastRunResponseSchema,
  type AlertDeletionLastRunResponse,
} from '@kbn/alerting-v2-schemas';
import { inject, injectable } from 'inversify';
import { ALERTING_V2_API_PRIVILEGES } from '../../lib/security/privileges';
import { AlertDeletionService } from '../../lib/services/alert_deletion_service/alert_deletion_service';
import { ALERTING_V2_INTERNAL_ALERTS_DELETE_LAST_RUN_API_PATH } from '../constants';
import { BaseAlertingRoute } from '../base_alerting_route';
import { AlertingRouteContext } from '../alerting_route_context';

@injectable()
export class GetAlertDeletionLastRunRoute extends BaseAlertingRoute {
  static method = 'get' as const;
  static path = ALERTING_V2_INTERNAL_ALERTS_DELETE_LAST_RUN_API_PATH;
  static security: RouteSecurity = {
    authz: {
      requiredPrivileges: [ALERTING_V2_API_PRIVILEGES.alertDeletion.read],
    },
  };
  static routeOptions = {
    access: 'internal' as const,
    summary: 'Get the last alert deletion run',
    description:
      'Get the time, status and deleted count of the latest alert deletion run in the current space.',
  } as const;
  static schemas = {
    response: {
      200: {
        body: () => alertDeletionLastRunResponseSchema,
        description: 'Returns the latest run, or null if none has run in the space.',
      },
    },
  };

  protected readonly routeName = 'get alert deletion last run';

  constructor(
    @inject(AlertingRouteContext) ctx: AlertingRouteContext,
    @inject(AlertDeletionService) private readonly alertDeletionService: AlertDeletionService
  ) {
    super(ctx);
  }

  protected async execute() {
    const run = await this.alertDeletionService.getLastRun();
    const body: AlertDeletionLastRunResponse = {
      last_run: run
        ? { timestamp: run.timestamp, status: run.status, alerts_deleted: run.alertsDeleted }
        : null,
    };
    return this.ctx.response.ok({ body });
  }
}
