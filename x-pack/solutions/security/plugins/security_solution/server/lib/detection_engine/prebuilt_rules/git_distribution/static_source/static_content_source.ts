/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ContentChange, ContentSource, FeedLinks, Revision } from '../content_source';
import type { LibraryDefinition, StaticTransport } from '../library_definition';
import type { ReaderPolicy, TagObject } from '../git_reader';
import { GitReaderError, STRICT_STATIC_POLICY, readBundle } from '../git_reader';
import { addExpectation, createExpectationBook, visitPackObject } from '../shared/pack_walker';
import {
  assertFeedAdvances,
  assertNotExpired,
  getFeedBaseUrl,
  isAllowedRepoUrl,
  parseSeq,
  verifyPublicationTag,
} from '../shared/verified_tag';
import type { PublicationClaims } from '../shared/verified_tag';
import { createTransferTracker } from '../shared/transfer_stats';
import type { BundleListEntry } from './bundle_list';
import { parseBundleList, selectBundles } from './bundle_list';

export interface StaticContentSourceDeps {
  fetch?: typeof fetch;
  policy?: ReaderPolicy;
  now?: () => Date;
}

const MAX_SMALL_FILE_BYTES = 64 * 1024;

/**
 * Reads a signed git feed served as static files:
 *
 *   <url>/<channel>/head                 `<tag id>\trefs/tags/<channel>/<seq>`, mutable
 *   <url>/<channel>/tags/<seq>.tag       raw signed tag object, immutable
 *   <url>/<channel>/bundles.list         git bundle-uri list, mutable
 *   <url>/<channel>/<seq>[-full].bundle  immutable
 *
 * This source owns trust: nothing it returns is derived from bytes that were not covered by a
 * signature from the library's keys.
 */
export function createStaticContentSource(
  definition: LibraryDefinition & { transport: StaticTransport },
  deps: StaticContentSourceDeps = {}
): ContentSource {
  const { channel } = definition.transport;
  const base = `${definition.transport.url.replace(/\/+$/, '')}/${encodeURIComponent(channel)}/`;
  const tracker = createTransferTracker('bundles', deps.fetch);
  const doFetch = tracker.fetch;
  const policy = deps.policy ?? STRICT_STATIC_POLICY;
  const now = deps.now ?? (() => new Date());

  return {
    head: async (): Promise<Revision> => {
      const [headLine, ...hintLines] = (await fetchSmallFile(doFetch, `${base}head`))
        .toString('utf8')
        .trim()
        .split('\n');
      const [tagId, refName, ...extra] = headLine.trim().split(/\s+/);
      const seq = parseSeq(refName?.slice(`refs/tags/${channel}/`.length));

      if (!tagId || extra.length > 0 || refName !== `refs/tags/${channel}/${seq}`) {
        throw new GitReaderError('malformed_object', `Malformed head file: "${headLine}"`);
      }

      const { tag, claims } = await fetchVerifiedTag(seq, tagId);

      assertNotExpired(claims, seq, now());

      return { id: tag.object, seq, links: getLinks(claims, hintLines) };
    },

    diff: (from, to) => diff(from, to),

    stats: tracker.stats,
  };

  /** The signed `bundles` claim and the allowlisted `repo` hint of the head file. */
  function getLinks(claims: PublicationClaims, hintLines: string[]): FeedLinks {
    const links: FeedLinks = {};
    const bundlesUrl = claims.bundles && getFeedBaseUrl(claims.bundles, channel);
    const repoUrl = hintLines
      .map((line) => line.trim().split(/\s+/))
      .find(([key, , ...rest]) => key === 'repo' && rest.length === 0)?.[1];

    if (bundlesUrl) {
      links.bundlesUrl = bundlesUrl;
    }

    if (repoUrl && isAllowedRepoUrl(repoUrl, definition.allowedRepoHosts)) {
      links.repoUrl = repoUrl;
    }

    return links;
  }

  async function* diff(
    from: Revision | undefined,
    to: Revision
  ): AsyncGenerator<ContentChange, void, undefined> {
    assertFeedAdvances(from, to);

    if (from && to.seq === from.seq) {
      return;
    }

    const list = parseBundleList(
      (await fetchSmallFile(doFetch, `${base}bundles.list`)).toString('utf8'),
      `${base}bundles.list`
    );
    const bundles = selectBundles(list, from?.seq, to.seq);
    let applied = from?.id;

    for (const entry of bundles) {
      const isLast = entry === bundles[bundles.length - 1];
      const commitId = yield* readPublication(entry, applied, isLast ? to : undefined);

      applied = commitId;
    }
  }

  /** Streams one bundle, returns the id of the commit it brings. */
  async function* readPublication(
    entry: BundleListEntry,
    applied: string | undefined,
    expectedHead: Revision | undefined
  ): AsyncGenerator<ContentChange, string, undefined> {
    const seq = entry.creationToken;
    const { claims, tag, tagId: tagObjectId } = await fetchVerifiedTag(seq, undefined);

    if (claims.seq !== seq || claims.channel !== channel) {
      throw new GitReaderError('policy_violation', `Tag for seq ${seq} claims another publication`);
    }

    if (expectedHead && (expectedHead.id !== tag.object || expectedHead.seq !== seq)) {
      throw new GitReaderError(
        'policy_violation',
        `Last bundle ${seq} does not end at the verified head ${expectedHead.id}`
      );
    }

    const response = await getOk(doFetch, entry.uri);
    const bundle = await readBundle(toAsyncIterable(response), policy);
    const { header } = bundle;
    const headRef = header.refs.find((ref) => ref.name === `refs/heads/${channel}`);
    const tagRef = header.refs.find((ref) => ref.name === `refs/tags/${channel}/${seq}`);

    if (header.refs.length !== 2 || !headRef || !tagRef) {
      throw new GitReaderError(
        'malformed_bundle',
        `Bundle ${seq} must carry exactly its branch and tag`
      );
    }

    if (headRef.id !== tag.object || tagRef.id !== tagObjectId) {
      throw new GitReaderError(
        'policy_violation',
        `Bundle ${seq} does not carry the signed publication`
      );
    }

    const prerequisitesOk = applied
      ? header.prerequisites.length === 1 && header.prerequisites[0] === applied
      : header.prerequisites.length === 0;

    if (!prerequisitesOk) {
      throw new GitReaderError(
        'policy_violation',
        `Bundle ${seq} does not continue from ${applied ?? 'an empty store'}`
      );
    }

    const expected = createExpectationBook({ skipHistory: true });
    const revokes: ContentChange[] = [];

    addExpectation(expected, headRef.id, { kind: 'commit', emit: true });
    addExpectation(expected, tagRef.id, { kind: 'tag' });

    for await (const object of bundle.objects()) {
      for (const item of visitPackObject(object, expected, policy)) {
        if (item.type === 'revoke') {
          // Revokes apply after every upsert of the publication, pack order must not matter.
          revokes.push(item);
        } else {
          yield item;
        }
      }
    }

    yield* revokes;

    return headRef.id;
  }

  async function fetchVerifiedTag(
    seq: number,
    expectedTagId: string | undefined
  ): Promise<{ tag: TagObject; claims: PublicationClaims; tagId: string }> {
    const raw = await fetchSmallFile(doFetch, `${base}tags/${seq}.tag`);

    return verifyPublicationTag(raw, {
      channel,
      seq,
      publicKeys: definition.trust.publicKeys,
      policy,
      expectedTagId,
      mismatchMessage: `Tag for seq ${seq} does not match the head file`,
    });
  }
}

async function getOk(doFetch: typeof fetch, url: string): Promise<Response> {
  const response = await doFetch(url);

  if (!response.ok || !response.body) {
    throw new Error(`GET ${url} failed with status ${response.status}`);
  }

  return response;
}

async function fetchSmallFile(doFetch: typeof fetch, url: string): Promise<Buffer> {
  const response = await getOk(doFetch, url);
  const chunks: Buffer[] = [];
  let total = 0;

  for await (const chunk of toAsyncIterable(response)) {
    total += chunk.length;

    if (total > MAX_SMALL_FILE_BYTES) {
      throw new GitReaderError(
        'policy_violation',
        `${url} is larger than ${MAX_SMALL_FILE_BYTES} bytes`
      );
    }

    chunks.push(Buffer.from(chunk));
  }

  return Buffer.concat(chunks);
}

/**
 * Node's `ReadableStream` implements `Symbol.asyncIterator` at runtime, but the DOM typings behind `Response.body` omit it, so the cast only fixes the types.
 */
function toAsyncIterable(response: Response): AsyncIterable<Uint8Array> {
  return response.body as unknown as AsyncIterable<Uint8Array>;
}
