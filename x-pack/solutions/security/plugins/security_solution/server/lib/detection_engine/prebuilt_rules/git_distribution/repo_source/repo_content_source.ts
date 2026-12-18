/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ContentChange, ContentSource, Revision } from '../content_source';
import type { GitTransport, LibraryDefinition } from '../library_definition';
import type { PackObject, ReaderPolicy, TagObject } from '../git_reader';
import { GitReaderError, createRepoPolicy, readPackStream } from '../git_reader';
import { ByteReader } from '../git_reader/byte_reader';
import {
  addExpectation,
  assertNoOrphans,
  createExpectationBook,
  visitPackObject,
} from '../shared/pack_walker';
import {
  assertFeedAdvances,
  assertNotExpired,
  getFeedBaseUrl,
  parseSeq,
  verifyPublicationTag,
} from '../shared/verified_tag';
import type { PublicationClaims } from '../shared/verified_tag';
import { createTransferTracker } from '../shared/transfer_stats';
import type { OutgoingPacket } from './pkt_line';
import { DELIM, FLUSH, encodePackets, readPackfileSection, readTextUntilFlush } from './pkt_line';

export interface RepoContentSourceDeps {
  fetch?: typeof fetch;
  policy?: ReaderPolicy;
  now?: () => Date;
}

interface ServerCapabilities {
  filter: boolean;
}

interface PublicationTag {
  seq: number;
  tagId: string;
  tag: TagObject;
  claims: PublicationClaims;
}

const MAX_REFS_BYTES = 8 * 1024 * 1024;
const AGENT = 'agent=kibana-prebuilt-rules';

/**
 * Reads the same signed feed as the static source, but from a git server over smart HTTP
 * (protocol v2, `git-upload-pack`):
 *
 *   ls-refs refs/tags/<channel>/        newest `<seq>` is the head, its tag is signed
 *   fetch <tag> deepen 1                first sync: the newest snapshot only
 *   fetch <tag> have <applied commit>   later syncs: what changed since the applied commit
 *
 * Trust works as in the static source: nothing is used that the signature on the tag does not
 * cover. Objects are checked by id on the way from the signed tag to the commit, trees and blobs.
 * What the server leaves out because of `have` is not an integrity problem: the store has it.
 */
export function createRepoContentSource(
  definition: LibraryDefinition & { transport: GitTransport },
  deps: RepoContentSourceDeps = {}
): ContentSource {
  const { channel, url, objectFormat } = definition.transport;
  const base = url.replace(/\/+$/, '');
  const tracker = createTransferTracker('repo', deps.fetch);
  const doFetch = tracker.fetch;
  const policy = deps.policy ?? createRepoPolicy(objectFormat);
  const now = deps.now ?? (() => new Date());
  const verifiedTags = new Map<number, PublicationTag>();
  let capabilities: Promise<ServerCapabilities> | undefined;

  return {
    head: async (): Promise<Revision> => {
      const publication = await fetchHeadPublication();

      assertNotExpired(publication.claims, publication.seq, now());

      const bundlesUrl =
        publication.claims.bundles && getFeedBaseUrl(publication.claims.bundles, channel);

      return {
        id: publication.tag.object,
        seq: publication.seq,
        links: bundlesUrl ? { bundlesUrl } : undefined,
      };
    },

    diff: (from, to) => diff(from, to),

    stats: tracker.stats,
  };

  async function* diff(
    from: Revision | undefined,
    to: Revision
  ): AsyncGenerator<ContentChange, void, undefined> {
    assertFeedAdvances(from, to);

    if (from && to.seq === from.seq) {
      return;
    }

    const publication = verifiedTags.get(to.seq) ?? (await fetchHeadPublication());

    if (publication.seq !== to.seq || publication.tag.object !== to.id) {
      throw new GitReaderError(
        'policy_violation',
        `The repository head moved from the verified revision ${to.seq} to ${publication.seq}`
      );
    }

    const book = createExpectationBook({ tolerateOrder: true });
    const revokes: ContentChange[] = [];

    addExpectation(book, to.id, { kind: 'commit', emit: true }, policy);
    addExpectation(book, publication.tagId, { kind: 'tag' }, policy);

    const lines: OutgoingPacket[] = [
      'command=fetch',
      AGENT,
      `object-format=${objectFormat}`,
      DELIM,
      'no-progress',
    ];

    lines.push(`want ${publication.tagId}`);

    if (from) {
      lines.push(`have ${from.id}`);
    } else {
      lines.push('deepen 1');
    }

    lines.push('done', FLUSH);

    const response = await post(lines);

    for await (const object of readPackStream(
      readPackfileSection(new ByteReader(toAsyncIterable(response))),
      policy
    )) {
      for (const change of visitPackObject(object, book, policy)) {
        if (change.type === 'revoke') {
          // Revokes apply after every upsert, pack order must not matter.
          revokes.push(change);
        } else {
          yield change;
        }
      }
    }

    assertNoOrphans(book);

    yield* revokes;
  }

  async function fetchHeadPublication(): Promise<PublicationTag> {
    const { seq, tagId } = await findNewestTag();
    const known = verifiedTags.get(seq);

    if (known && known.tagId === tagId) {
      return known;
    }

    const raw = await fetchTagObject(tagId);
    const verified = verifyPublicationTag(raw, {
      channel,
      seq,
      publicKeys: definition.trust.publicKeys,
      policy,
      expectedTagId: tagId,
      mismatchMessage: `Tag for seq ${seq} does not match the ref it was fetched by`,
    });
    const publication: PublicationTag = { seq, ...verified };

    verifiedTags.set(seq, publication);

    return publication;
  }

  async function findNewestTag(): Promise<{ seq: number; tagId: string }> {
    const prefix = `refs/tags/${channel}/`;
    const response = await post([
      'command=ls-refs',
      AGENT,
      `object-format=${objectFormat}`,
      DELIM,
      `ref-prefix ${prefix}`,
      FLUSH,
    ]);
    const lines = await readTextUntilFlush(
      new ByteReader(limit(toAsyncIterable(response), MAX_REFS_BYTES))
    );
    let newest: { seq: number; tagId: string } | undefined;

    for (const line of lines) {
      const [id, name, ...extra] = line.split(' ');

      if (!id || !name || extra.length > 0 || !name.startsWith(prefix)) {
        throw new GitReaderError('malformed_object', `Malformed ref line "${line}"`);
      }

      const rawSeq = name.slice(prefix.length);

      // Refs that are not a plain seq are not publications: ignore them.
      const seq = /^[1-9][0-9]*$/.test(rawSeq) ? parseSeq(rawSeq) : undefined;

      if (seq !== undefined && (!newest || seq > newest.seq)) {
        newest = { seq, tagId: id };
      }
    }

    if (!newest) {
      throw new GitReaderError('malformed_object', `No publication tags under ${prefix}`);
    }

    return newest;
  }

  /** Fetches only the tag and its commit when the server can filter, the newest snapshot if not. */
  async function fetchTagObject(tagId: string): Promise<Buffer> {
    const { filter } = await getCapabilities();
    const response = await post([
      'command=fetch',
      AGENT,
      `object-format=${objectFormat}`,
      DELIM,
      'no-progress',
      `want ${tagId}`,
      'deepen 1',
      ...(filter ? ['filter tree:0'] : []),
      'done',
      FLUSH,
    ]);
    let tag: PackObject | undefined;

    for await (const object of readPackStream(
      readPackfileSection(new ByteReader(toAsyncIterable(response))),
      policy
    )) {
      if (object.id === tagId) {
        tag = object;
      }
    }

    if (!tag || tag.type !== 'tag') {
      throw new GitReaderError('malformed_object', `The server did not send the tag ${tagId}`);
    }

    return tag.body;
  }

  function getCapabilities(): Promise<ServerCapabilities> {
    capabilities = capabilities ?? readCapabilities();

    return capabilities;
  }

  async function readCapabilities(): Promise<ServerCapabilities> {
    const response = await doFetch(`${base}/info/refs?service=git-upload-pack`, {
      headers: { 'Git-Protocol': 'version=2' },
    });

    if (!response.ok || !response.body) {
      throw new Error(`GET ${base}/info/refs failed with status ${response.status}`);
    }

    const reader = new ByteReader(limit(toAsyncIterable(response), MAX_REFS_BYTES));
    const lines: string[] = [];

    // The smart HTTP preamble (`# service=git-upload-pack`) ends with a flush of its own.
    for (
      let packet = await readTextUntilFlush(reader);
      ;
      packet = await readTextUntilFlush(reader)
    ) {
      lines.push(...packet);

      if (packet.length === 0 || packet.includes('version 2')) {
        break;
      }
    }

    if (!lines.includes('version 2')) {
      throw new Error(`${base} does not speak git protocol v2`);
    }

    const advertised = lines.find((line) => line.startsWith('fetch='));

    const format = lines.find((line) => line.startsWith('object-format='));

    if (format && format !== `object-format=${objectFormat}`) {
      throw new GitReaderError(
        'policy_violation',
        `The repository uses "${format}" but the library is configured for ${objectFormat}`
      );
    }

    return { filter: advertised?.split(/[= ]/).includes('filter') ?? false };
  }

  async function post(packets: OutgoingPacket[]): Promise<Response> {
    const response = await doFetch(`${base}/git-upload-pack`, {
      method: 'POST',
      headers: {
        'Git-Protocol': 'version=2',
        'Content-Type': 'application/x-git-upload-pack-request',
        Accept: 'application/x-git-upload-pack-result',
      },
      body: new Uint8Array(encodePackets(packets)),
    });

    if (!response.ok || !response.body) {
      throw new Error(`POST ${base}/git-upload-pack failed with status ${response.status}`);
    }

    return response;
  }
}

async function* limit(
  source: AsyncIterable<Uint8Array>,
  maxBytes: number
): AsyncGenerator<Uint8Array, void, undefined> {
  let total = 0;

  for await (const chunk of source) {
    total += chunk.length;

    if (total > maxBytes) {
      throw new GitReaderError('policy_violation', `Response is larger than ${maxBytes} bytes`);
    }

    yield chunk;
  }
}

/**
 * Node's `ReadableStream` implements `Symbol.asyncIterator` at runtime, but the DOM typings behind `Response.body` omit it, so the cast only fixes the types.
 */
function toAsyncIterable(response: Response): AsyncIterable<Uint8Array> {
  return response.body as unknown as AsyncIterable<Uint8Array>;
}
