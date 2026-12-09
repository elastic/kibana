/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { splitServices, teamSlug } from '../../common/ownership';
import type { WikiPage } from '../../common/wiki';
import type { ObservationInput, ObservationResult } from '../ownership/observe';
import type { OwnershipClient, TeamImport } from '../ownership/ownership_client';
import type { WikiPageStore } from '../wiki/page_store';
import type { ScanProgress } from './scan_jobs';

/**
 * The writes a scan makes, through the same clients as everyone else, plus what only a scan does:
 * each write carries the scan as Learned in, feeds the live map, and is refused once the scan was
 * stopped, so a stop lands between two batches. The importers need not know any of it.
 */

const teamNode = (name: string) => `team:${teamSlug(name)}`;
const serviceNode = (name: string) => `service:${name}`;

const feedObservation = (
  progress: ScanProgress,
  input: ObservationInput,
  result: ObservationResult | undefined
) => {
  if (result?.status === 'ignored') {
    return;
  }
  if (input.entity === 'team') {
    if (teamSlug(input.name)) {
      progress.feed({ id: teamNode(input.name), kind: 'team', name: input.name.trim() });
    }
    return;
  }
  const [name] = splitServices(input.name);
  if (!name) {
    return;
  }
  const owner = input.field === 'owner' ? input.value?.trim() : undefined;
  if (owner && teamSlug(owner)) {
    progress.feed({
      id: teamNode(owner),
      kind: 'team',
      name: owner,
      service_ids: [serviceNode(name)],
    });
  }
  progress.feed({
    id: serviceNode(name),
    kind: 'service',
    name,
    ...(owner && teamSlug(owner) ? { owner_team_id: teamNode(owner) } : {}),
  });
};

/** Teams imported per write, so the live map gets them in steps. */
const IMPORT_CHUNK = 20;

const feedTeams = (progress: ScanProgress, teams: TeamImport[]) => {
  for (const team of teams) {
    if (!teamSlug(team.name)) {
      continue;
    }
    const services = splitServices(team.services);
    progress.feed({
      id: teamNode(team.name),
      kind: 'team',
      name: team.name.trim(),
      ...(services.length > 0 ? { service_ids: services.map(serviceNode) } : {}),
    });
    for (const service of services) {
      progress.feed({
        id: serviceNode(service),
        kind: 'service',
        name: service,
        owner_team_id: teamNode(team.name),
      });
    }
  }
};

/** The ownership client a scan writes through. */
export const scanOwnership = (
  ownership: OwnershipClient,
  progress: ScanProgress
): OwnershipClient => {
  const options = { learnedIn: progress.learnedIn };
  return {
    ...ownership,
    observe: async (request, input) => {
      progress.signal.throwIfAborted();
      const result = await ownership.observe(request, input, options);
      feedObservation(progress, input, result);
      return result;
    },
    observeMany: async (request, inputs) => {
      progress.signal.throwIfAborted();
      const results = await ownership.observeMany(request, inputs, options);
      inputs.forEach((input, index) => feedObservation(progress, input, results[index]));
      return results;
    },
    importTeams: async (request, teams) => {
      // In chunks, each fed to the map when it is written, so a big import fills the map as it
      // goes instead of showing everything at once at the end.
      const result = { teams: 0, services: 0 };
      for (let index = 0; index < teams.length; index += IMPORT_CHUNK) {
        progress.signal.throwIfAborted();
        const chunk = teams.slice(index, index + IMPORT_CHUNK);
        const written = await ownership.importTeams(request, chunk, options);
        result.teams += written.teams;
        result.services += written.services;
        feedTeams(progress, chunk);
      }
      return result;
    },
  };
};

const feedPage = (progress: ScanProgress, page: WikiPage) => {
  const incident = page.entity_type === 'postmortem';
  progress.feed({
    id: `${incident ? 'incident' : 'wiki'}:${page.id}`,
    kind: incident ? 'incident' : 'wiki_entry',
    name: page.title,
    entity_type: page.entity_type,
    ...(page.entity_type === 'team' ? { team_ids: [`team:${teamSlug(page.slug)}`] } : {}),
    ...(page.entity_type === 'service' ? { service_ids: [serviceNode(page.slug)] } : {}),
  });
};

/** The wiki store a scan writes through: creates and updates are counted per entry. */
export const scanWikiStore = (store: WikiPageStore, progress: ScanProgress): WikiPageStore => {
  const learnedIn = progress.learnedIn;
  const written = (page: WikiPage | undefined, fallback: 'created' | 'updated') => {
    if (page) {
      const change =
        page.learned_in_changes?.find(({ id }) => id === learnedIn.id)?.change ?? fallback;
      progress.wikiEntry(page.id, change);
      feedPage(progress, page);
    }
    return page;
  };
  return {
    ...store,
    create: async (page) => {
      progress.signal.throwIfAborted();
      return written(await store.create({ ...page, learnedIn }), 'created');
    },
    upsert: async (page) => {
      progress.signal.throwIfAborted();
      return written(await store.upsert({ ...page, learnedIn }), 'updated')!;
    },
    corroborate: async (id, provenance) => {
      progress.signal.throwIfAborted();
      return written(await store.corroborate(id, { ...provenance, learnedIn }), 'updated');
    },
    archive: async (id, version, provenance) => {
      progress.signal.throwIfAborted();
      return written(await store.archive(id, version, { ...provenance, learnedIn }), 'updated');
    },
  };
};
