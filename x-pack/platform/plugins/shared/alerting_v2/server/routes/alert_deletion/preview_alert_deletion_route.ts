/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Request } from '@kbn/core-di-server';
import type { KibanaRequest, RouteSecurity } from '@kbn/core-http-server';
import {
  alertDeletionPreviewQuerySchema,
  alertDeletionPreviewResponseSchema,
  errorResponseSchema,
  type AlertDeletionPreviewQuery,
} from '@kbn/alerting-v2-schemas';
import { inject, injectable } from 'inversify';
import { ALERTING_V2_API_PRIVILEGES } from '../../lib/security/privileges';
import { AlertDeletionService } from '../../lib/services/alert_deletion_service/alert_deletion_service';
import { ALERTING_V2_INTERNAL_ALERTS_DELETE_PREVIEW_API_PATH } from '../constants';
import { BaseAlertingRoute } from '../base_alerting_route';
import { AlertingRouteContext } from '../alerting_route_context';
import { INVALID_SCHEMA_OR_PARAMETERS_DESCRIPTION } from '../route_descriptions';

@injectable()
export class PreviewAlertDeletionRoute extends BaseAlertingRoute {
  static method = 'get' as const;
  static path = ALERTING_V2_INTERNAL_ALERTS_DELETE_PREVIEW_API_PATH;
  static security: RouteSecurity = {
    authz: {
      requiredPrivileges: [ALERTING_V2_API_PRIVILEGES.alertDeletion.read],
    },
  };
  static routeOptions = {
    access: 'internal' as const,
    summary: 'Preview an alert deletion',
    description: 'Count the alerts in the current space that an alert deletion would delete.',
  } as const;
  static schemas = {
    request: {
      query: alertDeletionPreviewQuerySchema,
    },
    response: {
      200: {
        body: () => alertDeletionPreviewResponseSchema,
        description: 'Returns the number of alerts a run would delete.',
      },
      400: {
        body: () => errorResponseSchema,
        description: INVALID_SCHEMA_OR_PARAMETERS_DESCRIPTION,
      },
    },
  };

  protected readonly routeName = 'preview alert deletion';

  constructor(
    @inject(AlertingRouteContext) ctx: AlertingRouteContext,
    @inject(Request)
    private readonly request: KibanaRequest<unknown, AlertDeletionPreviewQuery, unknown>,
    @inject(AlertDeletionService) private readonly alertDeletionService: AlertDeletionService
  ) {
    super(ctx);
  }

  protected async execute() {
    const {
      active_alert_delete_threshold: activeThresholdDays,
      inactive_alert_delete_threshold: inactiveThresholdDays,
    } = this.request.query;
    const { count, isPartial } = await this.alertDeletionService.preview({
      activeThresholdDays,
      inactiveThresholdDays,
    });
    return this.ctx.response.ok({ body: { affected_alert_count: count, is_partial: isPartial } });
  }
}
