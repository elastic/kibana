/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema, type TypeOf } from '@kbn/config-schema';
import type { ElasticsearchClient, IKibanaResponse, KibanaRequest } from '@kbn/core/server';
import type { RouteSecurity } from '@kbn/core-http-server';
import { Request } from '@kbn/core-di-server';
import { NIGHTSHIFT_API_PRIVILEGES } from '@kbn/nightshift-shared';
import { inject, injectable } from 'inversify';
import { MAX_ACTIVITY_PAGE_SIZE } from '../../../common/activity';
import { DETECTION_ENGINE_API_PATH } from '../../../common/constants';
import { searchActivity } from '../../lib/activity/search_activity';
import { DetectionEngineSystemClient } from '../../lib/engine/tokens';
import { BaseEngineRoute } from '../base_engine_route';
import { EngineRouteContext } from '../engine_route_context';

const DEFAULT_ACTIVITY_PAGE_SIZE = 100;

const activityQuerySchema = schema.object({
  run_id: schema.maybe(schema.string({ minLength: 1, maxLength: 64 })),
  event_id: schema.maybe(schema.string({ minLength: 1, maxLength: 256 })),
  strategy: schema.maybe(schema.string({ minLength: 1, maxLength: 128 })),
  // Bounded so ES always parses them as a date.
  from: schema.maybe(schema.number({ min: 0, max: Number.MAX_SAFE_INTEGER })),
  to: schema.maybe(schema.number({ min: 0, max: Number.MAX_SAFE_INTEGER })),
  size: schema.number({
    min: 1,
    max: MAX_ACTIVITY_PAGE_SIZE,
    defaultValue: DEFAULT_ACTIVITY_PAGE_SIZE,
  }),
  search_after: schema.maybe(schema.string({ minLength: 1, maxLength: 1024 })),
});

type ActivityQuery = TypeOf<typeof activityQuerySchema>;

/**
 * The current space's activity log, newest first. A user who can read Nightshift reads it: the
 * entries are read as kibana_system and filtered to the request's space.
 */
@injectable()
export class ActivityRoute extends BaseEngineRoute {
  static method = 'get' as const;
  static path = `${DETECTION_ENGINE_API_PATH}/activity`;
  static security: RouteSecurity = {
    authz: { requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.read] },
  };
  static options = {
    access: 'internal' as const,
    summary: "Read the detection engine's activity log in this space",
    description:
      "Returns what the runs of the space decided, newest first, filtered by run, event, strategy or time, a page at a time. Pass the returned search_after back, with the same filters, for the next page. The time filter is on when an entry was recorded, but a run's entries become searchable only once the run ends, so a later read can return entries older than ones already read: from is not a bookmark for polling.",
  };
  static validate = { request: { query: activityQuerySchema } };

  constructor(
    @inject(EngineRouteContext) ctx: EngineRouteContext,
    @inject(Request) private readonly activityRequest: KibanaRequest<unknown, ActivityQuery>,
    @inject(DetectionEngineSystemClient) private readonly esClient: ElasticsearchClient
  ) {
    super(ctx, activityRequest);
  }

  protected async execute(): Promise<IKibanaResponse> {
    const {
      run_id: runId,
      event_id: eventId,
      strategy,
      from,
      to,
      size,
      search_after: searchAfter,
    } = this.activityRequest.query;

    const body = await searchActivity({
      esClient: this.esClient,
      filters: {
        spaceId: this.getSpaceId(),
        runId,
        eventId,
        strategy,
        from,
        to,
        size,
        searchAfter,
      },
    });

    return this.ctx.response.ok({ body });
  }
}
