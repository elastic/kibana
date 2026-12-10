/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { setupOwnership } from '../ownership/ownership_test_utils';
import { setupScanStatusStore } from '../source_scan/scan_test_utils';
import { createScanJobManager } from '../source_scan/scan_jobs';
import type { CallGithubTool } from './import_github';
import { parseRepoSearch, scanGithub } from './scan_github';

const request = httpServerMock.createKibanaRequest();

const repoRow = (name: string, extra: Record<string, unknown> = {}) => ({
  full_name: `elastic/${name}`,
  html_url: `https://github.com/elastic/${name}`,
  archived: false,
  fork: false,
  ...extra,
});

const searchResult = (items: unknown[], total = items.length) => ({
  status: 'ok' as const,
  data: [{ type: 'text', text: JSON.stringify({ total_count: total, items }) }],
});

const codeowners = (repo: string, text: string) => ({
  status: 'ok' as const,
  data: [
    {
      type: 'resource',
      resource: {
        uri: `repo://elastic/${repo}/sha/9a0f1da469701e9aa0f758e9118ece8713bf654c/contents/.github/CODEOWNERS`,
        text,
      },
    },
  ],
});

const ownersYaml = (repo: string, text: string) => ({
  status: 'ok' as const,
  data: [
    {
      type: 'resource',
      resource: {
        uri: `repo://elastic/${repo}/sha/9a0f1da469701e9aa0f758e9118ece8713bf654c/contents/OWNERS.yaml`,
        text,
      },
    },
  ],
});

const notFound = { status: 'error' as const, message: '404 Not Found' };

/** Runs the scan as a job, so progress and truncation end up where the UI reads them. */
const runScan = async (
  callTool: CallGithubTool,
  options: Parameters<typeof scanGithub>[0]['options'] = { connectorId: 'gh' }
) => {
  const ownership = setupOwnership();
  const manager = createScanJobManager();
  const { store } = setupScanStatusStore();
  const { status: started } = await manager.start({
    spaceId: 'default',
    source: 'github',
    connectorId: 'gh',
    store,
    run: (progress) =>
      scanGithub({
        callTool,
        ownership: ownership.client,
        request,
        options,
        progress,
        logger: loggingSystemMock.createLogger(),
      }),
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  return { status: (await manager.getScan('default', store, started.scan_id))!, ownership };
};

describe('parseRepoSearch', () => {
  it('skips archived repositories and forks, and rows without a link', () => {
    const result = parseRepoSearch([
      {
        type: 'text',
        text: JSON.stringify({
          total_count: 4,
          items: [
            repoRow('keep'),
            repoRow('old', { archived: true }),
            repoRow('copy', { fork: true }),
            { full_name: 'elastic/nolink' },
          ],
        }),
      },
    ]);
    expect(result.repos.map(({ name }) => name)).toEqual(['keep']);
    expect(result.rows).toBe(4);
    expect(result.total).toBe(4);
  });

  it('keeps them when asked', () => {
    const result = parseRepoSearch(searchResult([repoRow('old', { archived: true })]).data, {
      includeArchived: true,
    });
    expect(result.repos).toHaveLength(1);
  });
});

describe('scanGithub', () => {
  it('suggests a service per repository, owned by the CODEOWNERS team when there is one', async () => {
    const calls: string[] = [];
    const { status, ownership } = await runScan(async (name, args) => {
      calls.push(name);
      if (name === 'search_repositories') {
        return searchResult([
          repoRow('autoops'),
          repoRow('orphan'),
          repoRow('legacy', { archived: true }),
          repoRow('fork-of-x', { fork: true }),
        ]);
      }
      return args.repo === 'autoops'
        ? codeowners('autoops', '/ui @elastic/ui-team\n* @elastic/opex-team @jane-doe\n')
        : notFound;
    });

    expect(status).toMatchObject({
      state: 'done',
      truncated: false,
      counts: { repos: 2, services: 2, teams: 1, services_needing_owner: 1 },
    });
    // The archived repository and the fork were never read.
    expect(calls.filter((name) => name === 'get_file_contents')).toHaveLength(2 + 5);
    const teams = await ownership.client.listTeams(request);
    const opex = teams.find(({ slug }) => slug === 'opex-team')!;
    expect(opex).toMatchObject({ status: 'suggested', source: 'GitHub' });
    expect(opex.services).toEqual([
      expect.objectContaining({ name: 'autoops', status: 'suggested', source: 'GitHub' }),
    ]);
    const services = await ownership.client.listServices(request);
    const orphan = services.find(({ name }) => name === 'orphan')!;
    expect(orphan).toMatchObject({ status: 'suggested', source: 'GitHub' });
    expect(orphan.owner).toBeUndefined();
    expect(JSON.stringify(orphan)).toContain('https://github.com/elastic/orphan');
    // The CODEOWNERS file that was read is kept as a link next to the repository.
    const autoops = services.find(({ name }) => name === 'autoops')!;
    expect(JSON.stringify(autoops)).toMatch(
      /CODEOWNERS https:\/\/github\.com\/elastic\/autoops\/blob\//
    );
    expect(services.map(({ name }) => name)).not.toContain('legacy');
  });

  it('names the team from OWNERS.yaml, keeps the slug as an alias and links the file', async () => {
    const { ownership } = await runScan(async (name, args) => {
      if (name === 'search_repositories') {
        return searchResult([repoRow('ai-sre-astroshop-shipping')]);
      }
      return args.path === 'OWNERS.yaml'
        ? ownersYaml(
            'ai-sre-astroshop-shipping',
            'team: Fulfillment\ngithub_team: ai-sre-astroshop-fulfillment\nslack: "#astroshop-fulfillment"\nemail: fulfillment@example.com\n'
          )
        : notFound;
    });
    const [team] = await ownership.client.listTeams(request);
    expect(team).toMatchObject({
      name: 'Fulfillment',
      aliases: expect.arrayContaining(['ai-sre-astroshop-fulfillment']),
    });
    expect(team.services[0].meta?.owner?.observation).toMatchObject({
      url: expect.stringContaining('OWNERS.yaml'),
      evidence_source: 'github',
    });
    expect(team.suggestions?.map(({ field, value }) => [field, value])).toEqual(
      expect.arrayContaining([
        ['slack_channel', '#astroshop-fulfillment'],
        ['email', 'fulfillment@example.com'],
      ])
    );
  });

  it('keeps what it listed when GitHub rate limits a later page', async () => {
    const rows = Array.from({ length: 100 }, (_, index) => repoRow(`repo-${index}`));
    const { status } = await runScan(async (name, args) => {
      if (name === 'search_repositories') {
        return args.page === 1
          ? searchResult(rows, 300)
          : { status: 'error' as const, message: 'too many requests' };
      }
      return notFound;
    });
    expect(status).toMatchObject({ state: 'done', truncated: true, counts: { repos: 100 } });
    expect(status.notes?.join(' ')).toContain('GitHub slowed us down');
  });

  it('pages through the repositories and says when a cap cut them short', async () => {
    const pages: number[] = [];
    const rows = Array.from({ length: 150 }, (_, index) => repoRow(`repo-${index}`));
    const { status } = await runScan(
      async (name, args) => {
        if (name === 'search_repositories') {
          const page = args.page as number;
          pages.push(page);
          return searchResult(rows.slice((page - 1) * 100, page * 100), 150);
        }
        return notFound;
      },
      { connectorId: 'gh', maxRepos: 120 }
    );

    expect(pages).toEqual([1, 2]);
    expect(status.counts.repos).toBe(120);
    expect(status.truncated).toBe(true);
    expect(status.notes?.[0]).toContain('120');
  });

  it('is safe to run again: the same services, no duplicates', async () => {
    const callTool: CallGithubTool = async (name, args) =>
      name === 'search_repositories'
        ? searchResult([repoRow('autoops')])
        : args.repo === 'autoops'
          ? codeowners('autoops', '* @elastic/opex-team\n')
          : notFound;
    const ownership = setupOwnership();
    const runOnce = async () => {
      const manager = createScanJobManager();
      await manager.start({
        spaceId: 'd',
        source: 'github',
        connectorId: 'gh',
        store: setupScanStatusStore().store,
        run: (progress) =>
          scanGithub({
            callTool,
            ownership: ownership.client,
            request,
            options: { connectorId: 'gh' },
            progress,
            logger: loggingSystemMock.createLogger(),
          }),
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
    };
    await runOnce();
    await runOnce();
    const teams = await ownership.client.listTeams(request);
    expect(teams).toHaveLength(1);
    expect(teams[0].services).toHaveLength(1);
  });

  it('puts every listed repository on the live map before the CODEOWNERS files are read', async () => {
    const fed: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const ownership = setupOwnership();
    const manager = createScanJobManager();
    const { store } = setupScanStatusStore();
    await manager.start({
      spaceId: 'default',
      source: 'github',
      connectorId: 'gh',
      store,
      run: (progress) =>
        scanGithub({
          callTool: async (name) => {
            if (name === 'search_repositories') {
              return searchResult([repoRow('autoops'), repoRow('orphan')]);
            }
            await gate;
            return notFound;
          },
          ownership: ownership.client,
          request,
          options: { connectorId: 'gh' },
          progress: { ...progress, feed: (node) => fed.push(node.id) },
          logger: loggingSystemMock.createLogger(),
        }),
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fed).toEqual(['service:autoops', 'service:orphan']);
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

  it('fails with the connector message when the repository search is refused', async () => {
    const { status } = await runScan(async () => ({
      status: 'error' as const,
      message: 'GitHub answered 401 Bad credentials',
    }));
    expect(status).toMatchObject({
      state: 'failed',
      error: 'Check the API key: the source did not accept it.',
    });
  });
});
