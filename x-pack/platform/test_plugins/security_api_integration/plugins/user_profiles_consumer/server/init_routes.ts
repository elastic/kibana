/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { boundedString, displayName, z } from '@kbn/zod';
import type { CoreSetup } from '@kbn/core/server';

import type { PluginStartDependencies } from '.';

export function initRoutes(core: CoreSetup<PluginStartDependencies>) {
  const router = core.http.createRouter();
  router.get(
    {
      path: '/internal/user_profiles_consumer/_current_profile_id',
      security: {
        authz: {
          enabled: false,
          reason: 'This route is opted out from authorization',
        },
      },
      validate: false,
    },
    async (context, request, response) => {
      const [, pluginDeps] = await core.getStartServices();
      const profileId = await pluginDeps.security.userProfiles.getCurrentProfileId({ request });
      return response.ok({ body: { profileId } });
    }
  );
  router.post(
    {
      path: '/internal/user_profiles_consumer/_suggest',
      security: {
        authz: {
          enabled: false,
          reason: 'This route is opted out from authorization',
        },
      },
      validate: {
        body: z
          .strictObject({
            name: displayName.warn().optional(),
            dataPath: boundedString
              .warn({ maxLength: 1024, label: 'userProfilesConsumer.dataPath' })
              .optional(),
            hint: z
              .strictObject({
                uids: z
                  .array(boundedString.warn({ maxLength: 1024, label: 'userProfilesConsumer.uid' }))
                  .max(10000),
              })
              .optional(),
            size: z.number().optional(),
            requiredAppPrivileges: z
              .array(
                boundedString.warn({ maxLength: 1024, label: 'userProfilesConsumer.privilege' })
              )
              .max(10000)
              .optional(),
          })
          .default({}),
      },
    },
    async (context, request, response) => {
      const [, pluginDeps] = await core.getStartServices();
      const profiles = await pluginDeps.security.userProfiles.suggest({
        name: request.body.name,
        dataPath: request.body.dataPath,
        hint: request.body.hint,
        size: request.body.size,
        requiredPrivileges: request.body.requiredAppPrivileges
          ? {
              spaceId: pluginDeps.spaces.spacesService.getSpaceId(request),
              privileges: {
                kibana: request.body.requiredAppPrivileges.map((appPrivilege) =>
                  pluginDeps.security.authz.actions.app.get(appPrivilege)
                ),
              },
            }
          : undefined,
      });
      return response.ok({ body: profiles });
    }
  );
}
