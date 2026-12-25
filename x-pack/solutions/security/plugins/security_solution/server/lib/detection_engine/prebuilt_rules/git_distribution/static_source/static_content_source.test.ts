/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { GitReaderError } from '../git_reader';
import type { LibraryDefinition, StaticTransport } from '../library_definition';
import type { ContentChange } from '../content_source';
import type { TestFeed } from '../test_helpers/test_feed';
import {
  TEST_BASE_URL,
  buildTestFeed,
  currentPath,
  historyPath,
  ruleFile,
  tombstoneFile,
} from '../test_helpers/test_feed';
import { createStaticContentSource } from './static_content_source';

function definitionFor(
  feed: TestFeed,
  channel = 'main'
): LibraryDefinition & { transport: StaticTransport } {
  return {
    id: 'elastic',
    transport: { type: 'static', url: TEST_BASE_URL, channel },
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
  changes.map((change) =>
    change.type === 'upsert'
      ? `upsert ${change.ruleId}@${change.version}${change.current ? ' current' : ''}`
      : `revoke ${change.ruleId}@${change.version}`
  );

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

describe('createStaticContentSource', () => {
  describe('head', () => {
    it('returns the verified head revision', async () => {
      const feed = buildTestFeed([publication1, publication2]);
      const source = createStaticContentSource(definitionFor(feed), { fetch: feed.fetch });

      await expect(source.head()).resolves.toEqual({
        id: feed.commitIds[1],
        seq: 2,
        links: {},
      });
    });

    it('rejects a signature from an untrusted key', async () => {
      const feed = buildTestFeed([publication1]);
      const other = buildTestFeed([publication1]);
      const source = createStaticContentSource(definitionFor(other), { fetch: feed.fetch });

      await expect(source.head()).rejects.toThrow('not trusted');
    });

    it('rejects a head that does not match the tag it points to', async () => {
      const feed = buildTestFeed([publication1, publication2]);

      feed.files.set('main/tags/2.tag', feed.files.get('main/tags/1.tag')!);

      const source = createStaticContentSource(definitionFor(feed), { fetch: feed.fetch });

      await expect(source.head()).rejects.toThrow('does not match the head file');
    });

    it('rejects an expired publication', async () => {
      const feed = buildTestFeed([publication1], { expiresAt: '2020-01-01T00:00:00Z' });
      const source = createStaticContentSource(definitionFor(feed), { fetch: feed.fetch });

      await expect(source.head()).rejects.toThrow('expired');
    });

    it('rejects a tag signed for another channel', async () => {
      const feed = buildTestFeed([publication1], { channel: '9.5' });

      feed.files.set('main/head', feed.files.get('9.5/head')!);
      feed.files.set('main/tags/1.tag', feed.files.get('9.5/tags/1.tag')!);

      const source = createStaticContentSource(definitionFor(feed, 'main'), { fetch: feed.fetch });

      await expect(source.head()).rejects.toThrow(GitReaderError);
    });
  });

  describe('diff', () => {
    it('reads a cold start from the newest checkpoint plus incrementals', async () => {
      const feed = buildTestFeed([publication1, publication2, publication3], { checkpoints: [2] });
      const source = createStaticContentSource(definitionFor(feed), { fetch: feed.fetch });
      const head = await source.head();
      const changes = summary(await collect(source.diff(undefined, head)));

      expect(feed.requests.filter((url) => url.endsWith('.bundle'))).toEqual([
        'main/2-full.bundle',
        'main/3.bundle',
      ]);
      expect(changes.filter((change) => change.startsWith('upsert')).sort()).toEqual([
        'upsert rule-a@2 current',
        'upsert rule-b@1 current',
      ]);
      expect(changes[changes.length - 1]).toBe('revoke rule-b@1');
    });

    it('reads only the new incremental bundle when behind by one publication', async () => {
      const feed = buildTestFeed([publication1, publication2, publication3]);
      const source = createStaticContentSource(definitionFor(feed), { fetch: feed.fetch });
      const head = await source.head();

      feed.requests.length = 0;

      const changes = summary(await collect(source.diff({ id: feed.commitIds[1], seq: 2 }, head)));

      expect(feed.requests.filter((url) => url.endsWith('.bundle'))).toEqual(['main/3.bundle']);
      expect(changes).toEqual(['revoke rule-b@1']);
    });

    it('reads only changed rules in an incremental bundle', async () => {
      const feed = buildTestFeed([publication1, publication2]);
      const source = createStaticContentSource(definitionFor(feed), { fetch: feed.fetch });
      const head = await source.head();
      const changes = summary(await collect(source.diff({ id: feed.commitIds[0], seq: 1 }, head)));

      expect(changes).toEqual(['upsert rule-a@2 current']);
    });

    it('ignores history paths in content bundles', async () => {
      const feed = buildTestFeed([
        {
          files: {
            ...publication1.files,
            [historyPath('rule-c', 3)]: ruleFile('rule-c', 3),
          },
        },
      ]);
      const source = createStaticContentSource(definitionFor(feed), { fetch: feed.fetch });
      const head = await source.head();
      const changes = summary(await collect(source.diff(undefined, head)));

      expect(changes.sort()).toEqual(['upsert rule-a@1 current', 'upsert rule-b@1 current']);
    });

    it('yields nothing when already at the head', async () => {
      const feed = buildTestFeed([publication1]);
      const source = createStaticContentSource(definitionFor(feed), { fetch: feed.fetch });
      const head = await source.head();

      await expect(collect(source.diff(head, head))).resolves.toEqual([]);
    });

    it('rejects a rollback', async () => {
      const feed = buildTestFeed([publication1, publication2]);
      const source = createStaticContentSource(definitionFor(feed), { fetch: feed.fetch });

      await expect(
        collect(source.diff({ id: feed.commitIds[1], seq: 2 }, { id: feed.commitIds[0], seq: 1 }))
      ).rejects.toThrow('rolled back');
    });

    it('rejects a fork at the same seq', async () => {
      const feed = buildTestFeed([publication1]);
      const source = createStaticContentSource(definitionFor(feed), { fetch: feed.fetch });

      await expect(
        collect(source.diff({ id: 'f'.repeat(64), seq: 1 }, { id: feed.commitIds[0], seq: 1 }))
      ).rejects.toThrow('forked');
    });

    it('rejects a bundle that does not continue from the applied commit', async () => {
      const feed = buildTestFeed([publication1, publication2]);
      const source = createStaticContentSource(definitionFor(feed), { fetch: feed.fetch });
      const head = await source.head();

      await expect(collect(source.diff({ id: 'e'.repeat(64), seq: 1 }, head))).rejects.toThrow(
        'does not continue from'
      );
    });

    it('rejects a bundle with a flipped byte', async () => {
      const feed = buildTestFeed([publication1, publication2]);
      const bundle = Buffer.from(feed.files.get('main/2.bundle')!);

      bundle[bundle.length - 40] = (bundle[bundle.length - 40] + 1) % 256;
      feed.files.set('main/2.bundle', bundle);

      const source = createStaticContentSource(definitionFor(feed), { fetch: feed.fetch });
      const head = await source.head();

      await expect(collect(source.diff({ id: feed.commitIds[0], seq: 1 }, head))).rejects.toThrow(
        GitReaderError
      );
    });

    it('rejects an object that the signed commit does not reach', async () => {
      const feed = buildTestFeed([publication1, publication2]);
      const smuggled = buildTestFeed([
        { files: { ...publication2.files, [historyPath('rule-z', 1)]: ruleFile('rule-z', 1) } },
      ]);

      feed.files.set('main/2.bundle', smuggled.files.get('main/1.bundle')!);

      const source = createStaticContentSource(definitionFor(feed), { fetch: feed.fetch });
      const head = await source.head();

      await expect(collect(source.diff({ id: feed.commitIds[0], seq: 1 }, head))).rejects.toThrow(
        GitReaderError
      );
    });

    it('rejects paths outside of the feed layout', async () => {
      const feed = buildTestFeed([{ files: { ...publication1.files, 'evil/file.json': '{}' } }]);
      const source = createStaticContentSource(definitionFor(feed), { fetch: feed.fetch });
      const head = await source.head();

      await expect(collect(source.diff(undefined, head))).rejects.toThrow(
        'outside of the feed layout'
      );
    });
  });
});
