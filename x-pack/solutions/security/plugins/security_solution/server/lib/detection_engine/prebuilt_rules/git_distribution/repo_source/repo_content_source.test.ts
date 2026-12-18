/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ContentChange } from '../content_source';
import type { GitTransport, LibraryDefinition } from '../library_definition';
import type { TestFeed } from '../test_helpers/test_feed';
import {
  buildTestFeed,
  currentPath,
  historyPath,
  ruleFile,
  tombstoneFile,
} from '../test_helpers/test_feed';
import { TEST_REPO_URL, createTestGitServer } from '../test_helpers/test_git_server';
import { createRepoContentSource } from './repo_content_source';

function definitionFor(feed: TestFeed): LibraryDefinition & { transport: GitTransport } {
  return {
    id: 'elastic',
    transport: { type: 'git', url: TEST_REPO_URL, channel: 'main', objectFormat: 'sha256' },
    trust: { type: 'sshsig', publicKeys: [feed.signer.publicKey] },
    write: 'none',
  };
}

async function collect(iterable: AsyncIterable<ContentChange>): Promise<ContentChange[]> {
  const changes: ContentChange[] = [];

  for await (const change of iterable) {
    changes.push(change);
  }

  return changes;
}

const summary = (changes: ContentChange[]) =>
  changes
    .map((change) =>
      change.type === 'upsert'
        ? `upsert ${change.ruleId}@${change.version}${change.current ? ' current' : ''}`
        : `revoke ${change.ruleId}@${change.version}`
    )
    .sort();

const publication1 = {
  files: {
    'channel.json': '{}',
    [historyPath('rule-a', 1)]: ruleFile('rule-a', 1),
    [currentPath('rule-a')]: ruleFile('rule-a', 1),
    [historyPath('rule-b', 1)]: ruleFile('rule-b', 1),
    [currentPath('rule-b')]: ruleFile('rule-b', 1),
  },
};
const publication2 = {
  files: {
    ...publication1.files,
    [historyPath('rule-a', 2)]: ruleFile('rule-a', 2),
    [currentPath('rule-a')]: ruleFile('rule-a', 2),
  },
};
const publication3 = {
  files: {
    ...publication2.files,
    [currentPath('rule-b')]: tombstoneFile('rule-b', 1),
  },
};

describe('createRepoContentSource', () => {
  it('returns the verified newest tag as the head', async () => {
    const feed = buildTestFeed([publication1, publication2]);
    const server = createTestGitServer(feed);
    const source = createRepoContentSource(definitionFor(feed), { fetch: server.fetch });

    await expect(source.head()).resolves.toEqual({ id: feed.commitIds[1], seq: 2 });
    expect(server.fetches[0]).toEqual(expect.arrayContaining(['deepen 1', 'filter tree:0']));
  });

  it('does not ask for a filter the server does not advertise', async () => {
    const feed = buildTestFeed([publication1]);
    const server = createTestGitServer(feed, { filter: false });
    const source = createRepoContentSource(definitionFor(feed), { fetch: server.fetch });

    await source.head();

    expect(server.fetches[0]).not.toContain('filter tree:0');
  });

  it('rejects a signature from an untrusted key', async () => {
    const feed = buildTestFeed([publication1]);
    const server = createTestGitServer(feed);
    const source = createRepoContentSource(definitionFor(buildTestFeed([publication1])), {
      fetch: server.fetch,
    });

    await expect(source.head()).rejects.toThrow('not trusted');
  });

  it('rejects an expired publication', async () => {
    const feed = buildTestFeed([publication1], { expiresAt: '2020-01-01T00:00:00Z' });
    const server = createTestGitServer(feed);
    const source = createRepoContentSource(definitionFor(feed), { fetch: server.fetch });

    await expect(source.head()).rejects.toThrow('expired');
  });

  it('rejects a repository with another object format', async () => {
    const feed = buildTestFeed([publication1]);
    const server = createTestGitServer(feed, { objectFormat: 'sha1' });
    const source = createRepoContentSource(definitionFor(feed), { fetch: server.fetch });

    await expect(source.head()).rejects.toThrow('object-format=sha1');
  });

  it('reads the newest snapshot on a cold start', async () => {
    const feed = buildTestFeed([publication1, publication2, publication3]);
    const server = createTestGitServer(feed);
    const source = createRepoContentSource(definitionFor(feed), { fetch: server.fetch });
    const head = await source.head();
    const changes = summary(await collect(source.diff(undefined, head)));

    expect(server.fetches[server.fetches.length - 1]).toContain('deepen 1');
    expect(changes).toEqual([
      'revoke rule-b@1',
      'upsert rule-a@1',
      'upsert rule-a@2',
      'upsert rule-a@2 current',
      'upsert rule-b@1',
    ]);
  });

  it('reads only what changed since the applied commit', async () => {
    const feed = buildTestFeed([publication1, publication2, publication3]);
    const server = createTestGitServer(feed);
    const source = createRepoContentSource(definitionFor(feed), { fetch: server.fetch });
    const head = await source.head();
    const changes = summary(await collect(source.diff({ id: feed.commitIds[0], seq: 1 }, head)));

    expect(server.fetches[server.fetches.length - 1]).toContain(`have ${feed.commitIds[0]}`);
    expect(changes).toEqual(['revoke rule-b@1', 'upsert rule-a@2', 'upsert rule-a@2 current']);
  });

  it('emits nothing when the store is at the head', async () => {
    const feed = buildTestFeed([publication1]);
    const server = createTestGitServer(feed);
    const source = createRepoContentSource(definitionFor(feed), { fetch: server.fetch });
    const head = await source.head();

    await expect(collect(source.diff(head, head))).resolves.toEqual([]);
  });

  it('rejects a rollback', async () => {
    const feed = buildTestFeed([publication1, publication2]);
    const server = createTestGitServer(feed);
    const source = createRepoContentSource(definitionFor(feed), { fetch: server.fetch });
    const head = await source.head();

    await expect(collect(source.diff({ id: head.id, seq: 3 }, head))).rejects.toThrow(
      'rolled back'
    );
  });

  it('rejects a pack with an object the signed commit does not reach', async () => {
    const feed = buildTestFeed([publication1]);
    const stray = buildTestFeed([{ files: { 'channel.json': '{"stray":true}' } }]);
    const server = createTestGitServer(feed);
    const source = createRepoContentSource(definitionFor(feed), { fetch: server.fetch });
    const head = await source.head();

    // The server now sends one more blob than the signed tree names.
    feed.history[0].snapshot.push(stray.history[0].snapshot[stray.history[0].snapshot.length - 1]);

    await expect(collect(source.diff(undefined, head))).rejects.toThrow('unexpected object');
  });

  it('rejects paths outside of the feed layout', async () => {
    const feed = buildTestFeed([{ files: { 'something/else.json': '{}' } }]);
    const server = createTestGitServer(feed);
    const source = createRepoContentSource(definitionFor(feed), { fetch: server.fetch });
    const head = await source.head();

    await expect(collect(source.diff(undefined, head))).rejects.toThrow(
      'outside of the feed layout'
    );
  });
});
