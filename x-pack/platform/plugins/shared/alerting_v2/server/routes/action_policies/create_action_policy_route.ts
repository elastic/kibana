/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createActionPolicyDataSchema,
  actionPolicyResponseSchema,
  errorResponseSchema,
  type CreateActionPolicyData,
} from '@kbn/alerting-v2-schemas';
import { Request } from '@kbn/core-di-server';
import type { KibanaRequest, RouteSecurity } from '@kbn/core-http-server';
import { inject, injectable } from 'inversify';
import { ActionPolicyClient } from '../../lib/action_policy_client';
import { ALERTING_V2_API_PRIVILEGES } from '../../lib/security/privileges';
import { BaseAlertingRoute } from '../base_alerting_route';
import { createActionPolicyOasExamples } from './create_action_policy_oas_example';
import { AlertingRouteContext } from '../alerting_route_context';
import { ALERTING_V2_ACTION_POLICY_API_PATH } from '../constants';
import { INVALID_SCHEMA_OR_PARAMETERS_DESCRIPTION } from '../route_descriptions';
import {
  ACTION_POLICY_ALREADY_EXISTS_DESCRIPTION,
  ACTION_POLICY_API_KEY_DESCRIPTION,
  ACTION_POLICY_LICENSE_FORBIDDEN_DESCRIPTION,
} from './action_policy_route_descriptions';

@injectable()
export class CreateActionPolicyRoute extends BaseAlertingRoute {
  static method = 'post' as const;
  static path = `${ALERTING_V2_ACTION_POLICY_API_PATH}`;
  static security: RouteSecurity = {
    authz: {
      requiredPrivileges: [
        ALERTING_V2_API_PRIVILEGES.actionPolicies.write,
        ALERTING_V2_API_PRIVILEGES.rules.read,
      ],
    },
  };
  static routeOptions = {
    access: 'public' as const,
    availability: { stability: 'stable', since: '9.6.0' },
    summary: 'Create an action policy',
    description: `Creates an action policy. You can supply your own \`id\`; if you omit it, Kibana generates one. If an action policy with that \`id\` already exists, the request fails with HTTP 409 and the existing policy is not changed. To create or replace an action policy at a specific ID, use \`PUT /api/alerting/v2/action_policies/{id}\`.\n\n${ACTION_POLICY_API_KEY_DESCRIPTION}`,
    oasOperationObject: createActionPolicyOasExamples,
  } as const;
  static schemas = {
    request: {
      body: createActionPolicyDataSchema,
    },
    response: {
      201: {
        body: () => actionPolicyResponseSchema,
        description: 'Returns the newly created action policy.',
      },
      400: {
        body: () => errorResponseSchema,
        description: INVALID_SCHEMA_OR_PARAMETERS_DESCRIPTION,
      },
      403: {
        body: () => errorResponseSchema,
        description: ACTION_POLICY_LICENSE_FORBIDDEN_DESCRIPTION,
      },
      409: {
        body: () => errorResponseSchema,
        description: ACTION_POLICY_ALREADY_EXISTS_DESCRIPTION,
      },
    },
  };

  protected readonly routeName = 'create action policy';

  constructor(
    @inject(AlertingRouteContext) ctx: AlertingRouteContext,
    @inject(Request)
    private readonly request: KibanaRequest<unknown, unknown, CreateActionPolicyData>,
    @inject(ActionPolicyClient)
    private readonly actionPolicyClient: ActionPolicyClient
  ) {
    super(ctx);
  }

  protected async execute() {
    const created = await this.actionPolicyClient.createActionPolicy({
      data: this.request.body,
    });

    return this.ctx.response.created({ body: created });
  }
}
