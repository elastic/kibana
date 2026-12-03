/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IRouter, Logger } from '@kbn/core/server';
import { AuthzDisabled } from '@kbn/core-security-server';
import { handleEsError } from '@kbn/es-ui-shared-plugin/server';
import {
  BOOST_LIMITS_API_PATH,
  PROFILES_API_PATH,
  RULES_API_PATH,
  TARGETS_API_PATH,
} from '../../common/constants';
import type {
  GetBoostLimitsResponse,
  GetBoostProfilesResponse,
  GetBoostRulesResponse,
  GetBoostTargetsResponse,
} from '../../common/types';
import { getBoostProfiles, getBoostRules } from '../lib/boost_client';
import { getBoostLimits } from '../lib/boost_limits';
import { getRuleListItems, groupTargets } from '../lib/coverage';
import { getDataStreams } from '../lib/data_streams';
import { getStorageSizes, getTargetDetails } from '../lib/target_details';
// Temporary until Elasticsearch can explain every index and data stream (see `local_explain.ts`).
import { explainTargets, getBoostTargets, resolveIndices } from '../lib/local_explain';
import { registerSaveRoutes } from './save_routes';

const SECURITY = { authz: AuthzDisabled.delegateToESClient };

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
        const [rules, profiles, indices, dataStreams, storageSizes] = await Promise.all([
          getBoostRules(client.asCurrentUser),
          getBoostProfiles(client.asCurrentUser),
          resolveIndices(client),
          getDataStreams(client),
          getStorageSizes(client, logger),
        ]);
        const explanations = explainTargets(rules, profiles, getBoostTargets(indices, dataStreams));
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

  registerSaveRoutes(router);
};
