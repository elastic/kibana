/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { teamSlug } from '../../common/ownership';
import type { OwnershipClient } from '../ownership/ownership_client';
import type { ObservationInput } from '../ownership/observe';
import { isRateLimited } from './rate_limit';
import { ownerFromFile, type OwnerRef } from './owner_files';
import { DEFAULT_ORGS, isMissingFile, readFile, type CallGithubTool } from './import_github';
import { knownTeams } from '../import_common';
import { parseRepoSearch, type GithubRepo } from './scan_github';

/** Services looked up in one run; the rest wait for the next scan or investigation. */
export const FIND_OWNER_MAX_SERVICES = 500;
const CONCURRENCY = 4;
/** Repositories read per service, best match first. */
const MAX_REPOS_PER_SERVICE = 3;
const SEARCH_PAGE_SIZE = 10;
/** Where a repository says who owns it, most specific first. */
const OWNER_FILES = [
  'OWNERS.yaml',
  'catalog-info.yaml',
  '.github/CODEOWNERS',
  'CODEOWNERS',
  'CODEOWNERS.md',
];
const SOURCE = 'GitHub';
const FIELD_LABEL = { slack_channel: 'Slack channel', email: 'Email', pagerduty: 'PagerDuty' };

export interface GithubOwnerLookup {
  callTool: CallGithubTool;
  orgs?: string[];
  connectorId?: string;
  connectorName?: string;
  /** The name a known team already goes by, for a slug read from a file. */
  teamName?: (slug: string) => string | undefined;
}

export { parseCatalogOwner, parseOwnersYaml } from './owner_files';

export interface FoundServiceOwner {
  service: string;
  /** The owner as the file names it, turned into a team name when it is a known team. */
  owner: string;
  /** The GitHub team slug, kept as an alias of the team. */
  slug?: string;
  slack?: string;
  pagerduty?: string;
  email?: string;
  repoUrl: string;
  /** The file the owner was read from. */
  fileUrl: string;
  file: string;
}

const words = (name: string): string[] =>
  name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

const endsWith = (haystack: string[], needle: string[]) =>
  needle.length > 0 &&
  haystack.length >= needle.length &&
  needle.every((word, index) => haystack[haystack.length - needle.length + index] === word);

const contains = (haystack: string[], needle: string[]) =>
  needle.length > 0 &&
  haystack.some((_, start) => needle.every((word, index) => haystack[start + index] === word));

/**
 * How well a repository name fits a service name: 0 the same, 1 the repository ends with the
 * service's words ("ai-sre-astroshop-shipping" for "shipping"), 2 holds them, or none.
 */
export const repoMatchRank = (service: string, repo: string): number | undefined => {
  const wanted = words(service);
  const found = words(repo);
  if (wanted.join('-') === found.join('-')) {
    return 0;
  }
  if (endsWith(found, wanted)) {
    return 1;
  }
  return contains(found, wanted) ? 2 : undefined;
};

const readOwner = async (
  repo: GithubRepo,
  { callTool }: GithubOwnerLookup
): Promise<{ owner: OwnerRef; file: string; fileUrl: string } | undefined> => {
  for (const file of OWNER_FILES) {
    const response = await callTool('get_file_contents', {
      owner: repo.org,
      repo: repo.name,
      path: file,
    });
    if (response.status === 'error' && isRateLimited(response.message)) {
      // Still limited after the retries: more calls only make it worse, so this lookup stops.
      throw new Error(response.message);
    }
    if (response.status === 'error' && !isMissingFile(response.message)) {
      continue;
    }
    const read = response.status === 'ok' ? readFile(response.data) : undefined;
    const owner = read ? ownerFromFile(file, read.text, { repo: repo.name }) : undefined;
    if (read && owner) {
      return { owner, file, fileUrl: read.url ?? `${repo.url}/blob/HEAD/${file}` };
    }
  }
  return undefined;
};

const findOne = async (
  service: string,
  lookup: GithubOwnerLookup
): Promise<FoundServiceOwner | undefined> => {
  const { callTool, orgs = DEFAULT_ORGS, teamName } = lookup;
  const matches: Array<{ repo: GithubRepo; rank: number }> = [];
  for (const org of orgs) {
    const response = await callTool('search_repositories', {
      query: `${service} in:name org:${org}`,
      perPage: SEARCH_PAGE_SIZE,
    });
    if (response.status === 'error' && isRateLimited(response.message)) {
      throw new Error(response.message);
    }
    if (response.status !== 'ok') {
      continue;
    }
    for (const repo of parseRepoSearch(response.data).repos) {
      const rank = repoMatchRank(service, repo.name);
      if (rank !== undefined) {
        matches.push({ repo, rank });
      }
    }
  }
  matches.sort((a, b) => a.rank - b.rank);
  for (const { repo } of matches.slice(0, MAX_REPOS_PER_SERVICE)) {
    const found = await readOwner(repo, lookup);
    if (found) {
      const { name, slug, slack, email, pagerduty } = found.owner;
      return {
        service,
        owner: (slug && teamName?.(slug)) || teamName?.(name) || name,
        ...(slug ? { slug } : {}),
        ...(slack ? { slack } : {}),
        ...(pagerduty ? { pagerduty } : {}),
        ...(email ? { email } : {}),
        repoUrl: repo.url,
        fileUrl: found.fileUrl,
        file: found.file,
      };
    }
  }
  return undefined;
};

/**
 * Looks for the owner of each service in GitHub: finds the repository named for it (exact name
 * first, then names that end with or hold it) and reads who owns it from OWNERS.yaml,
 * catalog-info.yaml or the `*` line of CODEOWNERS. Bounded: a few calls per service, a few at a
 * time, and at most FIND_OWNER_MAX_SERVICES per run. A service nothing is found for is left out;
 * a lookup that fails is logged and skipped.
 */
export const findServiceOwners = async (
  services: readonly string[],
  github: GithubOwnerLookup,
  {
    logger,
    signal,
    maxServices = FIND_OWNER_MAX_SERVICES,
    onProgress,
  }: {
    logger?: Logger;
    signal?: AbortSignal;
    maxServices?: number;
    /** Called after each service is looked up, with how many were found so far. */
    onProgress?: (done: number, found: number, total: number) => void;
  } = {}
): Promise<FoundServiceOwner[]> => {
  const queue = [...new Set(services)].slice(0, maxServices);
  const found: FoundServiceOwner[] = [];
  let next = 0;
  let done = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
      while (next < queue.length && !signal?.aborted) {
        const service = queue[next++];
        try {
          const owner = await findOne(service, github);
          if (owner) {
            found.push(owner);
          }
        } catch (error) {
          logger?.warn(
            `Could not look up the owner of a service in GitHub: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
        }
        done += 1;
        onProgress?.(done, found.length, queue.length);
      }
    })
  );
  return found;
};

/** The suggestions to write for what was found: an owner on the service, with the file as proof. */
export const ownerObservations = (
  found: readonly FoundServiceOwner[],
  { connectorId, connectorName }: Pick<GithubOwnerLookup, 'connectorId' | 'connectorName'> = {}
): ObservationInput[] =>
  found.flatMap((item) => {
    const shared = {
      source: SOURCE,
      evidence: `GitHub repository ${item.repoUrl} ${item.file} ${item.fileUrl}`.slice(0, 500),
      evidence_source: 'github',
      url: item.fileUrl,
      ...(connectorId ? { connector_id: connectorId } : {}),
      ...(connectorName ? { connector_name: connectorName } : {}),
      ...(item.slug && teamSlug(item.slug) !== teamSlug(item.owner)
        ? { aliases: [item.slug] }
        : {}),
    };
    const reach = (field: 'slack_channel' | 'email' | 'pagerduty', value: string | undefined) =>
      value
        ? [
            {
              ...shared,
              entity: 'team' as const,
              name: item.owner,
              field,
              value,
              summary: `${FIELD_LABEL[field]} from ${item.file}`,
            },
          ]
        : [];
    return [
      {
        ...shared,
        entity: 'service' as const,
        name: item.service,
        field: 'owner',
        value: item.owner,
        summary: `Owner from ${item.file}`,
      },
      ...reach('slack_channel', item.slack),
      ...reach('email', item.email),
      ...reach('pagerduty', item.pagerduty),
    ];
  });

/** Of these names, the ones no team owns yet (each once, in order). */
export const unownedAmong = async (
  ownership: OwnershipClient,
  request: KibanaRequest,
  names: readonly string[]
): Promise<string[]> => {
  const owned = new Set(
    (await ownership.listTeams(request))
      .filter(({ status }) => status !== 'dismissed')
      .flatMap(({ services }) =>
        services.filter(({ status }) => status !== 'dismissed').map(({ name }) => name)
      )
  );
  return [...new Set(names.map((name) => name.trim()).filter(Boolean))].filter(
    (name) => !owned.has(name)
  );
};

/** The names of live services no team owns yet (an owner waiting to be accepted does not count). */
export const ownerlessServiceNames = async (
  ownership: OwnershipClient,
  request: KibanaRequest
): Promise<string[]> => {
  const owned = new Set(
    (await ownership.listTeams(request))
      .filter(({ status }) => status !== 'dismissed')
      .flatMap(({ services }) =>
        services.filter(({ status }) => status !== 'dismissed').map(({ name }) => name)
      )
  );
  // The busiest first (most hosts, then most places), so the lookup cap falls on the quiet ones.
  const weight = (service: { locations?: Array<{ host_count?: number }> }) =>
    (service.locations ?? []).reduce((sum, { host_count: hosts }) => sum + (hosts ?? 1), 0);
  return (await ownership.listServices(request))
    .filter(({ status }) => status !== 'dismissed')
    .filter(({ name }) => !owned.has(name))
    .sort((a, b) => weight(b) - weight(a) || a.name.localeCompare(b.name))
    .map(({ name }) => name);
};

/**
 * Looks in GitHub for the owner of these services (all the owner-less ones when none are named)
 * and writes what it finds as suggestions. Never throws: a failure is logged and counts as none
 * found. Returns how many were looked up and how many got a suggested owner.
 */
export const suggestOwnersFromGithub = async ({
  ownership,
  request,
  github,
  services,
  logger,
  signal,
  onProgress,
}: {
  ownership: OwnershipClient;
  request: KibanaRequest;
  github: GithubOwnerLookup;
  services?: readonly string[];
  logger: Logger;
  signal?: AbortSignal;
  onProgress?: (done: number, found: number, total: number) => void;
}): Promise<{ looked_up: number; found: number; owners: FoundServiceOwner[] }> => {
  try {
    const wanted = services ?? (await ownerlessServiceNames(ownership, request));
    if (wanted.length === 0) {
      return { looked_up: 0, found: 0, owners: [] };
    }
    // A team that already goes by this name or slug keeps its name.
    const known = knownTeams(await ownership.listTeams(request));
    const owners = await findServiceOwners(
      wanted,
      {
        ...github,
        teamName: (name) => known.get(teamSlug(name))?.name ?? github.teamName?.(name),
      },
      { logger, signal, onProgress }
    );
    if (owners.length > 0) {
      await ownership.observeMany(request, ownerObservations(owners, github));
    }
    return {
      looked_up: Math.min(wanted.length, FIND_OWNER_MAX_SERVICES),
      found: owners.length,
      owners,
    };
  } catch (error) {
    logger.warn(
      `Looking for owners in GitHub failed: ${error instanceof Error ? error.message : String(error)}`
    );
    return { looked_up: 0, found: 0, owners: [] };
  }
};

/** The most owned services whose repository an investigation reads again, for a team's contacts. */
export const MAX_CONTACT_LOOKUPS = 5;

/**
 * For the services an investigation touches that a team already owns (or is suggested to own),
 * reads their OWNERS.yaml again for the team's Slack channel and email when the team has none,
 * and writes each as a suggestion with the file as proof. It only suggests, and never sets a
 * value; a team that has both is left alone. Never throws.
 */
export const suggestContactsForInvolvedTeams = async ({
  ownership,
  request,
  github,
  services,
  logger,
}: {
  ownership: OwnershipClient;
  request: KibanaRequest;
  github: GithubOwnerLookup;
  services: readonly string[];
  logger: Logger;
}): Promise<{ looked_up: number; suggested: number }> => {
  try {
    const teams = (await ownership.listTeams(request)).filter(
      ({ status }) => status !== 'dismissed'
    );
    const wanted = new Set(services.map((name) => name.trim().toLowerCase()).filter(Boolean));
    const lookups = [
      ...new Set(
        teams
          .filter((team) => !team.slack_channel || !team.email)
          .flatMap((team) =>
            team.services
              .filter(
                ({ name, status }) => status !== 'dismissed' && wanted.has(name.toLowerCase())
              )
              .map(({ name }) => name)
          )
      ),
    ].slice(0, MAX_CONTACT_LOOKUPS);
    if (lookups.length === 0) {
      return { looked_up: 0, suggested: 0 };
    }
    const known = knownTeams(teams);
    const owners = await findServiceOwners(
      lookups,
      { ...github, teamName: (name) => known.get(teamSlug(name))?.name ?? github.teamName?.(name) },
      { logger, maxServices: MAX_CONTACT_LOOKUPS }
    );
    // Only the team's contacts: the owner link itself is not what an investigation is after here.
    const contacts = ownerObservations(owners, github).filter(({ entity }) => entity === 'team');
    if (contacts.length > 0) {
      await ownership.observeMany(request, contacts);
    }
    return { looked_up: lookups.length, suggested: contacts.length };
  } catch (error) {
    logger.warn(
      `Looking for team contacts in GitHub failed: ${error instanceof Error ? error.message : String(error)}`
    );
    return { looked_up: 0, suggested: 0 };
  }
};
