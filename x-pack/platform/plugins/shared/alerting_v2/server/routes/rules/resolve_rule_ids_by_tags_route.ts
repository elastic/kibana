/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, RouteSecurity } from '@kbn/core-http-server';
import { inject, injectable } from 'inversify';
import { Request } from '@kbn/core-di-server';
import {
  errorResponseSchema,
  resolveRuleIdsByTagsBodySchema,
  resolveRuleIdsByTagsResponseSchema,
  type ResolveRuleIdsByTagsBody,
} from '@kbn/alerting-v2-schemas';

import { RulesClient } from '../../lib/rules_client';
import { ALERTING_V2_API_PRIVILEGES } from '../../lib/security/privileges';
import { ALERTING_V2_INTERNAL_RULE_RESOLVE_IDS_BY_TAGS_API_PATH } from '../constants';
import { BaseAlertingRoute } from '../base_alerting_route';
import { AlertingRouteContext } from '../alerting_route_context';
import { INVALID_SCHEMA_OR_PARAMETERS_DESCRIPTION } from '../route_descriptions';
import { resolveRuleIdsByTagsOasExamples } from './resolve_rule_ids_by_tags_oas_example';

@injectable()
export class ResolveRuleIdsByTagsRoute extends BaseAlertingRoute {
  static method = 'post' as const;
  static path = ALERTING_V2_INTERNAL_RULE_RESOLVE_IDS_BY_TAGS_API_PATH;
  static security: RouteSecurity = {
    authz: {
      requiredPrivileges: [ALERTING_V2_API_PRIVILEGES.rules.read],
    },
  };
  static routeOptions = {
    access: 'internal' as const,
    summary: 'Resolve rule IDs by tags',
    description:
      'Returns the IDs of every alert rule (`kind: alert`) whose `metadata.tags` include at least one of the given tags. Tags match exactly. When more rules match than one request may return, the request is rejected instead of returning a partial list.',
    oasOperationObject: resolveRuleIdsByTagsOasExamples,
  } as const;
  static schemas = {
    request: {
      body: resolveRuleIdsByTagsBodySchema,
    },
    response: {
      200: {
        body: () => resolveRuleIdsByTagsResponseSchema,
        description: 'Returns the IDs of the matching rules.',
      },
      400: {
        body: () => errorResponseSchema,
        description: `${INVALID_SCHEMA_OR_PARAMETERS_DESCRIPTION} Also returned when the tags match more rules than one request may return.`,
      },
    },
  };

  protected readonly routeName = 'resolve rule ids by tags';

  constructor(
    @inject(AlertingRouteContext) ctx: AlertingRouteContext,
    @inject(Request)
    private readonly request: KibanaRequest<unknown, unknown, ResolveRuleIdsByTagsBody>,
    @inject(RulesClient) private readonly rulesClient: RulesClient
  ) {
    super(ctx);
  }

  protected async execute() {
    const ids = await this.rulesClient.getRuleIdsByTags(this.request.body.tags);
    return this.ctx.response.ok({ body: { ids } });
  }
}
