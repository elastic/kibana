/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { Team } from '../../common/ownership';
import type { WikiEvidence, WikiPage } from '../../common/wiki';
import { createOwnershipClient } from '../ownership/ownership_client';
import { mergeEvidence } from '../wiki/evidence';
import { toWikiPageId, type WikiPageStore } from '../wiki/page_store';
import { importFromGithub, type CallGithubTool } from './import_github';

const request = httpServerMock.createKibanaRequest();
const CONNECTOR = 'elastic-read-all';

const team = (slug: string, name: string, services: string[]): Team => ({
  slug,
  name,
  status: 'confirmed',
  aliases: [],
  history: [],
  services: services.map((service) => ({ name: service, status: 'confirmed' })),
});

const createOwnership = (initial: Team[]) => {
  let teams: Team[] | undefined = initial;
  const so = {
    get: jest.fn(async () => {
      if (!teams) {
        throw SavedObjectsErrorHelpers.createGenericNotFoundError(
          'nightshift-ownership',
          'ownership'
        );
      }
      return { attributes: { teams }, version: '1' };
    }),
    create: jest.fn(async (_type: string, attributes: { teams: Team[] }) => {
      teams = attributes.teams;
      return { attributes };
    }),
    update: jest.fn(async (_type: string, _id: string, attributes: { teams: Team[] }) => {
      teams = attributes.teams;
      return { attributes };
    }),
  };
  return createOwnershipClient({
    getDeps: () =>
      ({
        savedObjects: { getScopedClient: () => ({ asScopedToNamespace: () => so }) },
        security: { authc: { getCurrentUser: () => ({ username: 'ana', full_name: 'Ana' }) } },
      }) as never,
  });
};

interface StoredPage {
  slug: string;
  entity_type: string;
  title: string;
  content: string;
  status: string;
  corroborations: number;
  sources?: string[];
  evidence?: WikiEvidence[];
}

const createFakeStore = (seed: Record<string, StoredPage>) => {
  const pages = new Map<string, StoredPage>(Object.entries(seed));
  const store = {
    get: jest.fn(async (id: string) => pages.get(id) as unknown as WikiPage | undefined),
    upsert: jest.fn(async (page: Record<string, unknown>) => {
      const id = toWikiPageId(page.entityType as never, page.slug as string);
      const existing = pages.get(id)!;
      pages.set(id, {
        ...existing,
        sources: [...new Set([...(existing.sources ?? []), ...((page.sources as string[]) ?? [])])],
        evidence: mergeEvidence(existing.evidence, page.evidence),
      });
      return pages.get(id) as unknown as WikiPage;
    }),
    create: jest.fn(async (page: Record<string, unknown>) => {
      const id = toWikiPageId(page.entityType as never, page.slug as string);
      if (pages.has(id)) {
        return undefined;
      }
      pages.set(id, {
        slug: page.slug as string,
        entity_type: page.entityType as string,
        title: page.title as string,
        content: page.content as string,
        status: page.status as string,
        corroborations: 0,
        sources: page.sources as string[],
        evidence: mergeEvidence(undefined, page.evidence),
      });
      return pages.get(id) as unknown as WikiPage;
    }),
  };
  return { store: store as unknown as WikiPageStore, pages, raw: store };
};

const codeowners = (repo: string, text: string) => ({
  status: 'ok' as const,
  data: [
    { type: 'text', text: 'successfully downloaded text file' },
    {
      type: 'resource',
      resource: {
        uri: `repo://elastic/${repo}/sha/9a0f1da469701e9aa0f758e9118ece8713bf654c/contents/.github/CODEOWNERS`,
        text,
      },
    },
  ],
});

const fakeGithub = (): { callTool: CallGithubTool; calls: string[] } => {
  const calls: string[] = [];
  return {
    calls,
    callTool: async (name, args) => {
      calls.push(`${name} ${args.repo} ${args.path}`);
      if (args.repo === 'autoops' && args.path === '.github/CODEOWNERS') {
        return codeowners(
          'autoops',
          '/ui @elastic/autoops-ui\n* @elastic/opex-team @jane-doe jane@example.com\n'
        );
      }
      return { status: 'error', message: 'Not Found' };
    },
  };
};

const run = async ({
  ownership,
  store,
  callTool,
  dryRun,
}: {
  ownership: ReturnType<typeof createOwnership>;
  store: WikiPageStore;
  callTool: CallGithubTool;
  dryRun?: boolean;
}) =>
  importFromGithub({
    callTool,
    ownership,
    getWikiStore: () => store,
    request,
    options: { connectorId: CONNECTOR, dryRun },
    logger: loggingSystemMock.createLogger(),
  });

describe('importFromGithub', () => {
  const seedPages = {
    [toWikiPageId('service', 'autoops')]: {
      slug: 'autoops',
      entity_type: 'service',
      title: 'autoops',
      content: '## Overview\nA service.',
      status: 'tentative',
      corroborations: 0,
      sources: ['rootly'],
    },
    [toWikiPageId('team', 'opex-team')]: {
      slug: 'opex-team',
      entity_type: 'team',
      title: 'Opex Team',
      content: '## Overview\nA team.',
      status: 'tentative',
      corroborations: 0,
      sources: ['pagerduty-import'],
    },
  };

  it('reads CODEOWNERS for repositories named like a service and suggests the default owners', async () => {
    const ownership = createOwnership([
      team('payments', 'Payments', ['autoops', 'No Repo Here', 'Has Spaces']),
    ]);
    const { store, pages } = createFakeStore(seedPages);
    const github = fakeGithub();

    const summary = await run({ ownership, store, callTool: github.callTool });

    expect(summary).toMatchObject({
      repos_checked: 1, // names that cannot be repositories are not tried
      repos_with_codeowners: 1,
      teams_found: 1,
      teams_created: 1,
      services_linked: 0, // autoops already has an owner, so it stays where it is
      errors: 0,
    });
    const opex = (await ownership.listTeams(request)).find(({ slug }) => slug === 'opex-team')!;
    expect(opex).toMatchObject({ status: 'suggested', source: 'GitHub' });
    expect(opex.aliases).toEqual(['GitHub: elastic/opex-team']);
    expect(JSON.stringify(await ownership.listTeams(request))).not.toContain('jane');
    expect(pages.get(toWikiPageId('service', 'autoops'))).toMatchObject({
      sources: ['rootly', CONNECTOR],
      evidence: [
        {
          source: CONNECTOR,
          label: 'GitHub CODEOWNERS: elastic/autoops',
          url: 'https://github.com/elastic/autoops/blob/9a0f1da469701e9aa0f758e9118ece8713bf654c/.github/CODEOWNERS',
        },
      ],
      content: '## Overview\nA service.',
    });
    expect(pages.get(toWikiPageId('team', 'opex-team'))?.evidence).toEqual([
      {
        source: CONNECTOR,
        label: 'GitHub team: elastic/opex-team',
        url: 'https://github.com/orgs/elastic/teams/opex-team',
      },
      {
        source: CONNECTOR,
        label: 'GitHub CODEOWNERS: elastic/autoops',
        url: 'https://github.com/elastic/autoops/blob/9a0f1da469701e9aa0f758e9118ece8713bf654c/.github/CODEOWNERS',
      },
    ]);
  });

  it('creates a short suggested page for a team found in CODEOWNERS that has none', async () => {
    const ownership = createOwnership([team('payments', 'Payments', ['autoops'])]);
    const { store, pages } = createFakeStore({
      [toWikiPageId('service', 'autoops')]: seedPages[toWikiPageId('service', 'autoops')],
    });

    const summary = await run({ ownership, store, callTool: fakeGithub().callTool });

    expect(summary).toMatchObject({ team_pages_created: 1, team_pages_updated: 0, errors: 0 });
    const created = pages.get(toWikiPageId('team', 'opex-team'))!;
    expect(created).toMatchObject({
      entity_type: 'team',
      title: 'opex-team',
      status: 'tentative',
      sources: [CONNECTOR],
    });
    expect(created.evidence?.map(({ url }) => url)).toEqual([
      'https://github.com/orgs/elastic/teams/opex-team',
      'https://github.com/elastic/autoops/blob/9a0f1da469701e9aa0f758e9118ece8713bf654c/.github/CODEOWNERS',
    ]);
    // Only where it was read: no people and nothing else.
    expect(JSON.stringify(created)).not.toMatch(/jane|@example/);
  });

  it('tells a failed read from a missing file: it tries again, then counts the repository', async () => {
    jest.useFakeTimers();
    try {
      const ownership = createOwnership([team('payments', 'Payments', ['autoops'])]);
      const { store } = createFakeStore(seedPages);
      const callTool: CallGithubTool = jest.fn(async () => ({
        status: 'error' as const,
        message: 'API rate limit exceeded',
      }));

      const running = run({ ownership, store, callTool });
      await jest.runAllTimersAsync();
      const summary = await running;

      expect(callTool).toHaveBeenCalledTimes(3); // the first try and two more
      expect(summary).toMatchObject({
        repos_checked: 1,
        repos_with_codeowners: 0,
        repos_unreadable: 1,
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('succeeds when a failed read works on the second try', async () => {
    jest.useFakeTimers();
    try {
      const ownership = createOwnership([team('payments', 'Payments', ['autoops'])]);
      const { store } = createFakeStore(seedPages);
      let failed = false;
      const callTool: CallGithubTool = async (name, args) => {
        if (!failed) {
          failed = true;
          return { status: 'error', message: 'secondary rate limit' };
        }
        return fakeGithub().callTool(name, args);
      };

      const running = run({ ownership, store, callTool });
      await jest.runAllTimersAsync();
      const summary = await running;

      expect(summary).toMatchObject({ repos_with_codeowners: 1, repos_unreadable: 0 });
    } finally {
      jest.useRealTimers();
    }
  });

  it('tries the other CODEOWNERS locations when the first is missing', async () => {
    const ownership = createOwnership([team('payments', 'Payments', ['other'])]);
    const { store } = createFakeStore({});
    const github = fakeGithub();

    await run({ ownership, store, callTool: github.callTool });

    expect(github.calls).toEqual([
      'get_file_contents other .github/CODEOWNERS',
      'get_file_contents other CODEOWNERS',
      'get_file_contents other docs/CODEOWNERS',
    ]);
  });

  it('writes nothing on a dry run', async () => {
    const ownership = createOwnership([team('payments', 'Payments', ['autoops'])]);
    const { store, raw } = createFakeStore(seedPages);

    const summary = await run({
      ownership,
      store,
      callTool: fakeGithub().callTool,
      dryRun: true,
    });

    expect(summary).toMatchObject({ dry_run: true, teams_found: 1, teams_created: 1 });
    expect(raw.upsert).not.toHaveBeenCalled();
    expect((await ownership.listTeams(request)).map(({ slug }) => slug)).toEqual(['payments']);
  });

  it('is safe to run again', async () => {
    const ownership = createOwnership([team('payments', 'Payments', ['autoops'])]);
    const { store, raw } = createFakeStore(seedPages);
    const github = fakeGithub();
    await run({ ownership, store, callTool: github.callTool });
    raw.upsert.mockClear();

    const second = await run({ ownership, store, callTool: github.callTool });

    expect(second).toMatchObject({
      teams_created: 0,
      services_linked: 0,
      service_pages_updated: 0,
      team_pages_updated: 0,
    });
    expect(raw.upsert).not.toHaveBeenCalled();
  });
});
