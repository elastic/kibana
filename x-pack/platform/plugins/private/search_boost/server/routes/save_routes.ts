/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { errors } from '@elastic/elasticsearch';
import type {
  IKibanaResponse,
  IRouter,
  IScopedClusterClient,
  KibanaResponseFactory,
} from '@kbn/core/server';
import { schema } from '@kbn/config-schema';
import { handleEsError } from '@kbn/es-ui-shared-plugin/server';
import {
  DEFAULT_RULE_PROFILE_API_ROUTE,
  PROFILE_API_ROUTE,
  RULE_API_ROUTE,
} from '../../common/api_paths';
import { PROFILES_API_PATH, RULES_API_PATH } from '../../common/constants';
import { withPublicFields } from '../../common/profile_restrictions';
import { isDefaultRule } from '../../common/rules';
import type { BoostProfileInput, SaveBoostResponse, SaveErrorAttributes } from '../../common/types';
import {
  MAX_INDEX_PATTERN_LENGTH,
  MAX_NAME_LENGTH,
  validateIndexPattern,
  validateName,
  validatePriority,
} from '../../common/validation';
import {
  createBoostRule,
  getBoostRules,
  hasBoostProfile,
  hasBoostRule,
  putBoostProfile,
  putBoostRule,
} from '../lib/boost_client';
import { toSaveError } from '../lib/es_errors';
import { getProfileFieldAccess } from '../lib/profile_restrictions';
import { NAME, NAME_PARAMS, SECURITY, profileNotFound, ruleNotFound } from './shared';

// Such as "3650d". Elasticsearch checks the age; this only bounds the string.
const MAX_AGE_MAX_LENGTH = 16;

const newNameSchema = schema.string({
  maxLength: MAX_NAME_LENGTH,
  validate: (name) => validateName(name)?.message,
});

// Optional, since the form leaves out the fields the project doesn't make public.
const periodProps = {
  min_boost: schema.maybe(schema.number()),
  max_boost: schema.maybe(schema.number()),
};

const agedPeriodSchema = schema.object({
  ...periodProps,
  max_age: schema.maybe(schema.string({ maxLength: MAX_AGE_MAX_LENGTH })),
});

const indicesSettingsProps = {
  type: schema.literal('indices'),
  ...periodProps,
  availability: schema.maybe(
    schema.oneOf([schema.literal('base'), schema.literal('one_extra_copy')])
  ),
  prewarm: schema.maybe(schema.boolean()),
  pinned: schema.maybe(schema.boolean()),
};

const dataStreamsSettingsProps = {
  type: schema.literal('data_streams'),
  recent: schema.maybe(agedPeriodSchema),
  standard: schema.maybe(agedPeriodSchema),
  background: schema.maybe(schema.object(periodProps)),
};

const newProfileSchema = schema.oneOf([
  schema.object({ name: newNameSchema, ...indicesSettingsProps }),
  schema.object({ name: newNameSchema, ...dataStreamsSettingsProps }),
]);

/** A profile to simulate. Drops keys such as `is_builtin` that a stored profile brings along. */
export const simulatedProfileSchema = schema.oneOf([
  schema.object({ name: NAME, ...indicesSettingsProps }, { unknowns: 'ignore' }),
  schema.object({ name: NAME, ...dataStreamsSettingsProps }, { unknowns: 'ignore' }),
]);

const profileSettingsSchema = schema.oneOf([
  schema.object(indicesSettingsProps),
  schema.object(dataStreamsSettingsProps),
]);

const ruleSettingsProps = {
  index_pattern: schema.string({
    maxLength: MAX_INDEX_PATTERN_LENGTH,
    validate: (indexPattern) => validateIndexPattern(indexPattern)?.message,
  }),
  boost_profile: schema.string({ minLength: 1, maxLength: MAX_NAME_LENGTH }),
  priority: schema.number({ validate: (priority) => validatePriority(priority)?.message }),
};

const newRuleSchema = schema.object({ name: newNameSchema, ...ruleSettingsProps });

const ruleSettingsSchema = schema.object(ruleSettingsProps);

const defaultRuleProfileSchema = schema.object({ boost_profile: NAME });

const handleSaveError = (
  error: errors.ElasticsearchClientError,
  response: KibanaResponseFactory
): IKibanaResponse => {
  const saveError = toSaveError(error);
  if (!saveError) {
    return handleEsError({ error, response });
  }
  const { statusCode, message, attributes } = saveError;
  return response.customError({ statusCode, body: { message, attributes } });
};

const nameInUse = (response: KibanaResponseFactory, message: string): IKibanaResponse => {
  const attributes: SaveErrorAttributes = { code: 'name_in_use' };
  return response.conflict({ body: { message, attributes } });
};

const saved = (response: KibanaResponseFactory, name: string): IKibanaResponse => {
  const body: SaveBoostResponse = { name };
  return response.ok({ body });
};

const saveProfile = async (
  client: IScopedClusterClient,
  profile: BoostProfileInput,
  isNew: boolean,
  response: KibanaResponseFactory
): Promise<IKibanaResponse> => {
  // PUT creates a profile when the name is new, so create and edit both check first.
  const [profileExists, fieldAccess] = await Promise.all([
    hasBoostProfile(client.asCurrentUser, profile.name),
    getProfileFieldAccess(client.asInternalUser),
  ]);
  if (isNew && profileExists) {
    return nameInUse(response, `boost profile [${profile.name}] already exists`);
  }
  if (!isNew && !profileExists) {
    return response.notFound(profileNotFound(profile.name));
  }
  // Elasticsearch rejects any field that isn't public, even read-only ones left unchanged.
  await putBoostProfile(client.asCurrentUser, withPublicFields(profile, fieldAccess));
  return saved(response, profile.name);
};

export const registerSaveRoutes = (router: IRouter) => {
  router.post(
    { path: PROFILES_API_PATH, security: SECURITY, validate: { body: newProfileSchema } },
    async (context, request, response) => {
      const { client } = (await context.core).elasticsearch;
      try {
        return await saveProfile(client, request.body, true, response);
      } catch (error) {
        return handleSaveError(error, response);
      }
    }
  );

  router.put(
    {
      path: PROFILE_API_ROUTE,
      security: SECURITY,
      validate: { params: NAME_PARAMS, body: profileSettingsSchema },
    },
    async (context, request, response) => {
      const { client } = (await context.core).elasticsearch;
      const profile: BoostProfileInput = { ...request.body, name: request.params.name };
      try {
        return await saveProfile(client, profile, false, response);
      } catch (error) {
        return handleSaveError(error, response);
      }
    }
  );

  router.post(
    { path: RULES_API_PATH, security: SECURITY, validate: { body: newRuleSchema } },
    async (context, request, response) => {
      const { client } = (await context.core).elasticsearch;
      try {
        await createBoostRule(client.asCurrentUser, request.body);
        return saved(response, request.body.name);
      } catch (error) {
        return handleSaveError(error, response);
      }
    }
  );

  router.put(
    {
      path: RULE_API_ROUTE,
      security: SECURITY,
      validate: { params: NAME_PARAMS, body: ruleSettingsSchema },
    },
    async (context, request, response) => {
      const { client } = (await context.core).elasticsearch;
      const { name } = request.params;
      try {
        // PUT creates a rule when the name is new, so an edit of a deleted rule checks first.
        if (!(await hasBoostRule(client.asCurrentUser, name))) {
          return response.notFound(ruleNotFound(name));
        }
        await putBoostRule(client.asCurrentUser, { ...request.body, name });
        return saved(response, name);
      } catch (error) {
        return handleSaveError(error, response);
      }
    }
  );

  router.put(
    {
      path: DEFAULT_RULE_PROFILE_API_ROUTE,
      security: SECURITY,
      validate: { params: NAME_PARAMS, body: defaultRuleProfileSchema },
    },
    async (context, request, response) => {
      const { client } = (await context.core).elasticsearch;
      const { name } = request.params;
      try {
        const rules = await getBoostRules(client.asCurrentUser);
        const rule = rules.find((item) => item.name === name);
        if (!rule) {
          return response.notFound(ruleNotFound(name));
        }
        if (!isDefaultRule(rule)) {
          return response.badRequest({
            body: { message: `Boost rule [${name}] is not a default rule` },
          });
        }
        // Elasticsearch takes the whole rule and rejects any change but the profile.
        await putBoostRule(client.asCurrentUser, {
          name,
          index_pattern: rule.index_pattern,
          priority: rule.priority,
          boost_profile: request.body.boost_profile,
        });
        return saved(response, name);
      } catch (error) {
        return handleSaveError(error, response);
      }
    }
  );
};
