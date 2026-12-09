/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { badRequest, notFound } from '@hapi/boom';
import { z } from '@kbn/zod/v4';
import { NIGHTSHIFT_API_PRIVILEGES } from '@kbn/nightshift-shared';
import {
  MAX_ALIASES,
  MAX_NAME_LENGTH,
  OWNERSHIP_STATUSES,
  type LegacyTeam,
  type ListTeamsResponse,
  type OwnershipPurgeCounts,
  type ServiceOwnerResponse,
} from '../../common/ownership';
import { toLegacyOwners, toLegacyTeam } from '../ownership/legacy';
import { OwnershipNotFoundError, OwnershipValidationError } from '../ownership/ownership_client';
import { createNightshiftInvestigationsServerRoute } from './create_server_route';
import { purgePrivileges } from './purge_knowledge';

export const rethrow = (error: unknown): never => {
  if (error instanceof OwnershipNotFoundError) {
    throw notFound(error.message);
  }
  if (error instanceof OwnershipValidationError) {
    throw badRequest(error.message);
  }
  throw error;
};

export const readSecurity = { authz: { requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.read] } };
export const manageSecurity = { authz: { requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.manage] } };
const slugParam = z.string().min(1).max(100);
const serviceParam = z.string().min(1).max(MAX_NAME_LENGTH);
const teamBody = z.object({
  name: z.string().max(MAX_NAME_LENGTH).optional(),
  aliases: z.array(z.string().max(MAX_NAME_LENGTH)).max(MAX_ALIASES).optional(),
  reached_via: z.string().max(MAX_NAME_LENGTH).optional(),
  destinations: z
    .object({
      slack_channel: z.string().max(MAX_NAME_LENGTH).optional(),
      pagerduty_routing_key: z.string().max(MAX_NAME_LENGTH).optional(),
    })
    .optional(),
  // The older routes call accepted `confirmed`.
  status: z.enum([...OWNERSHIP_STATUSES, 'confirmed']).optional(),
  source: z.string().max(100).optional(),
});

const listTeamsRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'GET /internal/nightshift/ownership/teams',
  options: { access: 'internal', summary: 'List teams and the services they own' },
  security: readSecurity,
  params: z.object({}),
  handler: async ({ request, ownershipClient }): Promise<ListTeamsResponse> => ({
    teams: (await ownershipClient.listTeams(request))
      .filter((team) => team.status !== 'dismissed')
      .map(toLegacyTeam),
  }),
});

const getTeamRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'GET /internal/nightshift/ownership/teams/{slug}',
  options: { access: 'internal', summary: 'Get a team' },
  security: readSecurity,
  params: z.object({ path: z.object({ slug: slugParam }) }),
  handler: async ({ request, params, ownershipClient }): Promise<LegacyTeam> => {
    try {
      return toLegacyTeam(await ownershipClient.getTeam(request, params.path.slug));
    } catch (error) {
      return rethrow(error);
    }
  },
});

const createTeamRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/ownership/teams',
  options: { access: 'internal', summary: 'Create a team' },
  security: manageSecurity,
  params: z.object({ body: teamBody }),
  handler: async ({ request, params, ownershipClient }): Promise<LegacyTeam> => {
    try {
      return toLegacyTeam(await ownershipClient.upsertTeam(request, undefined, params.body));
    } catch (error) {
      return rethrow(error);
    }
  },
});

const updateTeamRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'PUT /internal/nightshift/ownership/teams/{slug}',
  options: {
    access: 'internal',
    summary: 'Update a team: name, other names, where it is reached, or confirm it',
  },
  security: manageSecurity,
  params: z.object({ path: z.object({ slug: slugParam }), body: teamBody }),
  handler: async ({ request, params, ownershipClient }): Promise<LegacyTeam> => {
    try {
      return toLegacyTeam(await ownershipClient.upsertTeam(request, params.path.slug, params.body));
    } catch (error) {
      return rethrow(error);
    }
  },
});

const deleteTeamRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'DELETE /internal/nightshift/ownership/teams/{slug}',
  options: { access: 'internal', summary: 'Delete a team' },
  security: manageSecurity,
  params: z.object({ path: z.object({ slug: slugParam }) }),
  handler: async ({ request, params, ownershipClient }) => {
    try {
      await ownershipClient.deleteTeam(request, params.path.slug);
      return { acknowledged: true };
    } catch (error) {
      return rethrow(error);
    }
  },
});

const setServiceOwnerRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'PUT /internal/nightshift/ownership/services/{service}/owner',
  options: {
    access: 'internal',
    summary: 'Set the team that owns a service',
    description:
      'A confirmed owner replaces any other owner of the service. A suggested owner is added for a person to confirm.',
  },
  security: manageSecurity,
  params: z.object({
    path: z.object({ service: serviceParam }),
    body: z.object({
      team: slugParam,
      status: z.enum([...OWNERSHIP_STATUSES, 'confirmed']).optional(),
      source: z.string().max(100).optional(),
    }),
  }),
  handler: async ({ request, params, ownershipClient }): Promise<LegacyTeam> => {
    try {
      const team = await ownershipClient.setServiceOwner(
        request,
        params.path.service,
        params.body.team,
        { status: params.body.status, source: params.body.source }
      );
      return toLegacyTeam(team);
    } catch (error) {
      return rethrow(error);
    }
  },
});

const getServiceOwnerRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'GET /internal/nightshift/ownership/services/{service}/owner',
  options: { access: 'internal', summary: 'Who owns a service' },
  security: readSecurity,
  params: z.object({ path: z.object({ service: serviceParam }) }),
  handler: async ({ request, params, ownershipClient }): Promise<ServiceOwnerResponse> =>
    toLegacyOwners(await ownershipClient.ownersOf(request, params.path.service)),
});

const confirmServiceRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/ownership/teams/{slug}/services/{service}/_confirm',
  options: { access: 'internal', summary: 'Confirm that a team owns a service' },
  security: manageSecurity,
  params: z.object({ path: z.object({ slug: slugParam, service: serviceParam }) }),
  handler: async ({ request, params, ownershipClient }): Promise<LegacyTeam> => {
    try {
      const team = await ownershipClient.confirmService(
        request,
        params.path.slug,
        params.path.service
      );
      return toLegacyTeam(team);
    } catch (error) {
      return rethrow(error);
    }
  },
});

const removeServiceRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'DELETE /internal/nightshift/ownership/teams/{slug}/services/{service}',
  options: { access: 'internal', summary: 'Remove a service from a team' },
  security: manageSecurity,
  params: z.object({ path: z.object({ slug: slugParam, service: serviceParam }) }),
  handler: async ({ request, params, ownershipClient }): Promise<LegacyTeam> => {
    try {
      const team = await ownershipClient.removeService(
        request,
        params.path.slug,
        params.path.service
      );
      return toLegacyTeam(team);
    } catch (error) {
      return rethrow(error);
    }
  },
});

const importTeamsRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/ownership/_import',
  options: {
    access: 'internal',
    summary: 'Import teams and the services they own in one call',
    description:
      'Adds teams and services without changing anything a person confirmed. Used to seed ownership from PagerDuty, GitHub or a file.',
  },
  security: manageSecurity,
  params: z.object({
    body: z.object({
      teams: z
        .array(
          teamBody.extend({
            name: z.string().min(1).max(MAX_NAME_LENGTH),
            services: z.array(serviceParam).max(500).optional(),
          })
        )
        .max(500),
    }),
  }),
  handler: async ({ request, params, ownershipClient }) => {
    try {
      const result = await ownershipClient.importTeams(request, params.body.teams);
      return result;
    } catch (error) {
      return rethrow(error);
    }
  },
});

const applyRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/ownership/_apply',
  options: {
    access: 'internal',
    summary: 'Set the team of existing investigations from the ownership records',
    description:
      'Visits every investigation, records its services from its alerts and findings, and sets its team where a person has not chosen one. Used once for investigations that predate ownership, and from scripts.',
  },
  security: manageSecurity,
  params: z.object({
    body: z.object({ services: z.array(serviceParam).max(100).optional() }).optional(),
  }),
  // An empty body ("every investigation") arrives as no body at all.
  handler: async ({ request, params, reapplyOwnership }) =>
    reapplyOwnership(request, params?.body?.services),
});

const previewOwnershipPurgeRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'GET /internal/nightshift/ownership/_purge/preview',
  options: {
    access: 'internal',
    summary: 'Count the teams and services a purge would delete',
    description: 'Reads only. Used by the settings dialog that confirms the purge.',
  },
  security: { authz: { requiredPrivileges: purgePrivileges } },
  params: z.object({}),
  handler: async ({ request, ownershipClient }): Promise<OwnershipPurgeCounts> =>
    ownershipClient.countAll(request),
});

const purgeOwnershipRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/ownership/_purge',
  options: {
    access: 'internal',
    summary: 'Delete every team and service of this space',
    description:
      'Permanently deletes all ownership records of the current space: teams, services, their suggestions, evidence and who accepted what. Wiki pages, connectors and scan history are not touched. Irreversible.',
  },
  // Irreversible and space-wide, so it needs the same privileges as the knowledge purge.
  security: { authz: { requiredPrivileges: purgePrivileges } },
  params: z.object({}),
  handler: async ({ request, ownershipClient }): Promise<OwnershipPurgeCounts> =>
    ownershipClient.purge(request),
});

export const ownershipRoutes = {
  ...previewOwnershipPurgeRoute,
  ...purgeOwnershipRoute,
  ...applyRoute,
  ...importTeamsRoute,
  ...listTeamsRoute,
  ...getTeamRoute,
  ...createTeamRoute,
  ...updateTeamRoute,
  ...deleteTeamRoute,
  ...setServiceOwnerRoute,
  ...getServiceOwnerRoute,
  ...confirmServiceRoute,
  ...removeServiceRoute,
};
