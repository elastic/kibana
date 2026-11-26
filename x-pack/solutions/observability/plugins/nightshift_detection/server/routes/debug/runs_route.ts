/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema, type TypeOf } from '@kbn/config-schema';
import type { IKibanaResponse, KibanaRequest } from '@kbn/core/server';
import type { RouteSecurity } from '@kbn/core-http-server';
import { Request } from '@kbn/core-di-server';
import { NIGHTSHIFT_API_PRIVILEGES } from '@kbn/nightshift-shared';
import { inject, injectable } from 'inversify';
import { DETECTION_ENGINE_API_PATH } from '../../../common/constants';
import { MAX_RUNS_PAGE_SIZE, type RunsResponse } from '../../../common/run_summary';
import { RunSummaryStore } from '../../lib/runs/run_summary_store';
import { BaseEngineRoute } from '../base_engine_route';
import { EngineRouteContext } from '../engine_route_context';

const runsQuerySchema = schema.object({
  size: schema.number({ min: 1, max: MAX_RUNS_PAGE_SIZE, defaultValue: 50 }),
});

type RunsQuery = TypeOf<typeof runsQuerySchema>;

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
      "Returns the space's newest run summaries, newest first, for the engine inspector. Temporary: removed with the inspector.",
  };
  static validate = { request: { query: runsQuerySchema } };

  constructor(
    @inject(EngineRouteContext) ctx: EngineRouteContext,
    @inject(Request) private readonly runsRequest: KibanaRequest<unknown, RunsQuery>,
    @inject(RunSummaryStore) private readonly summaries: RunSummaryStore
  ) {
    super(ctx, runsRequest);
  }

  protected async execute(): Promise<IKibanaResponse> {
    const { size } = this.runsRequest.query;
    const body: RunsResponse = {
      runs: await this.summaries.list({ spaceId: this.getSpaceId(), size }),
    };

    return this.ctx.response.ok({ body });
  }
}
