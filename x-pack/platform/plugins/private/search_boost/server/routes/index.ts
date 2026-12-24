/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { boundedString, schema } from '@kbn/config-schema';
import type { IRouter } from '@kbn/core/server';
import { AuthzDisabled } from '@kbn/core-security-server';
import { handleEsError } from '@kbn/es-ui-shared-plugin/server';
import {
  BOOST_LIMITS_API_PATH,
  PROFILE_FIELD_ACCESS_API_PATH,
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
  GetProfileFieldAccessResponse,
  SimulateBoostResponse,
} from '../../common/types';
import { withPublicFields } from '../../common/profile_restrictions';
import { getBoostProfiles } from '../lib/boost_client';
import { getBoostLimits } from '../lib/boost_limits';
import { getProfileFieldAccess } from '../lib/profile_restrictions';
import { getRuleListItems, groupTargets } from '../lib/coverage';
import { getDataStreams } from '../lib/data_streams';
import { toSaveError } from '../lib/es_errors';
import { explainBoost, toExplanations } from '../lib/explain';
import { loadCoverage } from '../lib/load_coverage';
import { getOutrankedByRuleNames, simulateBoost, toSimulationSizes } from '../lib/simulate';
import { getTargetDetails } from '../lib/target_details';
import { registerDeleteRoutes } from './delete_routes';
import { registerSaveRoutes, simulatedProfileSchema } from './save_routes';
import { NAME, SECURITY } from './shared';

export const registerRoutes = (router: IRouter) => {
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
        const { rules, profiles, explanations, dataStreams } = await loadCoverage(client);
        const body: GetBoostRulesResponse = {
          rules: getRuleListItems(rules, profiles, explanations, getTargetDetails(dataStreams)),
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
        const [profiles, explained, dataStreams] = await Promise.all([
          getBoostProfiles(client.asCurrentUser),
          explainBoost(client.asCurrentUser),
          getDataStreams(client),
        ]);
        const body: GetBoostTargetsResponse = {
          targets: groupTargets(toExplanations(explained, profiles), getTargetDetails(dataStreams)),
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

  router.get(
    {
      path: PROFILE_FIELD_ACCESS_API_PATH,
      security: {
        authz: AuthzDisabled.fromReason(
          'Reads the operator field restrictions as the internal user, since reading cluster settings needs `monitor`. The profile form and details follow them for every user of the app.'
        ),
      },
      validate: false,
    },
    async (context, _request, response) => {
      const { client } = (await context.core).elasticsearch;
      try {
        const body: GetProfileFieldAccessResponse = {
          fieldAccess: await getProfileFieldAccess(client.asInternalUser),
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
    schema.object({ profile: simulatedProfileSchema }),
  ]);

  router.post(
    { path: SIMULATE_API_PATH, security: SECURITY, validate: { body: simulateBody } },
    async (context, request, response) => {
      const { client } = (await context.core).elasticsearch;
      // A form simulates each draft, so a request the browser drops stops in Elasticsearch too.
      const controller = new AbortController();
      const aborted = request.events.aborted$.subscribe(() => controller.abort());
      try {
        // Elasticsearch rejects any field that isn't public, as it does on save.
        const target =
          'profile' in request.body
            ? {
                profile: withPublicFields(
                  request.body.profile,
                  await getProfileFieldAccess(client.asInternalUser)
                ),
              }
            : request.body;
        const simulated = await simulateBoost(client.asCurrentUser, target, controller.signal);
        const body: SimulateBoostResponse = {
          ...toSimulationSizes(simulated),
          outrankedByRuleNames:
            'rule' in request.body
              ? getOutrankedByRuleNames(simulated, request.body.rule.name)
              : {},
        };
        return response.ok({ body });
      } catch (error) {
        if (controller.signal.aborted) {
          return response.custom({ statusCode: 499, body: { message: 'Client closed request' } });
        }
        // The rule form shows a tie on its priority as it's entered, not only on save.
        const saveError = 'rule' in request.body ? toSaveError(error) : undefined;
        if (saveError?.attributes.code === 'priority_tie') {
          const { statusCode, message, attributes } = saveError;
          return response.customError({ statusCode, body: { message, attributes } });
        }
        return handleEsError({ error, response });
      } finally {
        aborted.unsubscribe();
      }
    }
  );
};
