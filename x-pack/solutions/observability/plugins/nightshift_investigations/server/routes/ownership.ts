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
  type ListTeamsResponse,
  type ServiceOwnerResponse,
  type Team,
} from '../../common/ownership';
import { OwnershipNotFoundError, OwnershipValidationError } from '../ownership/ownership_client';
import { createNightshiftInvestigationsServerRoute } from './create_server_route';

const rethrow = (error: unknown): never => {
  if (error instanceof OwnershipNotFoundError) {
    throw notFound(error.message);
  }
  if (error instanceof OwnershipValidationError) {
    throw badRequest(error.message);
  }
  throw error;
};

const read = { authz: { requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.read] } };
const manage = { authz: { requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.manage] } };
const slugParam = z.string().min(1).max(100);
const serviceParam = z.string().min(1).max(MAX_NAME_LENGTH);
const teamBody = z.object({
  name: z.string().max(MAX_NAME_LENGTH).optional(),
  aliases: z.array(z.string().max(MAX_NAME_LENGTH)).max(MAX_ALIASES).optional(),
  reached_via: z.string().max(MAX_NAME_LENGTH).optional(),
  status: z.enum(OWNERSHIP_STATUSES).optional(),
  source: z.string().max(100).optional(),
});

const listTeamsRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'GET /internal/nightshift/ownership/teams',
  options: { access: 'internal', summary: 'List teams and the services they own' },
  security: read,
  params: z.object({}),
  handler: async ({ request, ownershipClient }): Promise<ListTeamsResponse> => ({
    teams: await ownershipClient.listTeams(request),
  }),
});

const getTeamRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'GET /internal/nightshift/ownership/teams/{slug}',
  options: { access: 'internal', summary: 'Get a team' },
  security: read,
  params: z.object({ path: z.object({ slug: slugParam }) }),
  handler: async ({ request, params, ownershipClient }): Promise<Team> => {
    try {
      return await ownershipClient.getTeam(request, params.path.slug);
    } catch (error) {
      return rethrow(error);
    }
  },
});

const createTeamRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/ownership/teams',
  options: { access: 'internal', summary: 'Create a team' },
  security: manage,
  params: z.object({ body: teamBody }),
  handler: async ({ request, params, ownershipClient }): Promise<Team> => {
    try {
      return await ownershipClient.upsertTeam(request, undefined, params.body);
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
  security: manage,
  params: z.object({ path: z.object({ slug: slugParam }), body: teamBody }),
  handler: async ({ request, params, ownershipClient }): Promise<Team> => {
    try {
      return await ownershipClient.upsertTeam(request, params.path.slug, params.body);
    } catch (error) {
      return rethrow(error);
    }
  },
});

const deleteTeamRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'DELETE /internal/nightshift/ownership/teams/{slug}',
  options: { access: 'internal', summary: 'Delete a team' },
  security: manage,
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
  security: manage,
  params: z.object({
    path: z.object({ service: serviceParam }),
    body: z.object({
      team: slugParam,
      status: z.enum(OWNERSHIP_STATUSES).optional(),
      source: z.string().max(100).optional(),
    }),
  }),
  handler: async ({ request, params, ownershipClient }): Promise<Team> => {
    try {
      return await ownershipClient.setServiceOwner(request, params.path.service, params.body.team, {
        status: params.body.status,
        source: params.body.source,
      });
    } catch (error) {
      return rethrow(error);
    }
  },
});

const getServiceOwnerRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'GET /internal/nightshift/ownership/services/{service}/owner',
  options: { access: 'internal', summary: 'Who owns a service' },
  security: read,
  params: z.object({ path: z.object({ service: serviceParam }) }),
  handler: async ({ request, params, ownershipClient }): Promise<ServiceOwnerResponse> =>
    ownershipClient.ownersOf(request, params.path.service),
});

const confirmServiceRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/ownership/teams/{slug}/services/{service}/_confirm',
  options: { access: 'internal', summary: 'Confirm that a team owns a service' },
  security: manage,
  params: z.object({ path: z.object({ slug: slugParam, service: serviceParam }) }),
  handler: async ({ request, params, ownershipClient }): Promise<Team> => {
    try {
      return await ownershipClient.confirmService(request, params.path.slug, params.path.service);
    } catch (error) {
      return rethrow(error);
    }
  },
});

const removeServiceRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'DELETE /internal/nightshift/ownership/teams/{slug}/services/{service}',
  options: { access: 'internal', summary: 'Remove a service from a team' },
  security: manage,
  params: z.object({ path: z.object({ slug: slugParam, service: serviceParam }) }),
  handler: async ({ request, params, ownershipClient }): Promise<Team> => {
    try {
      return await ownershipClient.removeService(request, params.path.slug, params.path.service);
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
  security: manage,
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
      return await ownershipClient.importTeams(request, params.body.teams);
    } catch (error) {
      return rethrow(error);
    }
  },
});

export const ownershipRoutes = {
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
