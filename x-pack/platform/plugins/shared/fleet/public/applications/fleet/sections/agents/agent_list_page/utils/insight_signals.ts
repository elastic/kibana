/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildPolicyBaseIdsWithFallbackKuery } from '../../../../../../../common/services';
import { AGENTS_PREFIX } from '../../../../constants';

/**
 * The queries behind the fleet insights, except the counts by status, which come from the status
 * summary of the agents API. The queries below only use stored fields, never `status`: the status
 * is computed by a script on every agent, which is too costly for counts that refresh all the time.
 */

/** Agents whose last upgrade failed. */
export const FAILED_UPGRADES_KUERY = `${AGENTS_PREFIX}.upgrade_details.state : "UPG_FAILED"`;

/** Agents that rolled back by themselves to the version they had, because the upgrade failed. */
export const ROLLED_BACK_UPGRADES_KUERY = `${AGENTS_PREFIX}.upgrade_details.state : "UPG_ROLLBACK"`;

/** Agents that can still be rolled back to the version they had before their last upgrade. */
export const ROLLBACK_AVAILABLE_KUERY = `${AGENTS_PREFIX}.upgrade.rollbacks.valid_until > now`;

/** Hours after which an upgrade that did not finish is considered stuck. */
export const STUCK_UPGRADE_HOURS = 2;

/**
 * Agents that started an upgrade a while ago and never finished it. An upgrade that failed is not
 * stuck: it is counted with the failed upgrades.
 */
export const STUCK_UPGRADES_KUERY = `${AGENTS_PREFIX}.upgrade_started_at < now-${STUCK_UPGRADE_HOURS}h and not ${AGENTS_PREFIX}.upgraded_at : * and not ${AGENTS_PREFIX}.upgrade_details.state : ("UPG_FAILED" or "UPG_ROLLBACK")`;

/**
 * Agents whose upgrade failed, was rolled back or got stuck. Wrapped, so it can be added to a
 * search with `and`.
 */
export const UPGRADE_PROBLEMS_KUERY = `((${FAILED_UPGRADES_KUERY}) or (${ROLLED_BACK_UPGRADES_KUERY}) or (${STUCK_UPGRADES_KUERY}))`;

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

/**
 * Agents on the given policies, the hosted ones. Wrapped, so it can be added to a search with `and`
 * and negated. Returns an empty query when there is no policy.
 */
export const buildHostedKuery = (policyIds: string[]): string =>
  policyIds.length === 0
    ? ''
    : `(${buildPolicyBaseIdsWithFallbackKuery(
        policyIds,
        `${AGENTS_PREFIX}.policy_base_id`,
        `${AGENTS_PREFIX}.policy_id`
      )})`;

/** What happens when a tile is clicked. */
export type InsightAction =
  /** List the agents matching a query. */
  | { type: 'kuery'; kuery: string }
  /** List the agents with one of the given statuses. */
  | { type: 'status'; statuses: string[] }
  /** Open the "By version" view, listing only the versions behind the latest one. */
  | { type: 'byVersion'; behindLatestOnly: boolean };

/** The tiles that count the agents by status, in the order they are shown. */
export const STATUS_TILE_IDS = [
  'enrolled',
  'healthy',
  'unhealthy',
  'offline',
  'updating',
  'inactive',
] as const;

export type StatusInsightTileId = (typeof STATUS_TILE_IDS)[number];

export type InsightTileId =
  | StatusInsightTileId
  | 'upgradeProblems'
  | 'upgradeAvailable'
  | 'rollbackAvailable'
  | 'outOfSync'
  | 'userManaged'
  | 'hosted';

/** The statuses of the agents that are enrolled: all of them but the unenrolled ones. */
export const ENROLLED_STATUSES = [
  'healthy',
  'unhealthy',
  'orphaned',
  'updating',
  'offline',
  'inactive',
];

interface BaseInsightTile {
  id: InsightTileId;
  count: number;
  action: InsightAction;
}

export interface StatusInsightTile extends BaseInsightTile {
  id: StatusInsightTileId;
  /** The enrolled agents, which the percentage is taken of. */
  total: number;
}

export interface UpgradeProblemsInsightTile extends BaseInsightTile {
  id: 'upgradeProblems';
  failedUpgrades: number;
  rolledBackUpgrades: number;
  stuckUpgrades: number;
}

export interface UpgradeAvailableInsightTile extends BaseInsightTile {
  id: 'upgradeAvailable';
  /** Minor versions that have agents behind the latest version. */
  versions: number;
  /** The oldest of them, for example `8.19.x`. */
  oldestVersion?: string;
}

export interface RollbackAvailableInsightTile extends BaseInsightTile {
  id: 'rollbackAvailable';
}

export interface OutOfSyncInsightTile extends BaseInsightTile {
  id: 'outOfSync';
}

/** Agents on hosted policies, which Fleet manages, and the others, which the user manages. */
export interface PolicyKindInsightTile extends BaseInsightTile {
  id: 'userManaged' | 'hosted';
  /** The agents on hosted policies and the others together, which the percentage is taken of. */
  total: number;
}

export type InsightTile =
  | StatusInsightTile
  | PolicyKindInsightTile
  | UpgradeProblemsInsightTile
  | UpgradeAvailableInsightTile
  | RollbackAvailableInsightTile
  | OutOfSyncInsightTile;

export const isStatusInsightTile = (tile: InsightTile): tile is StatusInsightTile =>
  (STATUS_TILE_IDS as readonly string[]).includes(tile.id);

/** Number of agents by status. They do not follow the Status filter of the list, the others do. */
export type StatusCounts = Record<StatusInsightTileId, number>;

export interface InsightCounts {
  statuses: StatusCounts;
  failedUpgrades: number;
  rolledBackUpgrades: number;
  stuckUpgrades: number;
  /** Agents that can be rolled back. Always 0 when the rollback is not available. */
  rollbackAvailable: number;
  outOfSync: number;
  /** The query that lists the agents counted in `outOfSync`. */
  outOfSyncKuery: string;
  /** Agents on hosted policies and the others, with the query that lists the hosted ones. */
  hostedAgents: number;
  userManagedAgents: number;
  hostedKuery: string;
  /** Agents behind the latest version, and the minor versions they are on. */
  behindAgents: number;
  behindVersions: number;
  oldestBehindVersion?: string;
}

/**
 * The tiles come in groups, drawn apart: the agents by status, then the policies, then the
 * upgrades. The order of each group is the order of the tiles.
 */
export const INSIGHT_TILE_GROUPS: ReadonlyArray<readonly InsightTileId[]> = [
  ['enrolled', 'healthy', 'unhealthy', 'inactive', 'offline'],
  ['userManaged', 'outOfSync', 'hosted'],
  ['upgradeAvailable', 'rollbackAvailable', 'updating', 'upgradeProblems'],
];

export const INSIGHT_TILE_ORDER: readonly InsightTileId[] = INSIGHT_TILE_GROUPS.flat();

/** The tiles of the insights panel. A tile with nothing to show is left out. */
export const buildInsightTiles = (counts: InsightCounts): InsightTile[] => {
  const tiles: InsightTile[] = [];

  for (const id of STATUS_TILE_IDS) {
    const count = counts.statuses[id];
    if (count > 0) {
      tiles.push({
        id,
        count,
        total: counts.statuses.enrolled,
        action: { type: 'status', statuses: id === 'enrolled' ? ENROLLED_STATUSES : [id] },
      });
    }
  }

  // The three are different agents, so the number is the number of agents listed
  const upgradeProblems = counts.failedUpgrades + counts.rolledBackUpgrades + counts.stuckUpgrades;
  if (upgradeProblems > 0) {
    tiles.push({
      id: 'upgradeProblems',
      count: upgradeProblems,
      failedUpgrades: counts.failedUpgrades,
      rolledBackUpgrades: counts.rolledBackUpgrades,
      stuckUpgrades: counts.stuckUpgrades,
      action: { type: 'kuery', kuery: UPGRADE_PROBLEMS_KUERY },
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

  if (counts.rollbackAvailable > 0) {
    tiles.push({
      id: 'rollbackAvailable',
      count: counts.rollbackAvailable,
      action: { type: 'kuery', kuery: ROLLBACK_AVAILABLE_KUERY },
    });
  }

  // The agents the user manages are all of them when no policy is hosted, so that is shown too
  if (counts.hostedAgents > 0) {
    tiles.push({
      id: 'hosted',
      count: counts.hostedAgents,
      total: counts.hostedAgents + counts.userManagedAgents,
      action: { type: 'kuery', kuery: counts.hostedKuery },
    });
  }
  if (counts.userManagedAgents > 0) {
    tiles.push({
      id: 'userManaged',
      count: counts.userManagedAgents,
      total: counts.hostedAgents + counts.userManagedAgents,
      action: {
        type: 'kuery',
        kuery: counts.hostedKuery ? `not ${counts.hostedKuery}` : '',
      },
    });
  }

  return tiles.sort((a, b) => INSIGHT_TILE_ORDER.indexOf(a.id) - INSIGHT_TILE_ORDER.indexOf(b.id));
};
