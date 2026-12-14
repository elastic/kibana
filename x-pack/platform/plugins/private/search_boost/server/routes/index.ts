/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { boundedString, schema } from '@kbn/config-schema';
import type { IRouter, Logger } from '@kbn/core/server';
import { AuthzDisabled } from '@kbn/core-security-server';
import { handleEsError } from '@kbn/es-ui-shared-plugin/server';
import {
  BOOST_LIMITS_API_PATH,
  PROFILES_API_PATH,
  RULES_API_PATH,
  SIMULATE_API_PATH,
  TARGETS_API_PATH,
} from '../../common/constants';
import { MAX_INDEX_PATTERN_LENGTH } from '../../common/validation';
import type {
  GetBoostLimitsResponse,
  GetBoostProfilesResponse,
  GetBoostRulesResponse,
  GetBoostTargetsResponse,
  SimulateBoostResponse,
} from '../../common/types';
import { getBoostProfiles } from '../lib/boost_client';
import { getBoostLimits } from '../lib/boost_limits';
import { getRuleListItems, groupTargets } from '../lib/coverage';
import { getDataStreams } from '../lib/data_streams';
import { loadCoverage } from '../lib/load_coverage';
// Temporary until Elasticsearch can explain every index and data stream (see `local_explain.ts`).
import { getBoostTargets, resolveIndices } from '../lib/local_explain';
import { simulateBoost, toSimulationSizes } from '../lib/simulate';
import { getStorageSizes, getTargetDetails } from '../lib/target_details';
import { registerDeleteRoutes } from './delete_routes';
import { registerSaveRoutes } from './save_routes';
import { NAME, SECURITY } from './shared';

export const registerRoutes = (router: IRouter, logger: Logger) => {
  router.get(
    { path: PROFILES_API_PATH, security: SECURITY, validate: false },
    async (context, _request, response) => {
      const { client } = (await context.core).elasticsearch;
      try {
        const body: GetBoostProfilesResponse = {
          profiles: await getBoostProfiles(client.asCurrentUser),
        };
        return response.ok({ body });
      } catch (error) {
        return handleEsError({ error, response });
      }
    }
  );

  router.get(
    { path: RULES_API_PATH, security: SECURITY, validate: false },
    async (context, _request, response) => {
      const { client } = (await context.core).elasticsearch;
      try {
        const [{ rules, profiles, explanations, dataStreams }, storageSizes] = await Promise.all([
          loadCoverage(client),
          getStorageSizes(client, logger),
        ]);
        const details = getTargetDetails(storageSizes, dataStreams);
        const body: GetBoostRulesResponse = {
          rules: getRuleListItems(rules, profiles, explanations, details),
        };
        return response.ok({ body });
      } catch (error) {
        return handleEsError({ error, response });
      }
    }
  );

  router.get(
    { path: TARGETS_API_PATH, security: SECURITY, validate: false },
    async (context, _request, response) => {
      const { client } = (await context.core).elasticsearch;
      try {
        const [indices, dataStreams, storageSizes] = await Promise.all([
          resolveIndices(client),
          getDataStreams(client),
          getStorageSizes(client, logger),
        ]);
        const body: GetBoostTargetsResponse = {
          targets: groupTargets(
            getBoostTargets(indices, dataStreams),
            getTargetDetails(storageSizes, dataStreams)
          ),
        };
        return response.ok({ body });
      } catch (error) {
        return handleEsError({ error, response });
      }
    }
  );

  router.get(
    {
      path: BOOST_LIMITS_API_PATH,
      security: {
        authz: AuthzDisabled.fromReason(
          'Reads the operator boost limits as the internal user, since reading cluster settings needs `monitor`. The profile form shows them to every user of the app.'
        ),
      },
      validate: false,
    },
    async (context, _request, response) => {
      const { client } = (await context.core).elasticsearch;
      try {
        const body: GetBoostLimitsResponse = {
          limits: await getBoostLimits(client.asInternalUser),
        };
        return response.ok({ body });
      } catch (error) {
        return handleEsError({ error, response });
      }
    }
  );

  registerDeleteRoutes(router);
  registerSaveRoutes(router);

  // Elasticsearch validates the rest.
  const simulateBody = schema.oneOf([
    schema.object({
      rule: schema.object(
        {
          name: NAME,
          index_pattern: boundedString({ minLength: 1, maxLength: MAX_INDEX_PATTERN_LENGTH }),
          boost_profile: NAME,
          priority: schema.number(),
        },
        { unknowns: 'ignore' }
      ),
    }),
    schema.object({
      profile: schema.object(
        {
          name: NAME,
          type: schema.oneOf([schema.literal('indices'), schema.literal('data_streams')]),
        },
        { unknowns: 'allow' }
      ),
    }),
  ]);

  router.post(
    { path: SIMULATE_API_PATH, security: SECURITY, validate: { body: simulateBody } },
    async (context, request, response) => {
      const { client } = (await context.core).elasticsearch;
      try {
        const body: SimulateBoostResponse = toSimulationSizes(
          await simulateBoost(client.asCurrentUser, request.body)
        );
        return response.ok({ body });
      } catch (error) {
        return handleEsError({ error, response });
      }
    }
  );
};
