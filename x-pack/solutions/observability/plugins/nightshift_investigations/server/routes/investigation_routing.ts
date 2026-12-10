/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { notFound } from '@hapi/boom';
import { z, lazySchema } from '@kbn/zod/v4';
import type { InvestigationRoutingView } from '@kbn/agentic-investigations-plugin/common';
import { MAX_NAME_LENGTH } from '../../common/ownership';
import {
  decideHandover,
  getRoutingView,
  onOwnerAccepted,
  setAffectedTeams,
  setInvestigationServices,
  setResponsibleTeam,
  type RoutingDeps,
} from '../ownership/investigation_routing';
import { createNightshiftInvestigationsServerRoute } from './create_server_route';
import { manageSecurity, readSecurity, rethrow } from './ownership';

/**
 * Who an investigation goes to: the responsible and affected teams, the state of the alerted-on
 * service's owner, and a person's answers (confirm the owner, choose a team, accept a hand-off).
 */

const idParam = lazySchema(() => z.object({ id: z.string().min(1).max(256) }));

const withDeps = async (
  getRoutingDeps: (request: never) => Promise<RoutingDeps | undefined>,
  request: unknown
): Promise<RoutingDeps> => {
  const deps = await getRoutingDeps(request as never);
  if (!deps) {
    throw notFound('Investigations are not available.');
  }
  return deps;
};

export const getInvestigationRoutingRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'GET /internal/nightshift/investigations/{id}/routing',
  options: { access: 'internal', summary: 'Who an investigation goes to, and why' },
  security: readSecurity,
  params: lazySchema(() => z.object({ path: idParam })),
  handler: async ({ request, params, getRoutingDeps }): Promise<InvestigationRoutingView> => {
    try {
      return await getRoutingView(await withDeps(getRoutingDeps, request), params.path.id);
    } catch (error) {
      return rethrow(error);
    }
  },
});

export const setResponsibleTeamRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/investigations/{id}/_responsible',
  options: {
    access: 'internal',
    summary: 'Make a team responsible for an investigation, or add or remove responsible teams',
    description:
      'team makes it the only responsible team; add and remove change the list and keep the others. With confirm_link, also confirms that the team owns the service (and so the team and the service). The other open investigations of that service are routed again.',
  },
  security: manageSecurity,
  params: lazySchema(() =>
    z.object({
      path: idParam,
      body: z.object({
        team: z.string().min(1).max(200).optional(),
        add: z.array(z.string().min(1).max(200)).max(50).optional(),
        remove: z.array(z.string().min(1).max(200)).max(50).optional(),
        service: z.string().min(1).max(MAX_NAME_LENGTH).optional(),
        confirm_link: z.boolean().optional(),
      }),
    })
  ),
  handler: async ({ request, params, getRoutingDeps, reapplyOwnership, logger }) => {
    try {
      await setResponsibleTeam(await withDeps(getRoutingDeps, request), params.path.id, {
        team: params.body.team,
        add: params.body.add,
        remove: params.body.remove,
        service: params.body.service,
        confirmLink: params.body.confirm_link,
      });
      if (params.body.confirm_link && params.body.service) {
        await onOwnerAccepted({
          reapply: reapplyOwnership,
          request,
          service: params.body.service,
          logger,
        });
      }
      return { acknowledged: true };
    } catch (error) {
      return rethrow(error);
    }
  },
});

export const decideHandoverRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/investigations/{id}/_handover',
  options: {
    access: 'internal',
    summary: 'Accept or decline the hand-off to the team that owns the cause',
  },
  security: manageSecurity,
  params: lazySchema(() => z.object({ path: idParam, body: z.object({ accept: z.boolean() }) })),
  handler: async ({ request, params, getRoutingDeps }) => {
    try {
      await decideHandover(
        await withDeps(getRoutingDeps, request),
        params.path.id,
        params.body.accept
      );
      return { acknowledged: true };
    } catch (error) {
      return rethrow(error);
    }
  },
});

const teamSlug = lazySchema(() => z.string().min(1).max(200));

export const setAffectedTeamsRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/investigations/{id}/_affected',
  options: {
    access: 'internal',
    summary: 'Add or remove the teams an investigation affects',
    description:
      'Impacted teams are told for their information and never route the investigation. A removed team is not added back by the findings.',
  },
  security: manageSecurity,
  params: lazySchema(() =>
    z.object({
      path: idParam,
      body: z
        .object({
          add: z.array(teamSlug).max(50).optional(),
          remove: z.array(teamSlug).max(50).optional(),
        })
        .refine(({ add, remove }) => (add?.length ?? 0) + (remove?.length ?? 0) > 0, {
          message: 'Say which teams to add or remove.',
        }),
    })
  ),
  handler: async ({ request, params, getRoutingDeps }) => {
    try {
      await setAffectedTeams(await withDeps(getRoutingDeps, request), params.path.id, {
        add: params.body.add,
        remove: params.body.remove,
      });
      return { acknowledged: true };
    } catch (error) {
      return rethrow(error);
    }
  },
});

const serviceName = lazySchema(() => z.string().min(1).max(MAX_NAME_LENGTH));

export const setInvestigationServicesRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/investigations/{id}/_services',
  options: {
    access: 'internal',
    summary: 'Set the causal and the impacted services of an investigation',
    description:
      'Neither list routes: nothing here changes who the investigation goes to. A causal service owned by another team offers a hand-off for a person to accept.',
  },
  security: manageSecurity,
  params: lazySchema(() =>
    z.object({
      path: idParam,
      body: z.object({
        causal: z.array(serviceName).max(50),
        impacted: z.array(serviceName).max(50),
      }),
    })
  ),
  handler: async ({ request, params, getRoutingDeps }) => {
    try {
      await setInvestigationServices(await withDeps(getRoutingDeps, request), params.path.id, {
        causal: params.body.causal,
        impacted: params.body.impacted,
      });
      return { acknowledged: true };
    } catch (error) {
      return rethrow(error);
    }
  },
});

export const investigationRoutingRoutes = {
  ...getInvestigationRoutingRoute,
  ...setResponsibleTeamRoute,
  ...decideHandoverRoute,
  ...setAffectedTeamsRoute,
  ...setInvestigationServicesRoute,
};
