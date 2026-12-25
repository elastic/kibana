/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { CoreSetup, IRouter, PluginInitializerContext } from '@kbn/core/server';
import { AI_AVAILABILITY_ROUTE } from '@kbn/esql-types';
import type { EsqlServerPluginStart } from '../types';
import { resolveConnectorId } from './helpers';
import { routeSecurity } from './route_security';

/**
 * The only cluster privilege that grants the `cluster:monitor/xpack/inference*` actions a model
 * call on an Elasticsearch inference endpoint runs as the user.
 */
const INFERENCE_PRIVILEGE = 'monitor_inference';

/** Registers the route that tells the editor whether the current user can use its AI features. */
export const registerAiAvailabilityRoute = (
  router: IRouter,
  getStartServices: CoreSetup<EsqlServerPluginStart>['getStartServices'],
  context: PluginInitializerContext
) => {
  router.get(
    {
      path: AI_AVAILABILITY_ROUTE,
      validate: false,
      security: routeSecurity,
    },
    async (requestHandlerContext, request, response) => {
      const logger = context.logger.get();
      const answer = (available: boolean) => response.ok({ body: { available } });
      const [, { inference, searchInferenceEndpoints }] = await getStartServices();

      if (!inference) {
        return answer(false);
      }

      const connectorId = await resolveConnectorId({
        inference,
        request,
        searchInferenceEndpoints,
      });
      if (!connectorId) {
        logger.debug('ES|QL AI availability: no connector');
        return answer(false);
      }

      let isInferenceEndpoint: boolean;
      try {
        ({ isInferenceEndpoint } = await inference.getConnectorById(connectorId, request));
      } catch {
        logger.debug(`ES|QL AI availability: connector ${connectorId} could not be read`);
        return answer(false);
      }

      if (!isInferenceEndpoint) {
        return answer(true);
      }

      // The connector lookup lists connectors as the internal user, so only the user's own
      // privileges tell whether the model call, which runs as the user, will be allowed.
      try {
        const core = await requestHandlerContext.core;
        const { has_all_requested: hasPrivilege } =
          await core.elasticsearch.client.asCurrentUser.security.hasPrivileges({
            cluster: [INFERENCE_PRIVILEGE],
          });
        logger.debug(
          `ES|QL AI availability: inference endpoint ${connectorId}, ${INFERENCE_PRIVILEGE} ${
            hasPrivilege ? 'granted' : 'missing'
          }`
        );
        return answer(hasPrivilege);
      } catch {
        logger.debug(
          `ES|QL AI availability: ${INFERENCE_PRIVILEGE} check failed, assuming available`
        );
        return answer(true);
      }
    }
  );
};
