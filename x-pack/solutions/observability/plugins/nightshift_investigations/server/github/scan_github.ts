/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { teamSlug } from '../../common/ownership';
import type { ObservationInput } from '../ownership/observe';
import type { OwnershipClient } from '../ownership/ownership_client';
import { describeError, knownTeams } from '../import_common';
import type { ScanProgress } from '../source_scan/scan_jobs';
import { ownerFromFile, type OwnerRef } from './owner_files';
import { isRateLimited } from './rate_limit';
import { DEFAULT_ORGS, isMissingFile, readFile, type CallGithubTool } from './import_github';

/** Repositories kept per scan; the rest are left for the agent, and the scan says so. */
export const SCAN_MAX_REPOS = 300;
const REPO_PAGE_SIZE = 100;
/** GitHub search never returns more than 1,000 results for a query. */
const MAX_REPO_PAGES = 5;
/** OWNERS.yaml first: it names the team, where CODEOWNERS only has its slug. */
const OWNER_PATHS = [
  'OWNERS.yaml',
  '.github/CODEOWNERS',
  'CODEOWNERS',
  'docs/CODEOWNERS',
  'CODEOWNERS.md',
];
const READ_CONCURRENCY = 2;
const WRITE_CHUNK = 100;
/** More new teams than this in one scan are not created; their repositories stay owner-less. */
const MAX_NEW_TEAMS_PER_SCAN = 100;
const SOURCE = 'GitHub';
const FIELD_LABEL = { slack_channel: 'Slack channel', email: 'Email', pagerduty: 'PagerDuty' };

export interface GithubRepo {
  org: string;
  name: string;
  url: string;
}

export interface GithubScanOptions {
  connectorId: string;
  connectorName?: string;
  orgs?: string[];
  maxRepos?: number;
  includeArchived?: boolean;
  includeForks?: boolean;
}

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/** The JSON a tool returned as text, whether the connector wraps it as a resource or plain text. */
const parseToolJson = (data: unknown): unknown => {
  for (const part of Array.isArray(data) ? data : [data]) {
    const record = asRecord(part);
    const text = record?.text ?? asRecord(record?.resource)?.text;
    if (typeof text === 'string') {
      try {
        return JSON.parse(text);
      } catch {
        // Not JSON: try the next part.
      }
    } else if (record && Array.isArray(record.items)) {
      return record;
    }
  }
  return undefined;
};

/** The repositories on one page of a repository search, and how many matched in all. */
export const parseRepoSearch = (
  data: unknown,
  { includeArchived = false, includeForks = false } = {}
): { repos: GithubRepo[]; rows: number; total?: number } => {
  const body = asRecord(parseToolJson(data));
  const items = Array.isArray(body?.items) ? body.items : [];
  const repos: GithubRepo[] = [];
  for (const item of items) {
    const row = asRecord(item);
    const fullName = typeof row?.full_name === 'string' ? row.full_name : undefined;
    const [org, name] = fullName?.split('/') ?? [];
    const url = typeof row?.html_url === 'string' ? row.html_url : undefined;
    if (!row || !org || !name || !url?.startsWith('https://')) {
      continue;
    }
    if ((row.archived === true && !includeArchived) || (row.fork === true && !includeForks)) {
      continue;
    }
    repos.push({ org: org.toLowerCase(), name: name.toLowerCase(), url });
  }
  return {
    repos,
    rows: items.length,
    ...(typeof body?.total_count === 'number' ? { total: body.total_count } : {}),
  };
};

const mapWithConcurrency = async <T>(
  items: T[],
  limit: number,
  run: (item: T) => Promise<void>
): Promise<void> => {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        await run(items[next++]);
      }
    })
  );
};

/** Pages through the organisation's repositories, most recently pushed first. */
const listRepos = async ({
  callTool,
  orgs,
  maxRepos,
  includeArchived,
  includeForks,
  progress,
}: {
  callTool: CallGithubTool;
  orgs: string[];
  maxRepos: number;
  includeArchived: boolean;
  includeForks: boolean;
  progress: ScanProgress;
}): Promise<GithubRepo[]> => {
  const repos = new Map<string, GithubRepo>();
  for (const org of orgs) {
    // The search qualifiers do the skipping; parseRepoSearch repeats it for rows that say so.
    const query = [
      `org:${org}`,
      includeArchived ? '' : 'archived:false',
      includeForks ? '' : 'fork:false',
    ]
      .filter(Boolean)
      .join(' ');
    for (let page = 1; page <= MAX_REPO_PAGES && !progress.signal.aborted; page += 1) {
      const response = await callTool('search_repositories', {
        query,
        sort: 'updated',
        order: 'desc',
        page,
        perPage: REPO_PAGE_SIZE,
      });
      if (response.status !== 'ok') {
        // Rate limited after the retries: keep the repositories already listed, not nothing.
        if (isRateLimited(response.message) && repos.size > 0) {
          progress.markTruncated();
          progress.note('GitHub slowed us down; some repositories were skipped.');
          return [...repos.values()];
        }
        throw new Error(response.message ?? 'GitHub did not answer.');
      }
      const result = parseRepoSearch(response.data, { includeArchived, includeForks });
      for (const repo of result.repos) {
        if (repos.size >= maxRepos) {
          progress.markTruncated();
          progress.note(`Only the ${maxRepos} most recently updated repositories were read.`);
          return [...repos.values()];
        }
        repos.set(repo.name, repo);
        // Shown on the live map as soon as it is listed: the counts above move at once, and the
        // owner (read from CODEOWNERS later) joins the same node when it is written.
        progress.feed({ id: `service:${repo.name}`, kind: 'service', name: repo.name });
      }
      progress.update({ repos: repos.size, services: repos.size });
      const seen = (page - 1) * REPO_PAGE_SIZE + result.rows;
      if (result.rows < REPO_PAGE_SIZE || (result.total !== undefined && seen >= result.total)) {
        break;
      }
      if (page === MAX_REPO_PAGES) {
        progress.markTruncated();
        progress.note('GitHub returns at most 1,000 repositories per search.');
      }
    }
  }
  return [...repos.values()];
};

/**
 * The first pass over GitHub: lists the repositories the connector can see (not archived, not
 * forks), reads each one's CODEOWNERS and suggests a service per repository, owned by the team on
 * the `*` line when there is one. A repository with no owner stays an owner-less suggestion, which
 * the Services page asks a person to help with. Running it again only refreshes what it saw.
 */
export const scanGithub = async ({
  callTool,
  ownership,
  request,
  options,
  progress,
  logger,
}: {
  callTool: CallGithubTool;
  ownership: OwnershipClient;
  request: KibanaRequest;
  options: GithubScanOptions;
  progress: ScanProgress;
  logger: Logger;
}): Promise<void> => {
  const {
    connectorId,
    connectorName,
    orgs = DEFAULT_ORGS,
    maxRepos = SCAN_MAX_REPOS,
    includeArchived = false,
    includeForks = false,
  } = options;
  const repos = await listRepos({
    callTool,
    orgs,
    maxRepos,
    includeArchived,
    includeForks,
    progress,
  });

  const known = knownTeams(await ownership.listTeams(request));
  const ownerOf = new Map<string, string>();
  // The exact CODEOWNERS file that was read, kept as a link so an agent knows where to look.
  const codeownersUrlOf = new Map<string, { url: string; file: string }>();
  const ownerRefOf = new Map<string, OwnerRef>();
  let unreadable = 0;
  await mapWithConcurrency(repos, READ_CONCURRENCY, async (repo) => {
    if (progress.signal.aborted) {
      return;
    }
    for (const path of OWNER_PATHS) {
      try {
        const response = await callTool('get_file_contents', {
          owner: repo.org,
          repo: repo.name,
          path,
        });
        if (response.status === 'error' && !isMissingFile(response.message)) {
          unreadable += 1;
          return;
        }
        const file = response.status === 'ok' ? readFile(response.data) : undefined;
        if (!file) {
          continue;
        }
        const fileUrl = file.url ?? `${repo.url}/blob/HEAD/${path}`;
        const ref = ownerFromFile(path, file.text, { repo: repo.name });
        if (ref) {
          const match =
            (ref.slug && known.get(teamSlug(ref.slug))) || known.get(teamSlug(ref.name));
          ownerOf.set(repo.name, match?.name ?? ref.name);
          ownerRefOf.set(repo.name, ref);
          codeownersUrlOf.set(repo.name, { url: fileUrl, file: path });
          return;
        }
        // An OWNERS.yaml with no team in it: CODEOWNERS may still have one.
        if (!/OWNERS\.yaml$/i.test(path)) {
          codeownersUrlOf.set(repo.name, { url: fileUrl, file: path });
          return;
        }
      } catch (error) {
        unreadable += 1;
        logger.warn(`Could not read CODEOWNERS of a repository: ${describeError(error)}`);
        return;
      }
    }
  });
  if (unreadable > 0) {
    progress.note(`${unreadable} repositories could not be read and were left without an owner.`);
  }

  // A new team per owner is a suggestion too; past the cap the repository stays owner-less.
  const newTeams = new Set<string>();
  const observations: ObservationInput[] = repos.flatMap((repo) => {
    let owner = ownerOf.get(repo.name);
    if (owner && !known.has(teamSlug(owner))) {
      newTeams.add(teamSlug(owner));
      if (newTeams.size > MAX_NEW_TEAMS_PER_SCAN) {
        progress.markTruncated();
        owner = undefined;
      }
    }
    const read = codeownersUrlOf.get(repo.name);
    const ref = ownerRefOf.get(repo.name);
    const shared = {
      source: SOURCE,
      evidence: [`GitHub repository ${repo.url}`, read ? `${read.file} ${read.url}` : undefined]
        .filter(Boolean)
        .join(' ')
        .slice(0, 500),
      evidence_source: 'github',
      url: read?.url ?? repo.url,
      connector_id: connectorId,
      ...(connectorName ? { connector_name: connectorName } : {}),
    };
    const aliases =
      ref?.slug && teamSlug(ref.slug) !== teamSlug(owner ?? '') ? { aliases: [ref.slug] } : {};
    const reach = (field: 'slack_channel' | 'email' | 'pagerduty', value: string | undefined) =>
      owner && value
        ? [
            {
              ...shared,
              ...aliases,
              entity: 'team' as const,
              name: owner,
              field,
              value,
              summary: `${FIELD_LABEL[field]} from ${read?.file}`,
            },
          ]
        : [];
    return [
      {
        ...shared,
        ...aliases,
        entity: 'service' as const,
        name: repo.name,
        ...(owner
          ? {
              field: 'owner',
              value: owner,
              summary: `Owner from ${read?.file ?? 'the repository'}`,
            }
          : { summary: 'Repository with no owner yet' }),
      },
      ...reach('slack_channel', ref?.slack),
      ...reach('email', ref?.email),
      ...reach('pagerduty', ref?.pagerduty),
    ];
  });
  for (let index = 0; index < observations.length; index += WRITE_CHUNK) {
    if (progress.signal.aborted) {
      return;
    }
    await ownership.observeMany(request, observations.slice(index, index + WRITE_CHUNK));
  }

  // What still has no owner counts every service of the repositories, including ones that were
  // known before: a person may have accepted an owner since.
  const owned = new Set(
    (await ownership.listTeams(request))
      .filter(({ status }) => status !== 'dismissed')
      .flatMap(({ services }) =>
        services.filter(({ status }) => status !== 'dismissed').map(({ name }) => name)
      )
  );
  progress.update({
    repos: repos.length,
    services: repos.length,
    teams: new Set(ownerOf.values()).size,
    services_needing_owner: repos.filter((repo) => !owned.has(repo.name)).length,
  });
  logger.info(
    `GitHub scan: ${repos.length} repositories, ${ownerOf.size} with an owner team, ${unreadable} unreadable`
  );
};
