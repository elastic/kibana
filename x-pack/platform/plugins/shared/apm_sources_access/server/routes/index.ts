/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, boundedString, lazySchema } from '@kbn/zod/v4';
import {
  type ReturnOf,
  createServerRouteFactory,
  type EndpointOf,
  type ClientRequestParamsOf,
} from '@kbn/server-route-repository';
import type { SavedObject } from '@kbn/core/server';
import {
  type APMSourcesRouteHandlerResources,
  getApmIndices,
  getApmIndexSettings,
} from './settings';
import { saveApmIndices } from '../saved_objects/apm_indices';

const createApmSourcesServerRoute = createServerRouteFactory<APMSourcesRouteHandlerResources, {}>();

export type APMSourcesServerRouteRepository = typeof apmSourcesSettingsRouteRepository;

export type APIReturnType<TEndpoint extends APIEndpoint> = ReturnOf<
  APMSourcesServerRouteRepository,
  TEndpoint
>;

export type APIEndpoint = EndpointOf<APMSourcesServerRouteRepository>;

export type APIClientRequestParamsOf<TEndpoint extends APIEndpoint> = ClientRequestParamsOf<
  APMSourcesServerRouteRepository,
  TEndpoint
>;

// get apm indices configuration object
const apmIndicesRoute = createApmSourcesServerRoute({
  endpoint: 'GET /internal/apm-sources/settings/apm-indices',
  security: { authz: { requiredPrivileges: ['apm'] } },
  handler: getApmIndices,
});

const apmIndexSettingsRoute = createApmSourcesServerRoute({
  endpoint: 'GET /internal/apm-sources/settings/apm-index-settings',
  security: { authz: { requiredPrivileges: ['apm'] } },
  handler: getApmIndexSettings,
});

const saveApmIndicesRoute = createApmSourcesServerRoute({
  endpoint: 'POST /internal/apm-sources/settings/apm-indices/save',
  security: {
    authz: {
      requiredPrivileges: ['apm', 'apm_settings_write'],
    },
  },
  params: lazySchema(() =>
    z.object({
      body: z
        .object({
          error: boundedString({ maxLength: 1024 }),
          onboarding: boundedString({ maxLength: 1024 }),
          span: boundedString({ maxLength: 1024 }),
          transaction: boundedString({ maxLength: 1024 }),
          metric: boundedString({ maxLength: 1024 }),
          // Keeping this one here for backward compatibility
          sourcemap: boundedString({ maxLength: 1024 }),
        })
        .partial(),
    })
  ),
  handler: async ({ params, context }): Promise<SavedObject<{}>> => {
    const {
      body: { sourcemap, ...indices },
    } = params;

    const coreContext = await context.core;

    return await saveApmIndices(coreContext.savedObjects.client, indices);
  },
});

export const apmSourcesSettingsRouteRepository = {
  ...apmIndicesRoute,
  ...apmIndexSettingsRoute,
  ...saveApmIndicesRoute,
};
