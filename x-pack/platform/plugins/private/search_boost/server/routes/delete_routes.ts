/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import pMap from 'p-map';
import { errors } from '@elastic/elasticsearch';
import { boundedString, schema } from '@kbn/config-schema';
import type { IRouter } from '@kbn/core/server';
import { handleEsError } from '@kbn/es-ui-shared-plugin/server';
import {
  PROFILE_API_ROUTE,
  PROFILE_DELETED_RULES_API_ROUTE,
  RULE_API_ROUTE,
  RULE_FALLBACKS_API_ROUTE,
} from '../../common/api_paths';
import type {
  BoostProfile,
  BoostRule,
  DeleteProfileErrorAttributes,
  DeleteProfileRequestBody,
  GetProfileDeletedRulesResponse,
  GetRuleFallbacksResponse,
} from '../../common/types';
import {
  deleteBoostProfile,
  deleteBoostRule,
  getBoostProfiles,
  getBoostRules,
} from '../lib/boost_client';
import { isManagedProfile } from '../../common/profiles';
import { isDefaultRule } from '../../common/rules';
import { MAX_NAME_LENGTH } from '../../common/validation';
import { getFallbacks } from '../lib/coverage';
import { describeEsError } from '../lib/describe_es_error';
import { loadCoverage } from '../lib/load_coverage';
import { NAME_PARAMS, SECURITY, isNotFound, profileNotFound, ruleNotFound } from './shared';

// A profile can have many rules, each deleted with its own request.
const RULE_DELETION_CONCURRENCY = 10;

const DELETE_PROFILE_BODY = schema.object({
  ruleNames: schema.arrayOf(boundedString({ minLength: 1, maxLength: MAX_NAME_LENGTH }), {
    maxSize: 10_000,
  }),
});

/** Waits for the request, returning what it failed with instead of throwing it. */
const getRejection = (request: Promise<unknown>): Promise<unknown> =>
  request.then(
    () => undefined,
    (error: unknown) => error
  );

const getStatusCode = (error: unknown): number | undefined =>
  error instanceof errors.ResponseError ? error.statusCode : undefined;

/** The status every error has, or 500 when they differ or there was no response. */
const getSharedStatusCode = (rejections: unknown[]): number => {
  const [statusCode, ...otherStatusCodes] = new Set(rejections.map(getStatusCode));
  return otherStatusCodes.length === 0 && statusCode !== undefined ? statusCode : 500;
};

/** Why the profile can't be deleted, if it can't. */
const getProfileDeletionError = (profile: BoostProfile, rules: BoostRule[]): string | undefined => {
  // Managed profiles include the ones converted from the project's settings.
  if (isManagedProfile(profile)) {
    return `Boost profile [${profile.name}] is Elastic-managed and can't be deleted`;
  }
  const defaultRule = rules.find(
    (rule) => rule.boost_profile === profile.name && isDefaultRule(rule)
  );
  return defaultRule
    ? `Boost profile [${profile.name}] is used by the default rule [${defaultRule.name}] and can't be deleted`
    : undefined;
};

export const registerDeleteRoutes = (router: IRouter) => {
  router.get(
    {
      path: RULE_FALLBACKS_API_ROUTE,
      security: SECURITY,
      validate: { params: NAME_PARAMS },
    },
    async (context, request, response) => {
      const { client } = (await context.core).elasticsearch;
      const { name } = request.params;
      try {
        const { rules, explanations } = await loadCoverage(client);
        if (!rules.some((rule) => rule.name === name)) {
          return response.notFound(ruleNotFound(name));
        }
        const body: GetRuleFallbacksResponse = {
          fallbacks: getFallbacks(rules, explanations, [name]).get(name) ?? [],
        };
        return response.ok({ body });
      } catch (error) {
        return handleEsError({ error, response });
      }
    }
  );

  router.get(
    {
      path: PROFILE_DELETED_RULES_API_ROUTE,
      security: SECURITY,
      validate: { params: NAME_PARAMS },
    },
    async (context, request, response) => {
      const { client } = (await context.core).elasticsearch;
      const { name } = request.params;
      try {
        const { rules, profiles, explanations } = await loadCoverage(client);
        const profile = profiles.find((candidate) => candidate.name === name);
        if (!profile) {
          return response.notFound(profileNotFound(name));
        }
        const deletionError = getProfileDeletionError(profile, rules);
        if (deletionError) {
          return response.badRequest({ body: { message: deletionError } });
        }
        const deletedRuleNames = rules
          .filter(({ boost_profile: ruleProfile }) => ruleProfile === name)
          .map((rule) => rule.name);
        const fallbacks = getFallbacks(rules, explanations, deletedRuleNames);
        const body: GetProfileDeletedRulesResponse = {
          rules: deletedRuleNames.map((ruleName) => ({
            name: ruleName,
            fallbacks: fallbacks.get(ruleName) ?? [],
          })),
        };
        return response.ok({ body });
      } catch (error) {
        return handleEsError({ error, response });
      }
    }
  );

  router.delete(
    { path: RULE_API_ROUTE, security: SECURITY, validate: { params: NAME_PARAMS } },
    async (context, request, response) => {
      const { client } = (await context.core).elasticsearch;
      const { name } = request.params;
      try {
        const rule = (await getBoostRules(client.asCurrentUser)).find(
          (candidate) => candidate.name === name
        );
        if (!rule) {
          return response.notFound(ruleNotFound(name));
        }
        if (isDefaultRule(rule)) {
          return response.badRequest({
            body: { message: `Boost rule [${name}] is a default rule and can't be deleted` },
          });
        }
        await deleteBoostRule(client.asCurrentUser, name);
        return response.ok();
      } catch (error) {
        return handleEsError({ error, response });
      }
    }
  );

  // Deletes the custom rules that use the profile, each with its own request, then the profile.
  router.delete(
    {
      path: PROFILE_API_ROUTE,
      security: SECURITY,
      validate: { params: NAME_PARAMS, body: DELETE_PROFILE_BODY },
    },
    async (context, request, response) => {
      const { client } = (await context.core).elasticsearch;
      const { name } = request.params;
      const { ruleNames: confirmedRuleNames }: DeleteProfileRequestBody = request.body;
      try {
        const [rules, profiles] = await Promise.all([
          getBoostRules(client.asCurrentUser),
          getBoostProfiles(client.asCurrentUser),
        ]);
        const profile = profiles.find((candidate) => candidate.name === name);
        if (!profile) {
          return response.notFound(profileNotFound(name));
        }
        const deletionError = getProfileDeletionError(profile, rules);
        if (deletionError) {
          return response.badRequest({ body: { message: deletionError } });
        }
        const profileRules = rules.filter(({ boost_profile: ruleProfile }) => ruleProfile === name);
        const ruleCount = profileRules.length;

        const confirmed = new Set(confirmedRuleNames);
        const unconfirmedRuleNames = profileRules
          .map((rule) => rule.name)
          .filter((ruleName) => !confirmed.has(ruleName));
        if (unconfirmedRuleNames.length > 0) {
          const attributes: DeleteProfileErrorAttributes = {
            ruleCount,
            failures: [],
            unconfirmedRuleNames,
          };
          return response.conflict({
            body: {
              message: `Boost rules started using [${name}] after the deletion was confirmed, so nothing was deleted`,
              attributes,
            },
          });
        }

        // Deleting the rules first would leave the profile without them if the profile can't be deleted.
        const { has_all_requested: canDeleteProfile } =
          await client.asCurrentUser.security.hasPrivileges({
            cluster: ['manage_boost_profiles'],
          });
        if (!canDeleteProfile) {
          return response.forbidden({
            body: {
              message: `Deleting boost profile [${name}] requires the [manage_boost_profiles] cluster privilege`,
            },
          });
        }

        const ruleDeletions = await pMap(
          profileRules,
          async (rule) => ({
            name: rule.name,
            error: await getRejection(deleteBoostRule(client.asCurrentUser, rule.name)),
          }),
          { concurrency: RULE_DELETION_CONCURRENCY }
        );
        // A rule deleted meanwhile is already gone, so it doesn't keep the profile.
        const failedRules = ruleDeletions.filter(
          ({ error }) => error !== undefined && !isNotFound(error)
        );
        if (failedRules.length > 0) {
          const attributes: DeleteProfileErrorAttributes = {
            ruleCount,
            failures: failedRules.map((failed) => describeEsError(failed.name, failed.error)),
          };
          return response.customError({
            statusCode: getSharedStatusCode(failedRules.map(({ error }) => error)),
            body: {
              message: `Unable to delete ${failedRules.length} of the ${ruleCount} boost rules using [${name}], so the profile was kept`,
              attributes,
            },
          });
        }

        const profileError = await getRejection(deleteBoostProfile(client.asCurrentUser, name));
        if (profileError === undefined) {
          return response.ok();
        }
        if (ruleCount === 0) {
          throw profileError;
        }
        // The rules are already gone, which the error says along with why the profile isn't.
        const attributes: DeleteProfileErrorAttributes = { ruleCount, failures: [] };
        return response.customError({
          statusCode: getStatusCode(profileError) ?? 500,
          body: { message: describeEsError(name, profileError).reason, attributes },
        });
      } catch (error) {
        return handleEsError({ error, response });
      }
    }
  );
};
