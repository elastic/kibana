/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IKibanaResponse, KibanaRequest } from '@kbn/core/server';
import type { RouteSecurity } from '@kbn/core-http-server';
import { Request } from '@kbn/core-di-server';
import { NIGHTSHIFT_API_PRIVILEGES } from '@kbn/nightshift-shared';
import { inject, injectable } from 'inversify';
import { DETECTION_ENGINE_API_PATH } from '../../../common/constants';
import type { RunsResponse } from '../../../common/run_summary';
import { RunSummaryStore } from '../../lib/runs/run_summary_store';
import { BaseEngineRoute } from '../base_engine_route';
import { EngineRouteContext } from '../engine_route_context';

/** Newest runs the inspector lists. */
const RUNS_LISTED = 50;

/**
 * The current space's newest run summaries, for the inspector: the browser cannot read the hidden
 * data stream itself. Deleted with the inspector (nightshift-program#2615).
 */
@injectable()
export class RunsRoute extends BaseEngineRoute {
  static method = 'get' as const;
  static path = `${DETECTION_ENGINE_API_PATH}/_debug/runs`;
  static security: RouteSecurity = {
    authz: { requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.manage] },
  };
  static options = {
    access: 'internal' as const,
    summary: "List the detection engine's newest runs in this space",
    description:
      "Returns the space's newest run summaries, newest first, for the engine inspector.",
  };
  static validate = false as const;

  constructor(
    @inject(EngineRouteContext) ctx: EngineRouteContext,
    @inject(Request) request: KibanaRequest,
    @inject(RunSummaryStore) private readonly summaries: RunSummaryStore
  ) {
    super(ctx, request);
  }

  protected async execute(): Promise<IKibanaResponse> {
    const body: RunsResponse = {
      runs: await this.summaries.list({ spaceId: this.getSpaceId(), size: RUNS_LISTED }),
    };

    return this.ctx.response.ok({ body });
  }
}
