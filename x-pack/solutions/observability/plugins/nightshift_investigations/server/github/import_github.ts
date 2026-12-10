/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { teamSlug } from '../../common/ownership';
import type { OwnershipClient } from '../ownership/ownership_client';
import type { WikiPageStore } from '../wiki/page_store';
import {
  addEvidenceToExistingPage,
  describeError,
  knownTeams,
  writeImportedPage,
  type ImportedPage,
} from '../import_common';
import { lintWikiContent } from '../wiki/lint_content';
import { parseDefaultOwnerTeams, type GithubTeamRef } from './codeowners';

export const DEFAULT_MAX_REPOS = 60;
export const DEFAULT_ORGS = ['elastic'];
export const MAX_NEW_TEAMS = 30;
const CODEOWNERS_PATHS = ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS'];
/** A service name that can also be a repository name. */
const REPO_NAME = /^[a-z0-9][a-z0-9._-]{1,60}$/;
/** How often a read that failed for a reason other than "no such file" is tried again. */
const READ_RETRIES = 2;
const RETRY_DELAY_MS = 600;
/** A team page lists at most this many CODEOWNERS files as evidence. */
const MAX_REPO_EVIDENCE = 3;
const TEAM_CONTENT =
  '## Overview\nA team that owns services. Who it owns and how it is reached are kept in the ownership records.\n';

/** The connector's wording for a file that is simply not there; anything else is a real failure. */
export const isMissingFile = (message?: string) =>
  message === undefined || /not found|404|no such file|does not exist/i.test(message);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs one tool of the GitHub connector (an MCP server) as the caller. */
export type CallGithubTool = (
  name: string,
  args: Record<string, unknown>
) => Promise<{
  status: 'ok' | 'error';
  data?: unknown;
  message?: string;
}>;

export interface GithubImportOptions {
  /** Id of the GitHub connector; it is also what each written page records as its source. */
  connectorId: string;
  orgs?: string[];
  maxRepos?: number;
  /** Repositories to read as `owner/repo`, instead of the ones named like a known service. */
  repos?: string[];
  dryRun?: boolean;
}

export interface GithubImportSummary {
  dry_run: boolean;
  repos_checked: number;
  repos_with_codeowners: number;
  /** Repositories whose files could not be read for a reason other than "not found". */
  repos_unreadable: number;
  teams_found: number;
  teams_created: number;
  services_linked: number;
  service_pages_updated: number;
  team_pages_created: number;
  team_pages_updated: number;
  errors: number;
}

interface RepoOwners {
  org: string;
  repo: string;
  teams: GithubTeamRef[];
  /** A permanent link to the file as it was read. */
  url?: string;
  path: string;
}

/** The text of a file the connector returned, and the permalink it was read from. */
export const readFile = (
  data: unknown
): { text: string; url?: string; path?: string } | undefined => {
  for (const part of Array.isArray(data) ? data : []) {
    const resource = (part as { resource?: { text?: unknown; uri?: unknown } })?.resource;
    if (resource && typeof resource.text === 'string') {
      const uri = typeof resource.uri === 'string' ? resource.uri : '';
      const match = /^repo:\/\/([^/]+)\/([^/]+)\/sha\/([0-9a-f]{7,64})\/contents\/(.+)$/i.exec(uri);
      return {
        text: resource.text,
        ...(match
          ? {
              url: `https://github.com/${match[1]}/${match[2]}/blob/${match[3]}/${match[4]}`,
              path: match[4],
            }
          : {}),
      };
    }
  }
  return undefined;
};

/**
 * A short, lint-clean page for a team found in CODEOWNERS: no people, only where it was read. A
 * team that already has a page keeps its text and status and only gains the links.
 */
export const planGithubTeamPage = ({
  name,
  ref,
  repos,
}: {
  name: string;
  ref: GithubTeamRef;
  repos: Array<{ org: string; repo: string; url?: string }>;
}): ImportedPage | undefined => {
  const slug = teamSlug(name);
  if (!slug) {
    return undefined;
  }
  const page: ImportedPage = {
    entityType: 'team',
    slug,
    title: name.slice(0, 200),
    description: `Team ${name}.`.slice(0, 200),
    content: TEAM_CONTENT,
    evidence: [
      {
        label: `GitHub team: ${ref.org}/${ref.slug}`,
        url: `https://github.com/orgs/${ref.org}/teams/${ref.slug}`,
      },
      ...repos.slice(0, MAX_REPO_EVIDENCE).map((entry) => ({
        label: `GitHub CODEOWNERS: ${entry.org}/${entry.repo}`,
        ...(entry.url ? { url: entry.url } : {}),
      })),
    ],
  };
  return lintWikiContent([page.slug, page.title, page.description, page.content].join('\n')).some(
    ({ blocking }) => blocking
  )
    ? undefined
    : page;
};

export const importFromGithub = async ({
  callTool,
  ownership,
  getWikiStore,
  request,
  options,
  logger,
}: {
  callTool: CallGithubTool;
  ownership: OwnershipClient;
  getWikiStore: () => WikiPageStore;
  request: KibanaRequest;
  options: GithubImportOptions;
  logger: Logger;
}): Promise<GithubImportSummary> => {
  const {
    connectorId,
    orgs = DEFAULT_ORGS,
    maxRepos = DEFAULT_MAX_REPOS,
    repos,
    dryRun = false,
  } = options;
  const summary: GithubImportSummary = {
    dry_run: dryRun,
    repos_checked: 0,
    repos_with_codeowners: 0,
    repos_unreadable: 0,
    teams_found: 0,
    teams_created: 0,
    services_linked: 0,
    service_pages_updated: 0,
    team_pages_created: 0,
    team_pages_updated: 0,
    errors: 0,
  };
  const store = getWikiStore();
  const before = await ownership.listTeams(request);

  // Repositories to read: those given, or the ones named exactly like a service Nightshift knows.
  const serviceNames = [
    ...new Set(
      before.flatMap((team) => team.services.map(({ name }) => name.trim().toLowerCase()))
    ),
  ];
  const candidates: Array<{ org: string; repo: string; service?: string }> = repos
    ? repos.flatMap((full) => {
        const [org, repo] = full.split('/');
        return org && repo ? [{ org: org.toLowerCase(), repo: repo.toLowerCase() }] : [];
      })
    : serviceNames
        .filter((name) => REPO_NAME.test(name))
        .flatMap((name) => orgs.map((org) => ({ org, repo: name, service: name })))
        .slice(0, maxRepos);

  /** One file, tried again when the connector fails for a reason other than "not found". */
  const readWithRetries = async (args: Record<string, unknown>) => {
    for (let attempt = 0; ; attempt += 1) {
      const response = await callTool('get_file_contents', args);
      if (response.status === 'ok' || isMissingFile(response.message) || attempt >= READ_RETRIES) {
        return response;
      }
      await sleep(RETRY_DELAY_MS * (attempt + 1));
    }
  };

  const found: RepoOwners[] = [];
  for (const { org, repo } of candidates) {
    summary.repos_checked += 1;
    let unreadable = false;
    for (const path of CODEOWNERS_PATHS) {
      try {
        const response = await readWithRetries({ owner: org, repo, path });
        if (response.status === 'error' && !isMissingFile(response.message)) {
          // Not the same as having no CODEOWNERS: say so, so two runs can differ for a reason.
          unreadable = true;
          logger.warn(`Could not read ${org}/${repo} from GitHub: ${response.message}`);
          break;
        }
        const file = response.status === 'ok' ? readFile(response.data) : undefined;
        if (!file) {
          continue;
        }
        const teams = parseDefaultOwnerTeams(file.text);
        summary.repos_with_codeowners += 1;
        if (teams.length > 0) {
          found.push({ org, repo, teams, url: file.url, path: file.path ?? path });
        }
        break;
      } catch (error) {
        summary.errors += 1;
        logger.warn(`Could not read CODEOWNERS from GitHub: ${describeError(error)}`);
        break;
      }
    }
    if (unreadable) {
      summary.repos_unreadable += 1;
    }
  }

  const ownersByTeam = new Map<string, { ref: GithubTeamRef; repos: RepoOwners[] }>();
  for (const entry of found) {
    for (const ref of entry.teams) {
      const key = `${ref.org}/${ref.slug}`;
      const current = ownersByTeam.get(key) ?? { ref, repos: [] };
      current.repos.push(entry);
      ownersByTeam.set(key, current);
    }
  }
  summary.teams_found = ownersByTeam.size;

  const known = knownTeams(before);
  const planned = [...ownersByTeam.values()].sort((a, b) => b.repos.length - a.repos.length);
  let newTeams = 0;
  const teamImports = planned.flatMap(({ ref, repos: owned }) => {
    const isKnown = known.has(teamSlug(ref.slug));
    if (!isKnown) {
      if (newTeams >= MAX_NEW_TEAMS) {
        return [];
      }
      newTeams += 1;
    }
    return [
      {
        name: known.get(teamSlug(ref.slug))?.name ?? ref.slug,
        aliases: [`GitHub: ${ref.org}/${ref.slug}`],
        services: [...new Set(owned.map(({ repo }) => repo))],
        source: 'GitHub',
        evidence:
          `GitHub CODEOWNERS: ${ref.org}/${ref.slug}${owned[0]?.url ? ` ${owned[0].url}` : ''}`.slice(
            0,
            500
          ),
        // The team's own page on GitHub; each service links to the file it was read in.
        url: `https://github.com/orgs/${ref.org}/teams/${ref.slug}`,
        service_links: Object.fromEntries(
          owned.flatMap(({ repo, url, path }) =>
            url
              ? [
                  [
                    repo,
                    {
                      url,
                      evidence:
                        `${path} in ${ref.org}/${repo} lists @${ref.org}/${ref.slug} ${url}`.slice(
                          0,
                          500
                        ),
                    },
                  ] as const,
                ]
              : []
          )
        ),
        status: 'suggested' as const,
      },
    ];
  });
  if (dryRun) {
    summary.teams_created = newTeams;
    summary.services_linked = teamImports.reduce((total, team) => total + team.services.length, 0);
    return summary;
  }

  const result = await ownership.importTeams(request, teamImports);
  summary.teams_created = result.teams;
  summary.services_linked = result.services;

  // Where each thing was read, on the pages that already exist for it.
  for (const entry of found) {
    try {
      if (
        await addEvidenceToExistingPage({
          store,
          connectorId,
          entityType: 'service',
          slug: entry.repo,
          evidence: [
            {
              label: `GitHub CODEOWNERS: ${entry.org}/${entry.repo}`,
              ...(entry.url ? { url: entry.url } : {}),
            },
          ],
        })
      ) {
        summary.service_pages_updated += 1;
      }
    } catch (error) {
      summary.errors += 1;
      logger.warn(`Could not add GitHub evidence to a service page: ${describeError(error)}`);
    }
  }
  for (const { ref, repos: owned } of planned) {
    const page = planGithubTeamPage({
      name: known.get(teamSlug(ref.slug))?.name ?? ref.slug,
      ref,
      repos: owned,
    });
    if (!page) {
      continue;
    }
    try {
      const outcome = await writeImportedPage({ store, connectorId, page });
      if (outcome === 'created') {
        summary.team_pages_created += 1;
      } else if (outcome === 'updated') {
        summary.team_pages_updated += 1;
      }
    } catch (error) {
      summary.errors += 1;
      logger.warn(`Could not write a team page from GitHub: ${describeError(error)}`);
    }
  }

  logger.info(
    `GitHub import: ${summary.repos_checked} repos checked, ${summary.repos_with_codeowners} with CODEOWNERS, ${summary.teams_found} teams found, ${summary.teams_created} created, ${summary.services_linked} services linked, ${summary.service_pages_updated} service pages updated, ${summary.team_pages_created}+${summary.team_pages_updated} team pages created+updated, ${summary.repos_unreadable} repos unreadable, ${summary.errors} errors`
  );
  return summary;
};
