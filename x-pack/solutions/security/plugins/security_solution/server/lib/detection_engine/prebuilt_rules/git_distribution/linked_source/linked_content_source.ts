/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ContentChange, ContentSource, FeedLinks, Revision } from '../content_source';
import type { LibraryDefinition } from '../library_definition';
import { createRepoContentSource } from '../repo_source/repo_content_source';
import { isAllowedRepoUrl } from '../shared/verified_tag';
import type { SourceKind, Transfer, TransferStats } from '../shared/transfer_stats';
import { createStaticContentSource } from '../static_source/static_content_source';

export interface LinkedContentSourceDeps {
  fetch?: typeof fetch;
  now?: () => Date;
  /** Links learned by earlier syncs, so the first request can already go to the cheaper form. */
  storedLinks?: FeedLinks;
}

/**
 * Reads the feed from whichever of its two forms is cheaper, the static bundles or the git
 * repository, starting from the one the library is configured with and following the links the
 * feed advertises (`bundles` in the signed tag, `repo` in the `head` file) to the other.
 *
 *  - head: from the bundles when known, the repository when not or when the bundles do not answer;
 *  - diff: from the bundles (checkpoint and incrementals), from the repository when the bundles
 *    cannot cover the gap or fail.
 *
 * Both forms are verified against the same signed tags, so falling back never lowers trust.
 */
export function createLinkedContentSource(
  definition: LibraryDefinition,
  deps: LinkedContentSourceDeps = {}
): ContentSource {
  const { transport } = definition;
  const { channel } = transport;
  const created = new Map<string, ContentSource>();
  let links = getInitialLinks(definition, deps.storedLinks);

  return {
    head: async (): Promise<Revision> => {
      const candidates = getCandidates();
      let firstError: Error | undefined;

      for (const candidate of candidates) {
        try {
          const revision = await candidate.head();

          learn(revision.links);

          return { ...revision, links: { ...links } };
        } catch (error) {
          firstError = firstError ?? error;
        }
      }

      throw firstError ?? new Error('The library has no content source');
    },

    diff: (from, to) => diff(from, to),

    stats: () => {
      const total: TransferStats = { requests: 0, bytes: 0, bySource: {} };

      for (const source of created.values()) {
        const { requests, bytes, bySource } = source.stats();

        total.requests += requests;
        total.bytes += bytes;

        for (const [kind, transfer] of Object.entries(bySource) as Array<[SourceKind, Transfer]>) {
          const known = total.bySource[kind] ?? { requests: 0, bytes: 0 };

          total.bySource[kind] = {
            requests: known.requests + transfer.requests,
            bytes: known.bytes + transfer.bytes,
          };
        }
      }

      return total;
    },
  };

  async function* diff(
    from: Revision | undefined,
    to: Revision
  ): AsyncGenerator<ContentChange, void, undefined> {
    const [preferred, ...fallbacks] = getCandidates();

    if (!preferred) {
      throw new Error('The library has no content source');
    }

    try {
      yield* preferred.diff(from, to);

      return;
    } catch (error) {
      const [fallback] = fallbacks;

      if (!fallback) {
        throw error;
      }

      try {
        // Writes are idempotent, so what the failed attempt already yielded is yielded again.
        yield* fallback.diff(from, to);
      } catch (fallbackError) {
        throw new Error(`${fallbackError.message} (after: ${error.message})`);
      }
    }
  }

  /** Bundles first when they are known, the repository after. */
  function getCandidates(): ContentSource[] {
    return [getBundlesSource(), getRepoSource()].filter(
      (source): source is ContentSource => source !== undefined
    );
  }

  function getBundlesSource(): ContentSource | undefined {
    const { bundlesUrl } = links;

    if (!bundlesUrl) {
      return undefined;
    }

    return getOrCreate(`static:${bundlesUrl}`, () =>
      createStaticContentSource(
        { ...definition, transport: { type: 'static', url: bundlesUrl, channel } },
        deps
      )
    );
  }

  function getRepoSource(): ContentSource | undefined {
    const { repoUrl } = links;

    if (!repoUrl) {
      return undefined;
    }

    return getOrCreate(`git:${repoUrl}`, () =>
      createRepoContentSource(
        {
          ...definition,
          transport: {
            type: 'git',
            url: repoUrl,
            channel,
            // The only object format the feed is published in.
            objectFormat: transport.type === 'git' ? transport.objectFormat : 'sha256',
          },
        },
        deps
      )
    );
  }

  function getOrCreate(key: string, create: () => ContentSource): ContentSource {
    const known = created.get(key);

    if (known) {
      return known;
    }

    const source = create();

    created.set(key, source);

    return source;
  }

  /** Takes the location the library is not configured with: the configured one never changes. */
  function learn(learned: FeedLinks | undefined): void {
    if (!learned) {
      return;
    }

    if (transport.type === 'static' && learned.repoUrl) {
      links = { ...links, repoUrl: learned.repoUrl };
    }

    if (transport.type === 'git' && learned.bundlesUrl) {
      links = { ...links, bundlesUrl: learned.bundlesUrl };
    }
  }
}

function getInitialLinks(definition: LibraryDefinition, stored: FeedLinks | undefined): FeedLinks {
  const { transport, allowedRepoHosts } = definition;

  if (transport.type === 'static') {
    const repoUrl =
      stored?.repoUrl && isAllowedRepoUrl(stored.repoUrl, allowedRepoHosts)
        ? stored.repoUrl
        : undefined;

    return { bundlesUrl: transport.url, ...(repoUrl && { repoUrl }) };
  }

  return { repoUrl: transport.url, ...(stored?.bundlesUrl && { bundlesUrl: stored.bundlesUrl }) };
}
