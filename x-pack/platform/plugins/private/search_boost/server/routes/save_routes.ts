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
import { AuthzDisabled } from '@kbn/core-security-server';
import { schema } from '@kbn/config-schema';
import { handleEsError } from '@kbn/es-ui-shared-plugin/server';
import { PROFILES_API_PATH, RULES_API_PATH } from '../../common/constants';
import type { BoostProfileInput, SaveBoostResponse, SaveErrorAttributes } from '../../common/types';
import {
  MAX_INDEX_PATTERN_LENGTH,
  MAX_NAME_LENGTH,
  validateIndexPattern,
  validateName,
  validatePriority,
} from '../../common/validation';
import { getBoostLimits } from '../lib/boost_limits';
import {
  createBoostRule,
  hasBoostProfile,
  putBoostProfile,
  putBoostRule,
} from '../lib/boost_client';
import { toSaveError } from '../lib/es_errors';
import { getProfileInputError } from '../lib/profile_input_error';

const SECURITY = { authz: AuthzDisabled.delegateToESClient };

// Such as "3650d". The value is checked along with the boosts, as the profile form checks it.
const MAX_AGE_MAX_LENGTH = 16;

const newNameSchema = schema.string({
  maxLength: MAX_NAME_LENGTH,
  validate: (name) => validateName(name)?.message,
});

// Existing profiles and rules can have names that new ones can't, such as builtin ones.
const nameParamsSchema = schema.object({
  name: schema.string({ minLength: 1, maxLength: MAX_NAME_LENGTH }),
});

const periodProps = { min_boost: schema.number(), max_boost: schema.number() };

const agedPeriodSchema = schema.object({
  ...periodProps,
  max_age: schema.string({ maxLength: MAX_AGE_MAX_LENGTH }),
});

const indicesSettingsProps = {
  type: schema.literal('indices'),
  ...periodProps,
  availability: schema.oneOf([schema.literal('base'), schema.literal('one_extra_copy')]),
  prewarm: schema.boolean(),
  pinned: schema.boolean(),
};

const dataStreamsSettingsProps = {
  type: schema.literal('data_streams'),
  recent: agedPeriodSchema,
  standard: agedPeriodSchema,
  background: schema.object(periodProps),
};

const newProfileSchema = schema.oneOf([
  schema.object({ name: newNameSchema, ...indicesSettingsProps }),
  schema.object({ name: newNameSchema, ...dataStreamsSettingsProps }),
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

// Checks the boosts against the limits Elasticsearch enforces, so the response says which field.
const saveProfile = async (
  client: IScopedClusterClient,
  profile: BoostProfileInput,
  isNew: boolean,
  response: KibanaResponseFactory
): Promise<IKibanaResponse> => {
  const inputError = getProfileInputError(profile, await getBoostLimits(client.asInternalUser));
  if (inputError) {
    return response.badRequest({
      body: { message: `[request body.${inputError.field}]: ${inputError.message}` },
    });
  }
  // Elasticsearch overwrites a profile put under a name already in use.
  if (isNew && (await hasBoostProfile(client.asCurrentUser, profile.name))) {
    return nameInUse(response, `boost profile [${profile.name}] already exists`);
  }
  await putBoostProfile(client.asCurrentUser, profile);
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
      path: `${PROFILES_API_PATH}/{name}`,
      security: SECURITY,
      validate: { params: nameParamsSchema, body: profileSettingsSchema },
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
      path: `${RULES_API_PATH}/{name}`,
      security: SECURITY,
      validate: { params: nameParamsSchema, body: ruleSettingsSchema },
    },
    async (context, request, response) => {
      const { client } = (await context.core).elasticsearch;
      const { name } = request.params;
      try {
        await putBoostRule(client.asCurrentUser, { ...request.body, name });
        return saved(response, name);
      } catch (error) {
        return handleSaveError(error, response);
      }
    }
  );
};
