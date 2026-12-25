/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TestObject } from './git_fixtures';
import { buildPack } from './git_fixtures';
import type { TestFeed } from './test_feed';

export const TEST_REPO_URL = 'https://git.test/org/rules.git';

export interface TestGitServer {
  fetch: typeof fetch;
  /** `command=<name>` of every POST, in order. */
  commands: string[];
  /** Raw fetch request lines, one array per fetch command. */
  fetches: string[][];
}

/**
 * A git smart HTTP (protocol v2) server over the history of a test feed. Packs list blobs before
 * trees and the older snapshots first, which a real server may do as well.
 */
export function createTestGitServer(
  feed: TestFeed,
  options: { channel?: string; filter?: boolean; objectFormat?: string } = {}
): TestGitServer {
  const channel = options.channel ?? 'main';
  const commands: string[] = [];
  const fetches: string[][] = [];

  const respond = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);

    if (url === `${TEST_REPO_URL}/info/refs?service=git-upload-pack`) {
      return new Response(
        new Uint8Array(
          Buffer.concat([
            pkt('# service=git-upload-pack\n'),
            Buffer.from('0000'),
            pkt('version 2\n'),
            pkt('agent=test\n'),
            pkt(`object-format=${options.objectFormat ?? 'sha256'}\n`),
            pkt(`fetch=shallow${options.filter === false ? '' : ' filter'}\n`),
            Buffer.from('0000'),
          ])
        )
      );
    }

    if (url !== `${TEST_REPO_URL}/git-upload-pack` || init?.method !== 'POST') {
      return new Response('not found', { status: 404 });
    }

    const lines = parsePackets(Buffer.from(init.body as Uint8Array));

    commands.push(lines[0]);

    if (lines[0] === 'command=ls-refs') {
      const prefix = lines.find((line) => line.startsWith('ref-prefix '))?.slice(11) ?? '';
      const refs = feed.history
        .map((entry) => ({ id: entry.tag.id, name: `refs/tags/${channel}/${entry.seq}` }))
        .filter((ref) => ref.name.startsWith(prefix))
        .map((ref) => pkt(`${ref.id} ${ref.name}\n`));

      return new Response(new Uint8Array(Buffer.concat([...refs, Buffer.from('0000')])));
    }

    fetches.push(lines);

    return new Response(new Uint8Array(handleFetch(feed, lines)));
  };

  return { fetch: respond as typeof fetch, commands, fetches };
}

function handleFetch(feed: TestFeed, lines: string[]): Buffer {
  const want = lines.find((line) => line.startsWith('want '))?.slice(5);
  const have = lines.find((line) => line.startsWith('have '))?.slice(5);
  const filtered = lines.includes('filter tree:0');
  const wantedIndex = feed.history.findIndex((entry) => entry.tag.id === want);

  if (wantedIndex < 0) {
    throw new Error(`unknown want ${want}`);
  }

  const wanted = feed.history[wantedIndex];
  const haveIndex = feed.history.findIndex((entry) => entry.commit.id === have);
  const objects: TestObject[] = [wanted.tag];

  if (filtered) {
    objects.push(wanted.commit);
  } else {
    const range = have
      ? feed.history.slice(haveIndex + 1, wantedIndex + 1)
      : feed.history.slice(wantedIndex, wantedIndex + 1);
    const known = new Set(
      haveIndex >= 0 ? feed.history[haveIndex].snapshot.map((object) => object.id) : []
    );
    const sent = new Set<string>();

    objects.push(...[...range].reverse().map((entry) => entry.commit));

    for (const entry of range) {
      const fresh = entry.snapshot.filter(
        (object) => !known.has(object.id) && !sent.has(object.id)
      );

      fresh.forEach((object) => sent.add(object.id));
      objects.push(
        ...fresh.filter((object) => object.type === 'blob'),
        ...fresh.filter((object) => object.type === 'tree')
      );
    }
  }

  const pack = buildPack(objects);
  const parts: Buffer[] = [pkt('shallow-info\n'), Buffer.from('0001'), pkt('packfile\n')];

  parts.push(pkt(Buffer.concat([Buffer.from([2]), Buffer.from('Counting objects\n')])));

  for (let offset = 0; offset < pack.length; offset += 8000) {
    parts.push(pkt(Buffer.concat([Buffer.from([1]), pack.subarray(offset, offset + 8000)])));
  }

  parts.push(Buffer.from('0000'));

  return Buffer.concat(parts);
}

function pkt(payload: string | Buffer): Buffer {
  const body = Buffer.from(payload);

  return Buffer.concat([Buffer.from((body.length + 4).toString(16).padStart(4, '0')), body]);
}

function parsePackets(body: Buffer): string[] {
  const lines: string[] = [];
  let offset = 0;

  while (offset < body.length) {
    const length = parseInt(body.toString('ascii', offset, offset + 4), 16);

    if (length >= 4) {
      lines.push(body.toString('utf8', offset + 4, offset + length).replace(/\n$/, ''));
    }

    offset += Math.max(length, 4);
  }

  return lines;
}
