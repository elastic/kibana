/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SCAN_FEED_MAX_NODES_PER_SCAN,
  SCAN_FEED_PAGE_SIZE,
  type ScanFeedNode,
  type ScanSource,
} from '../../common/source_scan';

/** What a scan's write says it added; the feed fills in the scan and the source. */
export type ScanFeedInput = Omit<ScanFeedNode, 'source' | 'sources' | 'scan_id' | 'scan_ids'>;

/** A finished scan's feed is kept this long, for the map to catch up, then dropped. */
export const SCAN_FEED_RETENTION_MS = 10 * 60 * 1000;
/** Feeds kept at most, the oldest finished dropped first. */
const MAX_FEEDS = 50;

export interface ScanFeed {
  /** Adds a node, or merges it into the one with the same id and moves it past the cursor. */
  add: (scanId: string, source: ScanSource, node: ScanFeedInput) => void;
  /** The scan ended: its feed is dropped SCAN_FEED_RETENTION_MS later. */
  finish: (scanId: string) => void;
  /**
   * What the scans added after `since`, the same record merged into one node across scans and
   * sources, oldest first, at most `limit` nodes.
   */
  read: (input: { scanIds: string[]; since?: string; limit?: number }) => {
    nodes: ScanFeedNode[];
    cursor: string;
    has_more: boolean;
    truncated: boolean;
  };
}

interface Entry {
  node: ScanFeedInput;
  seq: number;
}

interface Feed {
  source: ScanSource;
  entries: Map<string, Entry>;
  truncated: boolean;
  finishedAt?: number;
}

const union = (a: string[] | undefined, b: string[] | undefined) =>
  a || b ? [...new Set([...(a ?? []), ...(b ?? [])])] : undefined;

const mergeInput = (into: ScanFeedInput, from: ScanFeedInput): ScanFeedInput => {
  const serviceIds = union(into.service_ids, from.service_ids);
  const teamIds = union(into.team_ids, from.team_ids);
  const dependsOn = union(into.depends_on, from.depends_on);
  const owner = from.owner_team_id ?? into.owner_team_id;
  return {
    ...into,
    ...(owner ? { owner_team_id: owner } : {}),
    ...(serviceIds ? { service_ids: serviceIds } : {}),
    ...(teamIds ? { team_ids: teamIds } : {}),
    ...(dependsOn ? { depends_on: dependsOn } : {}),
  };
};

export const createScanFeed = ({
  now = () => Date.now(),
  maxNodesPerScan = SCAN_FEED_MAX_NODES_PER_SCAN,
  retentionMs = SCAN_FEED_RETENTION_MS,
}: {
  now?: () => number;
  maxNodesPerScan?: number;
  retentionMs?: number;
} = {}): ScanFeed => {
  const feeds = new Map<string, Feed>();
  let seq = 0;

  const prune = () => {
    for (const [scanId, feed] of feeds) {
      if (feed.finishedAt !== undefined && now() - feed.finishedAt > retentionMs) {
        feeds.delete(scanId);
      }
    }
    // Map order is insertion order: the oldest scans go first.
    for (const scanId of feeds.keys()) {
      if (feeds.size <= MAX_FEEDS) {
        break;
      }
      feeds.delete(scanId);
    }
  };

  return {
    add: (scanId, source, node) => {
      let feed = feeds.get(scanId);
      if (!feed) {
        prune();
        feed = { source, entries: new Map(), truncated: false };
        feeds.set(scanId, feed);
      }
      const existing = feed.entries.get(node.id);
      if (existing) {
        feed.entries.delete(node.id);
        feed.entries.set(node.id, { node: mergeInput(existing.node, node), seq: ++seq });
        return;
      }
      if (feed.entries.size >= maxNodesPerScan) {
        feed.truncated = true;
        return;
      }
      feed.entries.set(node.id, { node, seq: ++seq });
    },

    finish: (scanId) => {
      const feed = feeds.get(scanId);
      if (feed) {
        feed.finishedAt = now();
      }
    },

    read: ({ scanIds, since, limit = SCAN_FEED_PAGE_SIZE }) => {
      prune();
      const after = Number.parseInt(since ?? '', 10);
      const from = Number.isFinite(after) ? after : 0;
      const pending = scanIds
        .flatMap((scanId) => {
          const feed = feeds.get(scanId);
          return feed
            ? [...feed.entries.values()]
                .filter((entry) => entry.seq > from)
                .map((entry) => ({ ...entry, scanId, source: feed.source }))
            : [];
        })
        .sort((a, b) => a.seq - b.seq);

      const nodes = new Map<string, ScanFeedNode>();
      let cursor = from;
      let consumed = 0;
      for (const entry of pending) {
        const known = nodes.get(entry.node.id);
        if (!known && nodes.size >= limit) {
          break;
        }
        consumed += 1;
        cursor = entry.seq;
        if (known) {
          nodes.set(entry.node.id, {
            ...known,
            ...mergeInput(known, entry.node),
            sources: union(known.sources, [entry.source]) as ScanSource[],
            scan_ids: union(known.scan_ids, [entry.scanId])!,
          });
        } else {
          nodes.set(entry.node.id, {
            ...entry.node,
            source: entry.source,
            sources: [entry.source],
            scan_id: entry.scanId,
            scan_ids: [entry.scanId],
          });
        }
      }
      return {
        nodes: [...nodes.values()],
        cursor: String(cursor),
        has_more: consumed < pending.length,
        truncated: scanIds.some((scanId) => feeds.get(scanId)?.truncated === true),
      };
    },
  };
};
