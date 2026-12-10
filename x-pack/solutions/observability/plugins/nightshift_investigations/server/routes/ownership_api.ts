/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import {
  MAX_ALIASES,
  MAX_NAME_LENGTH,
  MAX_SUMMARY_LENGTH,
  SERVICE_KINDS,
  isAccepted,
  type ServiceRecord,
  type Team,
  type WeaveCounts,
} from '../../common/ownership';
import type { SameAsResult } from '../weave/weave';
import type { ObservationResult } from '../ownership/observe';
import { mergeSeenInData, unmatchedSeenServiceInputs } from '../ownership/seen_in_data';
import { onOwnerAccepted } from '../ownership/investigation_routing';
import { getWikiLinks } from '../ownership/wiki_links';
import { aboutFor, serviceAbout, teamAbout } from '../ownership/about';
import { toWikiPageId } from '../wiki/page_store';
import { createNightshiftInvestigationsServerRoute } from './create_server_route';
import type { NightshiftInvestigationsRouteHandlerResources } from './types';
import { manageSecurity, readSecurity, rethrow } from './ownership';

/**
 * One set of routes for teams and services, for the pages, scripts and GitOps alike. A write is
 * accepted straight away (it needs Nightshift "All"); imports and agents post observations, which
 * only ever create suggestions (they need Nightshift "Read" and are never accepted by themselves).
 */

const idParam = lazySchema(() => z.string().min(1).max(200));
const text = lazySchema(() => z.string().max(MAX_NAME_LENGTH));
const status = lazySchema(() => z.enum(['suggested', 'accepted', 'dismissed']));

const teamWrite = lazySchema(() =>
  z.object({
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
  })
);

const serviceWrite = lazySchema(() =>
  z.object({
    kind: z.enum(SERVICE_KINDS).optional(),
    telemetry_names: z.array(text).max(50).optional(),
    /** The owning team's id. */
    team: idParam.optional(),
    status: status.optional(),
    source: z.string().max(100).optional(),
  })
);

const acceptBody = lazySchema(() =>
  z.object({
    suggestion_id: z.string().max(100).optional(),
    team: idParam.optional(),
  })
);

type WikiResources = Pick<
  NightshiftInvestigationsRouteHandlerResources,
  'request' | 'isWikiEnabled' | 'getWikiPageStore' | 'ownershipClient' | 'getSpaceId'
>;

const wikiStoreOf = ({
  request,
  isWikiEnabled,
  getWikiPageStore,
}: Pick<WikiResources, 'request' | 'isWikiEnabled' | 'getWikiPageStore'>) =>
  isWikiEnabled() ? getWikiPageStore(request) : undefined;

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
  params: lazySchema(() => z.object({ query: z.object({ status: status.optional() }).optional() })),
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
  params: lazySchema(() => z.object({ body: teamWrite })),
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
  params: lazySchema(() => z.object({ path: z.object({ id: idParam }) })),
  handler: async (resources): Promise<Team> => {
    const { request, params, ownershipClient } = resources;
    try {
      const team = await ownershipClient.getTeam(request, params.path.id);
      const links = await loadWikiLinks(resources);
      return {
        ...team,
        ...links?.teams.get(team.slug),
        wiki_page_id: toWikiPageId('team', team.slug),
        about: await aboutFor({
          store: wikiStoreOf(resources),
          entityType: 'team',
          slug: team.slug,
          title: team.name,
          learnedIn: team.learned_in,
          source: team.source,
          seed: teamAbout(team),
        }),
      };
    } catch (error) {
      return rethrow(error);
    }
  },
});

export const patchTeam = createNightshiftInvestigationsServerRoute({
  endpoint: 'PATCH /internal/ownership/teams/{id}',
  options: { access: 'internal', summary: 'Change the fields of a team' },
  security: manageSecurity,
  params: lazySchema(() => z.object({ path: z.object({ id: idParam }), body: teamWrite })),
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
  params: lazySchema(() =>
    z.object({ path: z.object({ id: idParam }), body: acceptBody.optional() })
  ),
  handler: async ({ request, params, ownershipClient }): Promise<Team> => {
    try {
      const team = await ownershipClient.acceptTeam(request, params.path.id, {
        suggestionId: params.body?.suggestion_id,
      });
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
  params: lazySchema(() =>
    z.object({
      path: z.object({ id: idParam }),
      body: z.object({ suggestion_id: z.string().max(100).optional() }).optional(),
    })
  ),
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
      'Each service also says if its name is in service.name in the data (seen_in_data). A name only the data shows is recorded as a service (no owner needed) the first time it is listed.',
  },
  security: readSecurity,
  params: lazySchema(() =>
    z.object({
      query: z
        .object({
          status: status.optional(),
          team: idParam.optional(),
          // `false` skips the search of the data, for callers that only need the records.
          seen_in_data: z.enum(['true', 'false']).optional(),
        })
        .optional(),
    })
  ),
  handler: async (resources): Promise<{ services: ServiceRecord[] }> => {
    const { request, params, ownershipClient, getSeenServices } = resources;
    const status = params?.query?.status;
    const team = params?.query?.team;
    const filtered = Boolean(status || team);
    const records = ownershipClient.listServices(request, { status, team });
    if (params?.query?.seen_in_data === 'false') {
      return { services: await records };
    }
    const [listed, observed] = await Promise.all([records, getSeenServices(request)]);
    // A service seen in the data is a record, owner or not. Compare with the unfiltered list so a
    // filter never makes a known name look new.
    const all = filtered ? await ownershipClient.listServices(request) : listed;
    const created = unmatchedSeenServiceInputs(all, observed);
    if (created.length === 0) {
      return { services: mergeSeenInData(listed, observed) };
    }
    await ownershipClient.observeMany(request, created);
    const refreshed = await ownershipClient.listServices(request, { status, team });
    return { services: mergeSeenInData(refreshed, observed) };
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
  params: lazySchema(() => z.object({ body: serviceWrite.extend({ name: text.min(1) }) })),
  handler: async ({ request, params, ownershipClient }): Promise<ServiceRecord> => {
    try {
      const service = await ownershipClient.createService(request, {
        ...toServiceInput(params.body),
        name: params.body.name,
      });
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
  params: lazySchema(() => z.object({ path: z.object({ id: idParam }) })),
  handler: async (resources): Promise<ServiceRecord> => {
    const { request, params, ownershipClient } = resources;
    try {
      const service = await ownershipClient.getService(request, params.path.id);
      const links = await loadWikiLinks(resources);
      return {
        ...service,
        ...links?.services.get(service.name),
        wiki_page_id: toWikiPageId('service', service.name),
        about: await aboutFor({
          store: wikiStoreOf(resources),
          entityType: 'service',
          slug: service.name,
          title: service.name,
          learnedIn: service.learned_in,
          source: service.source,
          seed: serviceAbout(service),
        }),
      };
    } catch (error) {
      return rethrow(error);
    }
  },
});

export const patchService = createNightshiftInvestigationsServerRoute({
  endpoint: 'PATCH /internal/ownership/services/{id}',
  options: { access: 'internal', summary: 'Change a service: its kind, telemetry names or owner' },
  security: manageSecurity,
  params: lazySchema(() => z.object({ path: z.object({ id: idParam }), body: serviceWrite })),
  handler: async ({ request, params, ownershipClient }): Promise<ServiceRecord> => {
    try {
      const service = await ownershipClient.patchService(
        request,
        params.path.id,
        toServiceInput(params.body)
      );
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
  params: lazySchema(() =>
    z.object({ path: z.object({ id: idParam }), body: acceptBody.optional() })
  ),
  handler: async ({
    request,
    params,
    ownershipClient,
    reapplyOwnership,
    logger,
  }): Promise<ServiceRecord> => {
    try {
      const service = await ownershipClient.acceptService(request, params.path.id, {
        team: params.body?.team,
        suggestionId: params.body?.suggestion_id,
      });
      // The investigations that concern this service pick up the owner just accepted.
      if (service.owner?.status === 'accepted') {
        await onOwnerAccepted({
          reapply: reapplyOwnership,
          request,
          service: service.name,
          team: service.owner.team,
          logger,
        });
      }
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
  params: lazySchema(() =>
    z.object({
      path: z.object({ id: idParam }),
      body: z
        .object({ team: idParam.optional(), suggestion_id: z.string().max(100).optional() })
        .optional(),
    })
  ),
  handler: async ({ request, params, ownershipClient }): Promise<ServiceRecord> => {
    try {
      const service = await ownershipClient.dismissService(request, params.path.id, {
        team: params.body?.team,
        suggestionId: params.body?.suggestion_id,
      });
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
  params: lazySchema(() =>
    z.object({
      body: z.object({
        entity: z.enum(['team', 'service']),
        name: z.string().min(1).max(MAX_NAME_LENGTH),
        field: z.string().max(50).optional(),
        value: z.string().max(MAX_NAME_LENGTH).optional(),
        source: z.string().min(1).max(100),
        evidence: z.string().max(500).optional(),
        // Not an enum: an id we do not know is dropped and the page works it out from the link.
        evidence_source: z.string().max(50).optional(),
        url: z.string().max(500).optional(),
        summary: z.string().max(MAX_SUMMARY_LENGTH).optional(),
      }),
    })
  ),
  handler: async ({ request, params, ownershipClient }): Promise<ObservationResult> => {
    try {
      const result = await ownershipClient.observe(request, params.body);
      return result;
    } catch (error) {
      return rethrow(error);
    }
  },
});

const sameAsKind = lazySchema(() => z.enum(['teams', 'services']));
const sameAsPath = lazySchema(() => z.object({ kind: sameAsKind, id: idParam, other_id: idParam }));

export const weaveOwnership = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/ownership/_weave',
  options: {
    access: 'internal',
    summary: 'Link the same team or service found by different sources',
    description:
      'Runs the weave that also runs after every scan: records whose names match after normalising (case, separators, org prefix, prod/staging markers) become one, keeping every observation and why; names that nearly match become "Same as?" suggestions; owners and contacts of linked records are suggested where missing. Accepted records are never merged away. Running it again changes nothing. Returns the counts.',
  },
  security: manageSecurity,
  params: lazySchema(() => z.object({})),
  handler: async ({ request, ownershipClient, getSeenServices }): Promise<WeaveCounts> => {
    let observedNames: string[] | undefined;
    try {
      observedNames = (await getSeenServices(request)).map(({ name }) => name);
    } catch {
      // The data's names are extra: the records are woven without them.
    }
    try {
      return await ownershipClient.weave(request, observedNames ? { observedNames } : {});
    } catch (error) {
      return rethrow(error);
    }
  },
});

export const acceptSameAs = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/ownership/{kind}/{id}/_same_as/{other_id}/_accept',
  options: {
    access: 'internal',
    summary: 'Accept that two teams or services are the same',
    description:
      "The two become one record: an accepted one is kept, otherwise {id}. The other is linked into it with its observations, names and owners, and who accepted it and when is kept on the record. For a name only seen in the data, it becomes one of the service's telemetry names.",
  },
  security: manageSecurity,
  params: lazySchema(() => z.object({ path: sameAsPath })),
  handler: async ({ request, params, ownershipClient }): Promise<SameAsResult> => {
    try {
      const { kind, id, other_id: otherId } = params.path;
      return await ownershipClient.acceptSameAs(request, kind, id, otherId);
    } catch (error) {
      return rethrow(error);
    }
  },
});

export const dismissSameAs = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/ownership/{kind}/{id}/_same_as/{other_id}/_dismiss',
  options: {
    access: 'internal',
    summary: 'Say two teams or services are not the same',
    description: 'Drops the "Same as?" suggestion; the pair is never suggested again.',
  },
  security: manageSecurity,
  params: lazySchema(() => z.object({ path: sameAsPath })),
  handler: async ({ request, params, ownershipClient }): Promise<{ dismissed: true }> => {
    try {
      const { kind, id, other_id: otherId } = params.path;
      await ownershipClient.dismissSameAs(request, kind, id, otherId);
      return { dismissed: true };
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
  ...weaveOwnership,
  ...acceptSameAs,
  ...dismissSameAs,
};
