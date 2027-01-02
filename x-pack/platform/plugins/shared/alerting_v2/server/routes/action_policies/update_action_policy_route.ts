/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  actionPolicyResponseSchema,
  errorResponseSchema,
  updateActionPolicyDataSchema,
  type UpdateActionPolicyData,
} from '@kbn/alerting-v2-schemas';
import { Request } from '@kbn/core-di-server';
import type { KibanaRequest, RouteSecurity } from '@kbn/core-http-server';
import type { z } from '@kbn/zod/v4';
import { inject, injectable } from 'inversify';
import { ActionPolicyClient } from '../../lib/action_policy_client';
import { ALERTING_V2_API_PRIVILEGES } from '../../lib/security/privileges';
import { BaseAlertingRoute } from '../base_alerting_route';
import { updateActionPolicyOasExamples } from './update_action_policy_oas_example';
import { AlertingRouteContext } from '../alerting_route_context';
import { ALERTING_V2_ACTION_POLICY_API_PATH } from '../constants';
import {
  ACTION_POLICY_API_KEY_DESCRIPTION,
  ACTION_POLICY_LICENSE_FORBIDDEN_DESCRIPTION,
  ACTION_POLICY_NOT_FOUND_DESCRIPTION,
  ACTION_POLICY_VERSION_CONFLICT_DESCRIPTION,
} from './action_policy_route_descriptions';
import {
  ACTION_POLICY_PATCH_SEMANTICS_DESCRIPTION,
  INVALID_SCHEMA_OR_PARAMETERS_DESCRIPTION,
} from '../route_descriptions';
import { actionPolicyIdParamsSchema } from './route_schemas';

@injectable()
export class UpdateActionPolicyRoute extends BaseAlertingRoute {
  static method = 'patch' as const;
  static path = `${ALERTING_V2_ACTION_POLICY_API_PATH}/{id}`;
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
    summary: 'Partially update an action policy.',
    description: `${ACTION_POLICY_PATCH_SEMANTICS_DESCRIPTION}\n\n${ACTION_POLICY_API_KEY_DESCRIPTION}`,
    oasOperationObject: updateActionPolicyOasExamples,
  } as const;
  static schemas = {
    request: {
      body: updateActionPolicyDataSchema,
      params: actionPolicyIdParamsSchema,
    },
    response: {
      200: {
        body: () => actionPolicyResponseSchema,
        description: 'Returns the updated action policy.',
      },
      400: {
        body: () => errorResponseSchema,
        description: INVALID_SCHEMA_OR_PARAMETERS_DESCRIPTION,
      },
      403: {
        body: () => errorResponseSchema,
        description: ACTION_POLICY_LICENSE_FORBIDDEN_DESCRIPTION,
      },
      404: {
        body: () => errorResponseSchema,
        description: ACTION_POLICY_NOT_FOUND_DESCRIPTION,
      },
      409: {
        body: () => errorResponseSchema,
        description: ACTION_POLICY_VERSION_CONFLICT_DESCRIPTION,
      },
    },
  };

  protected readonly routeName = 'update action policy';

  constructor(
    @inject(AlertingRouteContext) ctx: AlertingRouteContext,
    @inject(Request)
    private readonly request: KibanaRequest<
      z.infer<typeof actionPolicyIdParamsSchema>,
      unknown,
      UpdateActionPolicyData
    >,
    @inject(ActionPolicyClient)
    private readonly actionPolicyClient: ActionPolicyClient
  ) {
    super(ctx);
  }

  protected async execute() {
    const updated = await this.actionPolicyClient.updateActionPolicy({
      id: this.request.params.id,
      data: this.request.body,
    });

    return this.ctx.response.ok({ body: updated });
  }
}
