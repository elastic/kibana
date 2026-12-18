/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import type { TestObject, TestSigner } from './git_fixtures';
import { buildBundle, buildPack, createTestSigner, makeObject } from './git_fixtures';

export interface TestPublication {
  /** Full snapshot of the repo: path to content. */
  files: Record<string, string>;
}

export interface TestFeed {
  files: Map<string, Buffer>;
  signer: TestSigner;
  fetch: typeof fetch;
  requests: string[];
  commitIds: string[];
  /** What a git server holding the same history would know, one entry per publication. */
  history: TestHistoryEntry[];
}

export interface TestHistoryEntry {
  seq: number;
  commit: TestObject;
  tag: TestObject;
  /** Every tree and blob of the snapshot. */
  snapshot: TestObject[];
}

export const TEST_BASE_URL = 'https://feed.test';

export function shardOf(ruleId: string): string {
  const digest = createHash('sha256').update(ruleId).digest('hex');

  return `${digest.slice(0, 2)}/${digest[2]}`;
}

export function historyPath(ruleId: string, version: number): string {
  return `history/${shardOf(ruleId)}/${ruleId}/${Math.floor(version / 100)}/${version}.json`;
}

export function currentPath(ruleId: string): string {
  return `current/${shardOf(ruleId)}/${ruleId}.json`;
}

export function ruleFile(ruleId: string, version: number, extra: Record<string, unknown> = {}) {
  return JSON.stringify({
    id: `${ruleId}_${version}`,
    attributes: { rule_id: ruleId, version, name: `Rule ${ruleId}`, ...extra },
  });
}

export function tombstoneFile(ruleId: string, version: number) {
  return JSON.stringify({
    tombstone: { rule_id: ruleId, version, reason: 'test', revoked_at: '2026-01-01T00:00:00Z' },
  });
}

/**
 * Builds a signed feed like the publisher does: one commit and one signed tag per publication, an
 * incremental bundle per publication and optional checkpoints (full history, no prerequisites).
 */
export function buildTestFeed(
  publications: TestPublication[],
  options: {
    channel?: string;
    checkpoints?: number[];
    expiresAt?: string;
    /** `bundles` claim of the signed tags. */
    bundlesUrl?: string;
    /** `repo` line of the head file. */
    repoUrl?: string;
    signer?: TestSigner;
  } = {}
): TestFeed {
  const channel = options.channel ?? 'main';
  const signer = options.signer ?? createTestSigner();
  const files = new Map<string, Buffer>();
  const known = new Set<string>();
  const commitIds: string[] = [];
  const commitObjects: TestObject[] = [];
  const history: TestHistoryEntry[] = [];
  const objectsByCommit: TestObject[][] = [];
  const bundleLines: string[] = [
    '[bundle]',
    '\tversion = 1',
    '\tmode = all',
    '\theuristic = creationToken',
  ];

  publications.forEach((publication, index) => {
    const seq = index + 1;
    const snapshot = snapshotObjects(publication.files);
    const parent = commitIds[index - 1];
    const commit = makeObject(
      'commit',
      `tree ${snapshot.root}\n${parent ? `parent ${parent}\n` : ''}author a <a@b> 1 +0000\ncommitter a <a@b> 1 +0000\n\npublication ${seq}\n`
    );
    const message = JSON.stringify({
      spec: 1,
      channel,
      seq,
      expires_at: options.expiresAt ?? '2099-01-01T00:00:00Z',
      ...(options.bundlesUrl && { bundles: options.bundlesUrl }),
    });
    const unsignedTag = `object ${commit.id}\ntype commit\ntag ${channel}/${seq}\ntagger a <a@b> 1 +0000\n\n${message}\n`;
    const tag = makeObject('tag', unsignedTag + signer.sign(Buffer.from(unsignedTag)));
    const novel = snapshot.objects.filter((object) => !known.has(object.id));

    snapshot.objects.forEach((object) => known.add(object.id));
    commitIds.push(commit.id);
    commitObjects.push(commit);
    objectsByCommit.push(snapshot.objects);
    history.push({ seq, commit, tag, snapshot: snapshot.objects });

    const refs = [
      { id: commit.id, name: `refs/heads/${channel}` },
      { id: tag.id, name: `refs/tags/${channel}/${seq}` },
    ];
    const ordered = (objects: TestObject[]) => [
      ...objects.filter((object) => object.type === 'tree'),
      ...objects.filter((object) => object.type === 'blob'),
    ];

    files.set(`${channel}/tags/${seq}.tag`, tag.body);
    files.set(
      `${channel}/${seq}.bundle`,
      buildBundle({
        prerequisites: parent ? [parent] : [],
        refs,
        pack: buildPack([commit, tag, ...ordered(novel)]),
      })
    );
    bundleLines.push(`[bundle "${seq}"]`, `\turi = ${seq}.bundle`, `\tcreationToken = ${seq}`);

    if (options.checkpoints?.includes(seq)) {
      const everything = new Map<string, TestObject>();

      [...objectsByCommit.slice(0, seq)]
        .reverse()
        .forEach((objects) => objects.forEach((o) => everything.set(o.id, o)));

      files.set(
        `${channel}/${seq}-full.bundle`,
        buildBundle({
          refs,
          pack: buildPack([
            ...[...commitObjects].reverse(),
            tag,
            ...ordered([...everything.values()]),
          ]),
        })
      );
      bundleLines.push(
        `[bundle "${seq}-full"]`,
        `\turi = ${seq}-full.bundle`,
        `\tcreationToken = ${seq}`
      );
    }

    files.set(
      `${channel}/head`,
      Buffer.from(
        `${tag.id}\trefs/tags/${channel}/${seq}\n${options.repoUrl ? `repo ${options.repoUrl}\n` : ''}`
      )
    );
  });

  files.set(`${channel}/bundles.list`, Buffer.from(`${bundleLines.join('\n')}\n`));

  const requests: string[] = [];
  const fakeFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    const content = files.get(url.slice(`${TEST_BASE_URL}/`.length));

    requests.push(url.slice(`${TEST_BASE_URL}/`.length));

    if (!content) {
      return new Response('not found', { status: 404 });
    }

    return new Response(new Uint8Array(content));
  }) as typeof fetch;

  return { files, signer, fetch: fakeFetch, requests, commitIds, history };
}

/** Builds the full object set of a snapshot, trees parent-first like git writes them. */
function snapshotObjects(filesByPath: Record<string, string>): {
  root: string;
  objects: TestObject[];
} {
  const objects: TestObject[] = [];
  const seenBlobs = new Set<string>();

  function build(prefix: string): string {
    const children = new Map<string, { isDir: boolean }>();

    for (const path of Object.keys(filesByPath).filter((candidate) =>
      candidate.startsWith(prefix)
    )) {
      const rest = path.slice(prefix.length);
      const slash = rest.indexOf('/');

      children.set(slash < 0 ? rest : rest.slice(0, slash), { isDir: slash >= 0 });
    }

    const entries = [...children.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
    const slot = objects.length;

    objects.push(undefined as unknown as TestObject);

    const body = Buffer.concat(
      entries.map(([name, { isDir }]) => {
        const id = isDir ? build(`${prefix}${name}/`) : addBlob(filesByPath[`${prefix}${name}`]);

        return Buffer.concat([
          Buffer.from(`${isDir ? '40000' : '100644'} ${name}\0`),
          Buffer.from(id, 'hex'),
        ]);
      })
    );
    const tree = makeObject('tree', body);

    objects[slot] = tree;

    return tree.id;
  }

  function addBlob(content: string): string {
    const blob = makeObject('blob', content);

    if (!seenBlobs.has(blob.id)) {
      seenBlobs.add(blob.id);
      objects.push(blob);
    }

    return blob.id;
  }

  return { root: build(''), objects };
}
