/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { teamSlug, type Team } from '../../common/ownership';
import type { OwnershipClient } from '../ownership/ownership_client';
import type { WikiEvidence } from '../../common/wiki';
import { toWikiPageId, type WikiPageStore } from '../wiki/page_store';
import {
  planPostmortemPage,
  planServicePage,
  planTeams,
  ROOTLY_TEAMS_URL,
  serviceNamesFor,
  teamNamesFor,
  type PlannedPage,
} from './map_rootly';
import { type RootlyClient, type RootlyResource } from './rootly_client';

export const DEFAULT_MAX_INCIDENTS = 100;
export const DEFAULT_SINCE_DAYS = 365;
export const DEFAULT_MAX_SERVICES = 150;
const LOOKUP_CONCURRENCY = 5;

export interface RootlyImportOptions {
  /** Id of the Rootly HTTP connector; it is also what each written page records as its source. */
  connectorId: string;
  /** Display name of that connector, stamped on ownership observations. */
  connectorName?: string;
  maxIncidents?: number;
  sinceDays?: number;
  maxServices?: number;
  /**
   * Also write a page for each of the most recent incidents (up to `maxIncidents` inside
   * `sinceDays`), whether or not it has a retrospective. The first scan of a source turns it on.
   */
  recentIncidents?: boolean;
  /** Called after each step with what has been found so far. */
  onProgress?: (counts: { teams: number; services: number; incidents: number }) => void;
  /** Stops reading further when set. */
  signal?: AbortSignal;
}

export interface RootlyImportSummary {
  teams_read: number;
  services_read: number;
  /** Recent incidents found (with `recentIncidents`). */
  incidents_found: number;
  /** The incident limit was reached, so older ones were not read. */
  truncated: boolean;
  teams_created: number;
  teams_updated: number;
  services_linked: number;
  /** Existing team pages that gained Rootly as a source with a link to it. */
  team_pages_updated: number;
  pages_created: number;
  pages_updated: number;
  pages_skipped: number;
  errors: number;
}

const aliasTarget = (alias: string) => alias.replace(/^[^:]+:\s*/, '');

/** Maps every slug a team answers to (its own and its aliases', e.g. "PagerDuty: Opex Team") to it. */
const knownTeams = (teams: Team[]): Map<string, Team> => {
  const bySlug = new Map<string, Team>();
  for (const team of teams) {
    for (const key of [team.slug, ...team.aliases.map((alias) => teamSlug(aliasTarget(alias)))]) {
      if (key && !bySlug.has(key)) {
        bySlug.set(key, team);
      }
    }
  }
  return bySlug;
};

const mapWithConcurrency = async <T, R>(
  items: T[],
  limit: number,
  run: (item: T) => Promise<R>
): Promise<R[]> => {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await run(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
};

const describeError = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const importFromRootly = async ({
  client,
  ownership,
  getWikiStore,
  request,
  options,
  logger,
}: {
  client: RootlyClient;
  ownership: OwnershipClient;
  getWikiStore: () => WikiPageStore;
  request: KibanaRequest;
  options: RootlyImportOptions;
  logger: Logger;
}): Promise<RootlyImportSummary> => {
  const {
    connectorId,
    connectorName,
    maxIncidents = DEFAULT_MAX_INCIDENTS,
    sinceDays = DEFAULT_SINCE_DAYS,
    maxServices = DEFAULT_MAX_SERVICES,
    recentIncidents = false,
    onProgress,
    signal,
  } = options;
  const connector = {
    connector_id: connectorId,
    ...(connectorName ? { connector_name: connectorName } : {}),
  };
  const summary: RootlyImportSummary = {
    teams_read: 0,
    services_read: 0,
    incidents_found: 0,
    truncated: false,
    teams_created: 0,
    teams_updated: 0,
    services_linked: 0,
    team_pages_updated: 0,
    pages_created: 0,
    pages_updated: 0,
    pages_skipped: 0,
    errors: 0,
  };
  const store = getWikiStore();

  const writePage = async (plan: PlannedPage) => {
    if (plan.kind === 'skipped') {
      summary.pages_skipped += 1;
      return;
    }
    const id = toWikiPageId(plan.entityType, plan.slug);
    const evidence: WikiEvidence[] = plan.evidence.map((entry) => ({
      source: connectorId,
      ...entry,
    }));
    try {
      const existing = await store.get(id);
      if (existing) {
        // A page that is already there keeps its text and status, whoever wrote or confirmed it.
        // It only learns that Rootly knows about it too, and where to see it there.
        const hasRootlyEvidence = existing.evidence?.some(({ source }) => source === connectorId);
        if (
          existing.sources?.includes(connectorId) &&
          (evidence.length === 0 || hasRootlyEvidence)
        ) {
          summary.pages_skipped += 1;
          return;
        }
        await store.upsert({
          entityType: plan.entityType,
          slug: plan.slug,
          title: existing.title,
          description: existing.description,
          content: existing.content,
          status: existing.status,
          corroborations: existing.corroborations,
          sources: [connectorId],
          evidence,
        });
        summary.pages_updated += 1;
        return;
      }
      const created = await store.create({
        entityType: plan.entityType,
        slug: plan.slug,
        title: plan.title,
        description: plan.description,
        content: plan.content,
        status: 'tentative',
        sources: [connectorId],
        evidence,
      });
      if (created) {
        summary.pages_created += 1;
      } else {
        summary.pages_skipped += 1;
      }
    } catch (error) {
      summary.errors += 1;
      logger.warn(`Could not write a page from Rootly: ${describeError(error)}`);
    }
  };

  // Teams and services come in pages of 25: they are small rows. Incidents are not (below).
  const [teams, services] = await Promise.all([
    client.list('/teams', {}, { pageSize: 25 }),
    client.list('/services', {}, { pageSize: 25 }),
  ]);

  summary.teams_read = teams.data.length;
  summary.services_read = services.data.length;
  onProgress?.({ teams: teams.data.length, services: services.data.length, incidents: 0 });

  // Ownership: teams as suggestions, the services Rootly says they own, and aliases that tie the
  // Rootly name to ours. Nothing is removed or confirmed here.
  const before = await ownership.listTeams(request);
  const known = knownTeams(before);
  const { plans } = planTeams({
    teams: teams.data,
    services: services.data,
    knownTeamSlugs: new Set(known.keys()),
  });
  const result = await ownership.importTeams(
    request,
    plans.map((plan) => ({
      // A team Nightshift knows under another spelling is matched by name, so it is not duplicated.
      name: known.get(teamSlug(plan.name))?.name ?? plan.name,
      aliases: plan.aliases,
      services: plan.services,
      source: 'Rootly',
      evidence: `Rootly team: ${plan.name} ${plan.url}`.slice(0, 500),
      url: plan.url,
      service_links: plan.service_links,
      status: 'suggested' as const,
      ...connector,
    }))
  );
  const after = await ownership.listTeams(request);
  const beforeBySlug = new Map(before.map((team) => [team.slug, team]));
  summary.teams_created = result.teams;
  summary.services_linked = result.services;
  summary.teams_updated = after.filter((team) => {
    const was = beforeBySlug.get(team.slug);
    return (
      was !== undefined &&
      (was.aliases.length !== team.aliases.length || was.services.length !== team.services.length)
    );
  }).length;

  // A team that already has a page there learns where Rootly lists it. Rootly gives a team no link
  // of its own, so this points at its teams list.
  for (const plan of plans) {
    const slug = teamSlug(known.get(teamSlug(plan.name))?.name ?? plan.name);
    try {
      const page = await store.get(toWikiPageId('team', slug));
      if (page && !page.evidence?.some(({ source }) => source === connectorId)) {
        await store.upsert({
          entityType: 'team',
          slug: page.slug,
          title: page.title,
          description: page.description,
          content: page.content,
          status: page.status,
          corroborations: page.corroborations,
          sources: [connectorId],
          evidence: [
            {
              source: connectorId,
              label: `Rootly team: ${plan.name}`.slice(0, 200),
              url: ROOTLY_TEAMS_URL,
            },
          ],
        });
        summary.team_pages_updated += 1;
      }
    } catch (error) {
      summary.errors += 1;
      logger.warn(`Could not add Rootly evidence to a team page: ${describeError(error)}`);
    }
  }

  // Service pages: the services that matter (they had incidents or have an owner) and say something.
  const teamNameById = new Map(
    teams.data.map((team) => [team.id, String(team.attributes.name ?? '')] as const)
  );
  const ownerNameOf = (service: RootlyResource): string | undefined => {
    const ids = [
      ...(Array.isArray(service.attributes.owner_group_ids)
        ? service.attributes.owner_group_ids
        : []),
      ...(Array.isArray(service.attributes.owners_group_ids)
        ? service.attributes.owners_group_ids
        : []),
    ];
    return ids.map((id) => teamNameById.get(String(id))).find((name) => name);
  };
  const candidates = services.data
    .filter(
      (service) => Number(service.attributes.incidents_count ?? 0) > 0 || ownerNameOf(service)
    )
    .sort(
      (a, b) =>
        Number(b.attributes.incidents_count ?? 0) - Number(a.attributes.incidents_count ?? 0)
    )
    .slice(0, maxServices);
  for (const service of candidates) {
    await writePage(planServicePage({ service, ownerTeamName: ownerNameOf(service) }));
  }

  // Retrospectives: only the published ones; the other ~3,600 are an empty template. Each page is
  // built from the incident (title, severity, services, a short summary), never from the
  // retrospective text, which names people.
  const cutoff = Date.now() - sinceDays * 24 * 60 * 60 * 1000;
  const retrospectives = await client.list(
    '/post_mortems',
    { 'filter[status]': 'published', sort: '-created_at' },
    {
      limit: maxIncidents,
      stop: (row) => {
        const created = Date.parse(String(row.attributes.created_at ?? ''));
        return Number.isFinite(created) && created < cutoff;
      },
    }
  );
  const incidentIds = [
    ...new Set(
      retrospectives.data
        .map((row) => row.attributes.incident_id)
        .filter((id): id is string => typeof id === 'string')
    ),
  ];
  const plannedIncidents = await mapWithConcurrency(
    incidentIds,
    LOOKUP_CONCURRENCY,
    async (incidentId): Promise<PlannedPage | undefined> => {
      try {
        const { data, included } = await client.get(`/incidents/${incidentId}`, {
          include: 'services,groups',
        });
        return data
          ? planPostmortemPage({
              incident: data,
              serviceNames: serviceNamesFor(data, included, services.data),
              teamNames: teamNamesFor(data, included, teams.data),
            })
          : undefined;
      } catch (error) {
        summary.errors += 1;
        logger.warn(`Could not read a Rootly incident: ${describeError(error)}`);
        return undefined;
      }
    }
  );
  for (const plan of plannedIncidents) {
    if (plan) {
      await writePage(plan);
    }
  }

  // The most recent incidents, with their services and teams in the same read. One that already
  // has a page from its retrospective is not written twice.
  if (recentIncidents && !signal?.aborted) {
    const recent = await client.list(
      '/incidents',
      { sort: '-created_at', include: 'services,groups' },
      {
        limit: maxIncidents,
        stop: (row) => {
          const created = Date.parse(String(row.attributes.created_at ?? ''));
          return Number.isFinite(created) && created < cutoff;
        },
      }
    );
    summary.incidents_found = recent.data.length;
    summary.truncated = recent.data.length >= maxIncidents;
    onProgress?.({
      teams: teams.data.length,
      services: services.data.length,
      incidents: recent.data.length,
    });
    const alreadyPlanned = new Set(incidentIds);
    for (const incident of recent.data) {
      if (alreadyPlanned.has(incident.id) || signal?.aborted) {
        continue;
      }
      await writePage(
        planPostmortemPage({
          incident,
          serviceNames: serviceNamesFor(incident, recent.included, services.data),
          teamNames: teamNamesFor(incident, recent.included, teams.data),
          label: 'incident',
        })
      );
    }
  }

  logger.info(
    `Rootly import: ${summary.teams_created} teams created, ${summary.teams_updated} updated, ${summary.services_linked} services linked, ${summary.team_pages_updated} team pages updated, ${summary.pages_created} pages created, ${summary.pages_updated} updated, ${summary.pages_skipped} skipped, ${summary.errors} errors`
  );
  return summary;
};
