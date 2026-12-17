/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { inject, injectable } from 'inversify';
import type { IKibanaResponse, KibanaRequest } from '@kbn/core/server';
import type { RouteSecurity } from '@kbn/core-http-server';
import { Request } from '@kbn/core-di-server';
import { NIGHTSHIFT_API_PRIVILEGES } from '@kbn/nightshift-shared';
import { DETECTION_ENGINE_API_PATH } from '../../../common/constants';
import { EngineHealthService } from '../../lib/health/engine_health_service';
import { BaseEngineRoute } from '../base_engine_route';
import { EngineRouteContext } from '../engine_route_context';

/**
 * The detection engine's health in the current space. A user who can read Nightshift reads it:
 * the summaries are read as kibana_system and filtered to the request's space.
 */
@injectable()
export class HealthRoute extends BaseEngineRoute {
  static method = 'get' as const;
  static path = `${DETECTION_ENGINE_API_PATH}/health`;
  static security: RouteSecurity = {
    authz: { requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.read] },
  };
  static options = {
    access: 'internal' as const,
    summary: "Get the detection engine's health in this space",
    description:
      'Returns whether the engine runs in the space, how far behind each strategy is, its failures and signals in the last hour, and why the status is not healthy.',
  };
  static validate = false as const;

  constructor(
    @inject(EngineRouteContext) ctx: EngineRouteContext,
    @inject(Request) request: KibanaRequest,
    @inject(EngineHealthService) private readonly health: EngineHealthService
  ) {
    super(ctx, request);
  }

  protected async execute(): Promise<IKibanaResponse> {
    const body = await this.health.getHealth({ spaceId: this.getSpaceId(), now: Date.now() });

    return this.ctx.response.ok({ body });
  }
}
