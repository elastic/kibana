/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EntryAccess } from '@kbn/ols';
import { boundedString, z } from '@kbn/zod';

import { createOlsHandler, OLS_ROUTE_SECURITY, typeParamsSchema } from './common';
import type { RouteDefinitionParams } from '../..';
import { jsonFromString, numberSchema } from '../../schemas';

// A shorter name matches too many profiles, so one request could list them in bulk.
const MIN_NAME_LENGTH = 3;

/**
 * Defines the route that suggests users for a new grant or a new owner. Only users with access to
 * the current space are suggested. Users without feature privileges are suggested too, with the
 * access that they can use now, so that access managers see why a grant has no effect yet. Service
 * accounts are not suggested: the UI accepts a typed ID, and the server validates it.
 *
 * @param params The route definition parameters.
 */
export function defineSuggestPrincipalsRoute(params: RouteDefinitionParams) {
  params.router.post(
    {
      path: '/internal/security/ols/{type}/_suggest_principals',
      validate: {
        params: typeParamsSchema,
        body: jsonFromString(
          z.strictObject({
            name: boundedString({ minLength: MIN_NAME_LENGTH, maxLength: 1024 }).refine(
              (value) => value.trim().length >= MIN_NAME_LENGTH,
              `must have at least ${MIN_NAME_LENGTH} characters, not counting spaces at its start and end`
            ),
            size: numberSchema(1, 50).default(20),
          })
        ),
      },
      security: OLS_ROUTE_SECURITY,
      options: { access: 'internal' },
    },
    createOlsHandler(params, async ({ request, response, olsService, policy, spaceId }) => {
      // Only access managers need suggestions. As in the OLS service, to manage access needs the
      // privileges of the `view` and `edit` operations, not of every operation at `edit` access.
      // The check always includes the login action of the space, so operations without feature
      // privileges need access to the space only.
      const { hasAllRequested } = await params.authz
        .checkPrivilegesWithRequest(request)
        .atSpace(spaceId, {
          kibana: olsService.getOperationPrivilegeActions(policy, ['view', 'edit']),
        });
      if (!hasAllRequested) {
        return response.forbidden();
      }

      if (!params.license.getFeatures().allowUserProfileCollaboration) {
        return response.forbidden({
          body: { message: "Current license doesn't support user profile collaboration APIs." },
        });
      }

      const { name, size } = request.body;
      const profiles = await params.getUserProfileService().suggest({
        name,
        size,
        dataPath: 'avatar',
        requiredPrivileges: { spaceId, privileges: { kibana: [params.authz.actions.login] } },
      });

      const uids = new Set(profiles.map(({ uid }) => uid));
      const accessChecks = await Promise.all(
        (uids.size > 0 ? policy.entryAccess : []).map(async (access) => {
          const { hasPrivilegeUids } = await params.authz
            .checkUserProfilesPrivileges(uids)
            .atSpace(spaceId, { kibana: olsService.getAccessPrivilegeActions(policy, access) });
          return { access, hasPrivilegeUids };
        })
      );

      const eligibleAccess = new Map<string, EntryAccess[]>();
      for (const { access, hasPrivilegeUids } of accessChecks) {
        for (const uid of hasPrivilegeUids) {
          eligibleAccess.set(uid, [...(eligibleAccess.get(uid) ?? []), access]);
        }
      }

      return response.ok({
        body: {
          users: profiles.map(({ uid, enabled, user, data }) => ({
            uid,
            enabled,
            user: { username: user.username, full_name: user.full_name, email: user.email },
            data,
            eligible_access: eligibleAccess.get(uid) ?? [],
          })),
        },
      });
    })
  );
}
