/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IRouter } from '@kbn/core-http-server';
import { ReservedPrivilegesSet } from '@kbn/core-http-server';
import type { RequestHandlerContext } from '@kbn/core-http-request-handler-context-server';
import type { Logger } from '@kbn/logging';
import { probeFleetEndpointsOnBothIndexKinds } from './fleet_endpoints_probe';

export const FLEET_ENDPOINTS_PROBE_PATH = '/internal/core/pubsub/_spike/fleet_endpoints';

/** Runs the Fleet endpoints probe as `kibana_system`; restricted to superusers. */
export const registerFleetEndpointsProbeRoute = (
  router: IRouter<RequestHandlerContext>,
  logger: Logger
) => {
  router.get(
    {
      path: FLEET_ENDPOINTS_PROBE_PATH,
      validate: false,
      security: {
        authz: { requiredPrivileges: [ReservedPrivilegesSet.superuser] },
      },
    },
    async (context, _request, response) => {
      const { elasticsearch } = await context.core;
      const report = await probeFleetEndpointsOnBothIndexKinds(elasticsearch.client.asInternalUser);
      logger.info(`Fleet endpoints probe report: ${JSON.stringify(report)}`);
      return response.ok({ body: report });
    }
  );
};
