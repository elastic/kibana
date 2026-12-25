/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ContentChange } from '../content_source';
import type { LibraryDefinition } from '../library_definition';
import type { TestFeed } from '../test_helpers/test_feed';
import {
  TEST_BASE_URL,
  buildTestFeed,
  currentPath,
  historyPath,
  ruleFile,
} from '../test_helpers/test_feed';
import { TEST_REPO_URL, createTestGitServer } from '../test_helpers/test_git_server';
import { createLinkedContentSource } from './linked_content_source';

const publications = [1, 2].map((version) => ({
  files: {
    'channel.json': '{}',
    [historyPath('rule-a', version)]: ruleFile('rule-a', version),
    [currentPath('rule-a')]: ruleFile('rule-a', version),
  },
}));

function setup({
  transport,
  hintRepo = true,
  announceBundles = true,
  allowedRepoHosts = ['git.test'],
  cdnDown = false,
}: {
  transport: 'static' | 'git';
  hintRepo?: boolean;
  announceBundles?: boolean;
  allowedRepoHosts?: string[];
  cdnDown?: boolean;
}) {
  const feed: TestFeed = buildTestFeed(publications, {
    bundlesUrl: announceBundles ? `${TEST_BASE_URL}/main/bundles.list` : undefined,
    repoUrl: hintRepo ? TEST_REPO_URL : undefined,
  });
  const server = createTestGitServer(feed);
  const requested: string[] = [];
  const routedFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);

    requested.push(url.startsWith(TEST_BASE_URL) ? 'cdn' : 'repo');

    if (url.startsWith(TEST_BASE_URL)) {
      return cdnDown ? new Response('down', { status: 503 }) : feed.fetch(input);
    }

    return server.fetch(input, init);
  }) as typeof fetch;
  const definition: LibraryDefinition = {
    id: 'elastic',
    transport:
      transport === 'static'
        ? { type: 'static', url: TEST_BASE_URL, channel: 'main' }
        : { type: 'git', url: TEST_REPO_URL, channel: 'main', objectFormat: 'sha256' },
    trust: { type: 'sshsig', publicKeys: [feed.signer.publicKey] },
    allowedRepoHosts,
    write: 'none',
  };

  return { feed, definition, requested, fetch: routedFetch };
}

async function collect(iterable: AsyncIterable<ContentChange>): Promise<ContentChange[]> {
  const changes: ContentChange[] = [];

  for await (const change of iterable) {
    changes.push(change);
  }

  return changes;
}

describe('createLinkedContentSource', () => {
  it('learns the repo from the head file hint of a static entry point', async () => {
    const { definition, fetch: doFetch, feed } = setup({ transport: 'static' });
    const source = createLinkedContentSource(definition, { fetch: doFetch });

    await expect(source.head()).resolves.toEqual({
      id: feed.commitIds[1],
      seq: 2,
      links: { bundlesUrl: TEST_BASE_URL, repoUrl: TEST_REPO_URL },
    });
  });

  it('ignores a repo hint on a host that is not allowed', async () => {
    const { definition, fetch: doFetch } = setup({ transport: 'static', allowedRepoHosts: [] });
    const source = createLinkedContentSource(definition, { fetch: doFetch });

    expect((await source.head()).links).toEqual({ bundlesUrl: TEST_BASE_URL });
  });

  it('learns the bundles from the signed tag of a git entry point', async () => {
    const { definition, fetch: doFetch } = setup({ transport: 'git' });
    const source = createLinkedContentSource(definition, { fetch: doFetch });

    expect((await source.head()).links).toEqual({
      repoUrl: TEST_REPO_URL,
      bundlesUrl: TEST_BASE_URL,
    });
  });

  it('checks for updates on the CDN once the bundles are known', async () => {
    const { definition, fetch: doFetch, requested } = setup({ transport: 'git' });
    const source = createLinkedContentSource(definition, {
      fetch: doFetch,
      storedLinks: { bundlesUrl: TEST_BASE_URL },
    });

    await source.head();

    expect(requested.every((target) => target === 'cdn')).toBe(true);
  });

  it('syncs from the bundles first', async () => {
    const { definition, fetch: doFetch, requested } = setup({ transport: 'git' });
    const source = createLinkedContentSource(definition, {
      fetch: doFetch,
      storedLinks: { bundlesUrl: TEST_BASE_URL },
    });
    const head = await source.head();

    expect(await collect(source.diff(undefined, head))).not.toHaveLength(0);
    expect(requested).not.toContain('repo');
  });

  it('falls back to the repo when the CDN is down', async () => {
    const { definition, fetch: doFetch, feed } = setup({ transport: 'git', cdnDown: true });
    const source = createLinkedContentSource(definition, {
      fetch: doFetch,
      storedLinks: { bundlesUrl: TEST_BASE_URL },
    });
    const head = await source.head();
    const changes = await collect(source.diff(undefined, head));

    expect(head).toMatchObject({ id: feed.commitIds[1], seq: 2 });
    expect(changes).toContainEqual(expect.objectContaining({ type: 'upsert', ruleId: 'rule-a' }));
  });

  it('fails when neither form answers', async () => {
    const { definition, fetch: doFetch } = setup({
      transport: 'static',
      cdnDown: true,
      hintRepo: false,
    });
    const source = createLinkedContentSource(definition, { fetch: doFetch });

    await expect(source.head()).rejects.toThrow('failed with status 503');
  });
});
