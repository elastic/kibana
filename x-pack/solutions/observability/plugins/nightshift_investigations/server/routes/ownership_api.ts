/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import {
  MAX_ALIASES,
  MAX_NAME_LENGTH,
  MAX_SUMMARY_LENGTH,
  SERVICE_KINDS,
  isAccepted,
  type ServiceRecord,
  type Team,
} from '../../common/ownership';
import type { ObservationResult } from '../ownership/observe';
import { mergeSeenInData } from '../ownership/seen_in_data';
import { getWikiLinks } from '../ownership/wiki_links';
import { createNightshiftInvestigationsServerRoute } from './create_server_route';
import type { NightshiftInvestigationsRouteHandlerResources } from './types';
import { manageSecurity, readSecurity, reapply, rethrow } from './ownership';

/**
 * One set of routes for teams and services, for the pages, scripts and GitOps alike. A write is
 * accepted straight away (it needs Nightshift "All"); imports and agents post observations, which
 * only ever create suggestions (they need Nightshift "Read" and are never accepted by themselves).
 */

const idParam = z.string().min(1).max(200);
const text = z.string().max(MAX_NAME_LENGTH);
const status = z.enum(['suggested', 'accepted', 'dismissed']);

const teamWrite = z.object({
  name: text.optional(),
  aliases: z.array(text).max(MAX_ALIASES).optional(),
  reached_via: text.optional(),
  destinations: z
    .object({ slack_channel: text.optional(), pagerduty_routing_key: text.optional() })
    .optional(),
  slack_channel: text.optional(),
  email: text.optional(),
  pagerduty: text.optional(),
  fallback_team: text.optional(),
  status: status.optional(),
  source: z.string().max(100).optional(),
});

const serviceWrite = z.object({
  kind: z.enum(SERVICE_KINDS).optional(),
  telemetry_names: z.array(text).max(50).optional(),
  /** The owning team's id. */
  team: idParam.optional(),
  status: status.optional(),
  source: z.string().max(100).optional(),
});

const acceptBody = z.object({
  suggestion_id: z.string().max(100).optional(),
  team: idParam.optional(),
});

type WikiResources = Pick<
  NightshiftInvestigationsRouteHandlerResources,
  'request' | 'isWikiEnabled' | 'getWikiPageStore' | 'ownershipClient' | 'getSpaceId'
>;

/**
 * Wiki entry counts and evidence for one record (the flyouts). They are extra: no wiki, or a failed
 * read, means none. The lists do not carry them, so they never read the wiki.
 */
const loadWikiLinks = async ({
  request,
  isWikiEnabled,
  getWikiPageStore,
  ownershipClient,
  getSpaceId,
}: WikiResources) => {
  try {
    if (!isWikiEnabled()) {
      return undefined;
    }
    const [{ pages }, teams, services] = await Promise.all([
      getWikiPageStore(request).list(),
      ownershipClient.listTeams(request),
      ownershipClient.listServices(request),
    ]);
    return getWikiLinks(getSpaceId(request), pages, { teams, services });
  } catch {
    return undefined;
  }
};

export const listTeams = createNightshiftInvestigationsServerRoute({
  endpoint: 'GET /internal/ownership/teams',
  options: { access: 'internal', summary: 'List teams' },
  security: readSecurity,
  params: z.object({ query: z.object({ status: status.optional() }).optional() }),
  handler: async (resources): Promise<{ teams: Team[] }> => {
    const { request, params, ownershipClient } = resources;
    const wanted = params?.query?.status;
    const teams = await ownershipClient.listTeams(request);
    return {
      teams: teams.filter((team) =>
        wanted ? (wanted === 'accepted' ? isAccepted(team.status) : team.status === wanted) : true
      ),
    };
  },
});

export const createTeam = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/ownership/teams',
  options: { access: 'internal', summary: 'Create a team (accepted unless a status is given)' },
  security: manageSecurity,
  params: z.object({ body: teamWrite }),
  handler: async ({ request, params, ownershipClient }): Promise<Team> => {
    try {
      return await ownershipClient.upsertTeam(request, undefined, params.body);
    } catch (error) {
      return rethrow(error);
    }
  },
});

export const getTeam = createNightshiftInvestigationsServerRoute({
  endpoint: 'GET /internal/ownership/teams/{id}',
  options: { access: 'internal', summary: 'Get a team' },
  security: readSecurity,
  params: z.object({ path: z.object({ id: idParam }) }),
  handler: async (resources): Promise<Team> => {
    const { request, params, ownershipClient } = resources;
    try {
      const team = await ownershipClient.getTeam(request, params.path.id);
      const links = await loadWikiLinks(resources);
      return { ...team, ...links?.teams.get(team.slug) };
    } catch (error) {
      return rethrow(error);
    }
  },
});

export const patchTeam = createNightshiftInvestigationsServerRoute({
  endpoint: 'PATCH /internal/ownership/teams/{id}',
  options: { access: 'internal', summary: 'Change the fields of a team' },
  security: manageSecurity,
  params: z.object({ path: z.object({ id: idParam }), body: teamWrite }),
  handler: async ({ request, params, ownershipClient }): Promise<Team> => {
    try {
      return await ownershipClient.upsertTeam(request, params.path.id, params.body);
    } catch (error) {
      return rethrow(error);
    }
  },
});

export const acceptTeam = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/ownership/teams/{id}/_accept',
  options: {
    access: 'internal',
    summary: 'Accept a suggested team, or one suggested field of it with suggestion_id',
  },
  security: manageSecurity,
  params: z.object({ path: z.object({ id: idParam }), body: acceptBody.optional() }),
  handler: async ({ request, params, ownershipClient, reapplyOwnership }): Promise<Team> => {
    try {
      const team = await ownershipClient.acceptTeam(request, params.path.id, {
        suggestionId: params.body?.suggestion_id,
      });
      await reapply(
        reapplyOwnership,
        request,
        team.services.map(({ name }) => name)
      );
      return team;
    } catch (error) {
      return rethrow(error);
    }
  },
});

export const dismissTeam = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/ownership/teams/{id}/_dismiss',
  options: {
    access: 'internal',
    summary: 'Dismiss a suggested team, or keep the current value of a field with suggestion_id',
  },
  security: manageSecurity,
  params: z.object({
    path: z.object({ id: idParam }),
    body: z.object({ suggestion_id: z.string().max(100).optional() }).optional(),
  }),
  handler: async ({ request, params, ownershipClient }): Promise<Team> => {
    try {
      return await ownershipClient.dismissTeam(request, params.path.id, {
        suggestionId: params.body?.suggestion_id,
      });
    } catch (error) {
      return rethrow(error);
    }
  },
});

export const listServices = createNightshiftInvestigationsServerRoute({
  endpoint: 'GET /internal/ownership/services',
  options: {
    access: 'internal',
    summary: 'List services',
    description:
      'Each service also says if its name is in service.name in the data (seen_in_data), and names in the data with no record come back as rows with no_record.',
  },
  security: readSecurity,
  params: z.object({
    query: z.object({ status: status.optional(), team: idParam.optional() }).optional(),
  }),
  handler: async (resources): Promise<{ services: ServiceRecord[] }> => {
    const { request, params, ownershipClient, getSeenServices } = resources;
    const status = params?.query?.status;
    const team = params?.query?.team;
    const [records, observed] = await Promise.all([
      ownershipClient.listServices(request, { status, team }),
      getSeenServices(request),
    ]);
    // A filtered list asked about records, so names with no record would not belong in it.
    return {
      services: mergeSeenInData(records, observed).filter(
        (service) => !(status || team) || !service.no_record
      ),
    };
  },
});

const toServiceInput = (body: z.infer<typeof serviceWrite>) => ({
  kind: body.kind,
  telemetry_names: body.telemetry_names,
  team: body.team,
  status: body.status,
  source: body.source,
});

export const createService = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/ownership/services',
  options: { access: 'internal', summary: 'Create a service (accepted unless a status is given)' },
  security: manageSecurity,
  params: z.object({ body: serviceWrite.extend({ name: text.min(1) }) }),
  handler: async ({
    request,
    params,
    ownershipClient,
    reapplyOwnership,
  }): Promise<ServiceRecord> => {
    try {
      const service = await ownershipClient.createService(request, {
        ...toServiceInput(params.body),
        name: params.body.name,
      });
      await reapply(reapplyOwnership, request, [service.name]);
      return service;
    } catch (error) {
      return rethrow(error);
    }
  },
});

export const getService = createNightshiftInvestigationsServerRoute({
  endpoint: 'GET /internal/ownership/services/{id}',
  options: { access: 'internal', summary: 'Get a service' },
  security: readSecurity,
  params: z.object({ path: z.object({ id: idParam }) }),
  handler: async (resources): Promise<ServiceRecord> => {
    const { request, params, ownershipClient } = resources;
    try {
      const service = await ownershipClient.getService(request, params.path.id);
      const links = await loadWikiLinks(resources);
      return { ...service, ...links?.services.get(service.name) };
    } catch (error) {
      return rethrow(error);
    }
  },
});

export const patchService = createNightshiftInvestigationsServerRoute({
  endpoint: 'PATCH /internal/ownership/services/{id}',
  options: { access: 'internal', summary: 'Change a service: its kind, telemetry names or owner' },
  security: manageSecurity,
  params: z.object({ path: z.object({ id: idParam }), body: serviceWrite }),
  handler: async ({
    request,
    params,
    ownershipClient,
    reapplyOwnership,
  }): Promise<ServiceRecord> => {
    try {
      const service = await ownershipClient.patchService(
        request,
        params.path.id,
        toServiceInput(params.body)
      );
      await reapply(reapplyOwnership, request, [service.name]);
      return service;
    } catch (error) {
      return rethrow(error);
    }
  },
});

export const acceptService = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/ownership/services/{id}/_accept',
  options: {
    access: 'internal',
    summary: 'Accept a suggested owner of a service, or a suggested field with suggestion_id',
  },
  security: manageSecurity,
  params: z.object({ path: z.object({ id: idParam }), body: acceptBody.optional() }),
  handler: async ({
    request,
    params,
    ownershipClient,
    reapplyOwnership,
  }): Promise<ServiceRecord> => {
    try {
      const service = await ownershipClient.acceptService(request, params.path.id, {
        team: params.body?.team,
        suggestionId: params.body?.suggestion_id,
      });
      await reapply(reapplyOwnership, request, [service.name]);
      return service;
    } catch (error) {
      return rethrow(error);
    }
  },
});

export const dismissService = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/ownership/services/{id}/_dismiss',
  options: {
    access: 'internal',
    summary: 'Dismiss a suggested owner of a service ("not ours"), or keep a field as it is',
  },
  security: manageSecurity,
  params: z.object({
    path: z.object({ id: idParam }),
    body: z
      .object({ team: idParam.optional(), suggestion_id: z.string().max(100).optional() })
      .optional(),
  }),
  handler: async ({
    request,
    params,
    ownershipClient,
    reapplyOwnership,
  }): Promise<ServiceRecord> => {
    try {
      const service = await ownershipClient.dismissService(request, params.path.id, {
        team: params.body?.team,
        suggestionId: params.body?.suggestion_id,
      });
      await reapply(reapplyOwnership, request, [service.name]);
      return service;
    } catch (error) {
      return rethrow(error);
    }
  },
});

export const postObservation = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/ownership/observations',
  options: {
    access: 'internal',
    summary: 'Report what was seen about a team or service',
    description:
      'For agents and scripts. Creates a suggestion, or an observation that keeps a field fresh. It never changes an accepted value.',
  },
  security: readSecurity,
  params: z.object({
    body: z.object({
      entity: z.enum(['team', 'service']),
      name: z.string().min(1).max(MAX_NAME_LENGTH),
      field: z.string().max(50).optional(),
      value: z.string().max(MAX_NAME_LENGTH).optional(),
      source: z.string().min(1).max(100),
      evidence: z.string().max(500).optional(),
      // Not an enum: an id we do not know is dropped and the page works it out from the link.
      evidence_source: z.string().max(50).optional(),
      summary: z.string().max(MAX_SUMMARY_LENGTH).optional(),
    }),
  }),
  handler: async ({
    request,
    params,
    ownershipClient,
    reapplyOwnership,
  }): Promise<ObservationResult> => {
    try {
      const result = await ownershipClient.observe(request, params.body);
      if (params.body.entity === 'service' && params.body.field === 'owner') {
        await reapply(reapplyOwnership, request, [params.body.name]);
      }
      return result;
    } catch (error) {
      return rethrow(error);
    }
  },
});

export const ownershipApiRoutes = {
  ...listTeams,
  ...createTeam,
  ...getTeam,
  ...patchTeam,
  ...acceptTeam,
  ...dismissTeam,
  ...listServices,
  ...createService,
  ...getService,
  ...patchService,
  ...acceptService,
  ...dismissService,
  ...postObservation,
};
