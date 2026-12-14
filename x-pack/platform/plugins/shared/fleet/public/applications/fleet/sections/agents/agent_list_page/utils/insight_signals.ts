/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildPolicyBaseIdsWithFallbackKuery } from '../../../../../../../common/services';
import { AGENTS_PREFIX } from '../../../../constants';

/**
 * The queries behind the fleet insights. They only use stored fields, never `status`: the status is
 * computed by a script on every agent, which is too costly for counts that refresh all the time.
 */

/** Agents whose last upgrade failed. */
export const FAILED_UPGRADES_KUERY = `${AGENTS_PREFIX}.upgrade_details.state : "UPG_FAILED"`;

/** Hours after which an upgrade that did not finish is considered stuck. */
export const STUCK_UPGRADE_HOURS = 2;

/**
 * Agents that started an upgrade a while ago and never finished it. An upgrade that failed is not
 * stuck: it is counted with the failed upgrades.
 */
export const STUCK_UPGRADES_KUERY = `${AGENTS_PREFIX}.upgrade_started_at < now-${STUCK_UPGRADE_HOURS}h and not ${AGENTS_PREFIX}.upgraded_at : * and not ${AGENTS_PREFIX}.upgrade_details.state : "UPG_FAILED"`;

/** Days without a check-in after which an agent counts as offline for good. */
export const LONG_OFFLINE_DAYS = 7;

/** Agents that did not check in for a long time. */
export const LONG_OFFLINE_KUERY = `${AGENTS_PREFIX}.last_checkin < now-${LONG_OFFLINE_DAYS}d`;

/** Policies checked for agents that are not on their latest revision. */
export const MAX_OUT_OF_SYNC_POLICIES = 100;

/**
 * Longest out-of-sync query, in characters. The query is sent in the URL of the request, and the
 * server refuses requests with more than about 16 KB of headers, which the encoded query, the
 * cookies and the other headers share. The query also ends up in the search of the list, where
 * every request of the page adds to it: in a browser, requests of about 10,000 encoded characters
 * were already refused. One clause per policy was about 22,000 characters for 100 policies.
 */
export const MAX_OUT_OF_SYNC_KUERY_LENGTH = 4000;

const buildOutOfSyncClauses = (policies: Array<{ id: string; revision: number }>): string => {
  // The revision to compare with is the one of each policy, but most policies share a revision
  // number: one clause for all of them is much shorter than one clause per policy.
  const idsByRevision = new Map<number, string[]>();
  for (const policy of policies) {
    idsByRevision.set(policy.revision, [...(idsByRevision.get(policy.revision) ?? []), policy.id]);
  }

  return [...idsByRevision.entries()]
    .map(
      ([revision, ids]) =>
        `(${buildPolicyBaseIdsWithFallbackKuery(
          ids,
          `${AGENTS_PREFIX}.policy_base_id`,
          `${AGENTS_PREFIX}.policy_id`
        )} and ${AGENTS_PREFIX}.policy_revision_idx < ${revision})`
    )
    .join(' or ');
};

/**
 * Agents that are not on the latest revision of their policy. Returns an empty query when there is
 * no policy to check. When the policies do not fit in a query, the last ones are not checked.
 */
export const buildOutOfSyncKuery = (policies: Array<{ id: string; revision?: number }>): string => {
  const candidates = policies
    // A policy at revision 1 has no older revision: none of its agents can be behind
    .filter(
      (policy): policy is { id: string; revision: number } =>
        typeof policy.revision === 'number' && policy.revision > 1
    )
    .slice(0, MAX_OUT_OF_SYNC_POLICIES);

  for (let count = candidates.length; count > 0; count--) {
    // Wrapped, so an `and` with the search of the list cannot be split by the `or` between revisions
    const kuery = `(${buildOutOfSyncClauses(candidates.slice(0, count))})`;
    if (kuery.length <= MAX_OUT_OF_SYNC_KUERY_LENGTH) {
      return kuery;
    }
  }

  return '';
};

/** What happens when a tile is clicked. */
export type InsightAction =
  /** List the agents matching a query. */
  | { type: 'kuery'; kuery: string }
  /** List the agents with the given status. */
  | { type: 'status'; status: string }
  /** Open the "By version" view, listing only the versions behind the latest one. */
  | { type: 'byVersion'; behindLatestOnly: boolean };

export type InsightTileId = 'issues' | 'upgradeAvailable' | 'outOfSync' | 'offline' | 'fleetServer';

interface BaseInsightTile {
  id: InsightTileId;
  count: number;
  action: InsightAction;
}

export interface IssuesInsightTile extends BaseInsightTile {
  id: 'issues';
  unhealthy: number;
  failedUpgrades: number;
  stuckUpgrades: number;
}

export interface UpgradeAvailableInsightTile extends BaseInsightTile {
  id: 'upgradeAvailable';
  /** Minor versions that have agents behind the latest version. */
  versions: number;
  /** The oldest of them, for example `8.19.x`. */
  oldestVersion?: string;
}

export interface OutOfSyncInsightTile extends BaseInsightTile {
  id: 'outOfSync';
}

export interface OfflineInsightTile extends BaseInsightTile {
  id: 'offline';
  /** When the agent that was offline the longest last checked in. */
  oldestCheckin?: string;
}

export interface FleetServerInsightTile extends BaseInsightTile {
  id: 'fleetServer';
  online: number;
  total: number;
}

export type InsightTile =
  | IssuesInsightTile
  | UpgradeAvailableInsightTile
  | OutOfSyncInsightTile
  | OfflineInsightTile
  | FleetServerInsightTile;

export interface InsightCounts {
  unhealthy: number;
  failedUpgrades: number;
  stuckUpgrades: number;
  outOfSync: number;
  /** The query that lists the agents counted in `outOfSync`. */
  outOfSyncKuery: string;
  offline: number;
  oldestOfflineCheckin?: string;
  /** Agents behind the latest version, and the minor versions they are on. */
  behindAgents: number;
  behindVersions: number;
  oldestBehindVersion?: string;
  /**
   * The Fleet Server agents. There are none on deployments where Elastic runs Fleet Server, and
   * the count does not follow the filters of the list.
   */
  fleetServer?: { online: number; total: number; kuery: string };
}

/**
 * The tiles of the insights panel, most severe first. A tile with nothing to show is left out, so
 * the panel only lists what needs attention.
 */
export const buildInsightTiles = (counts: InsightCounts): InsightTile[] => {
  const tiles: InsightTile[] = [];

  const issues = counts.failedUpgrades + counts.unhealthy + counts.stuckUpgrades;
  if (issues > 0) {
    // Listing the issues starts with the most severe kind there is
    const action: InsightAction =
      counts.failedUpgrades > 0
        ? { type: 'kuery', kuery: FAILED_UPGRADES_KUERY }
        : counts.unhealthy > 0
          ? { type: 'status', status: 'unhealthy' }
          : { type: 'kuery', kuery: STUCK_UPGRADES_KUERY };

    tiles.push({
      id: 'issues',
      count: issues,
      unhealthy: counts.unhealthy,
      failedUpgrades: counts.failedUpgrades,
      stuckUpgrades: counts.stuckUpgrades,
      action,
    });
  }

  if (counts.behindAgents > 0) {
    tiles.push({
      id: 'upgradeAvailable',
      count: counts.behindAgents,
      versions: counts.behindVersions,
      oldestVersion: counts.oldestBehindVersion,
      action: { type: 'byVersion', behindLatestOnly: true },
    });
  }

  if (counts.outOfSync > 0) {
    tiles.push({
      id: 'outOfSync',
      count: counts.outOfSync,
      action: { type: 'kuery', kuery: counts.outOfSyncKuery },
    });
  }

  if (counts.offline > 0) {
    tiles.push({
      id: 'offline',
      count: counts.offline,
      oldestCheckin: counts.oldestOfflineCheckin,
      action: { type: 'kuery', kuery: LONG_OFFLINE_KUERY },
    });
  }

  const { fleetServer } = counts;
  if (fleetServer && fleetServer.total > 0 && fleetServer.online < fleetServer.total) {
    tiles.push({
      id: 'fleetServer',
      // The Fleet Servers that are not online
      count: fleetServer.total - fleetServer.online,
      online: fleetServer.online,
      total: fleetServer.total,
      action: { type: 'kuery', kuery: fleetServer.kuery },
    });
  }

  return tiles;
};
