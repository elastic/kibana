/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InsightCounts } from './insight_signals';
import {
  buildInsightTiles,
  buildOutOfSyncKuery,
  FAILED_UPGRADES_KUERY,
  LONG_OFFLINE_KUERY,
  MAX_OUT_OF_SYNC_KUERY_LENGTH,
  MAX_OUT_OF_SYNC_POLICIES,
  STUCK_UPGRADES_KUERY,
  UPGRADE_PROBLEMS_KUERY,
} from './insight_signals';

const noCounts: InsightCounts = {
  healthy: 0,
  totalAgents: 0,
  unhealthy: 0,
  failedUpgrades: 0,
  stuckUpgrades: 0,
  outOfSync: 0,
  outOfSyncKuery: '',
  offline: 0,
  behindAgents: 0,
  behindVersions: 0,
};

describe('insight queries', () => {
  it('uses stored fields only, never the status that a script computes', () => {
    for (const kuery of [FAILED_UPGRADES_KUERY, STUCK_UPGRADES_KUERY, LONG_OFFLINE_KUERY]) {
      expect(kuery).not.toMatch(/status\s*:/);
    }
  });

  it('matches upgrades that failed, got stuck, and agents offline for long', () => {
    expect(FAILED_UPGRADES_KUERY).toBe('fleet-agents.upgrade_details.state : "UPG_FAILED"');
    expect(STUCK_UPGRADES_KUERY).toBe(
      'fleet-agents.upgrade_started_at < now-2h and not fleet-agents.upgraded_at : * and not fleet-agents.upgrade_details.state : "UPG_FAILED"'
    );
    expect(LONG_OFFLINE_KUERY).toBe('fleet-agents.last_checkin < now-7d');
  });
});

describe('UPGRADE_PROBLEMS_KUERY', () => {
  it('matches the failed or the stuck upgrades, wrapped to be added with `and`', () => {
    expect(UPGRADE_PROBLEMS_KUERY).toBe(
      `((${FAILED_UPGRADES_KUERY}) or (${STUCK_UPGRADES_KUERY}))`
    );
  });
});

describe('buildOutOfSyncKuery', () => {
  const ids = (kuery: string) => [...kuery.matchAll(/"(policy-\d+)"/g)].map((match) => match[1]);

  it('compares the revision of the agents with the revision of their policy', () => {
    const kuery = buildOutOfSyncKuery([
      { id: 'policy-a', revision: 3 },
      { id: 'policy-b', revision: 2 },
    ]);

    expect(kuery).toBe(
      '(' +
        '((fleet-agents.policy_base_id:(policy-a) or (fleet-agents.policy_id:(policy-a) and not fleet-agents.policy_base_id:*)) and fleet-agents.policy_revision_idx < 3)' +
        ' or ' +
        '((fleet-agents.policy_base_id:(policy-b) or (fleet-agents.policy_id:(policy-b) and not fleet-agents.policy_base_id:*)) and fleet-agents.policy_revision_idx < 2)' +
        ')'
    );
  });

  it('uses one clause for the policies that share a revision', () => {
    const kuery = buildOutOfSyncKuery([
      { id: 'policy-a', revision: 3 },
      { id: 'policy-b', revision: 3 },
      { id: 'policy-c', revision: 3 },
    ]);

    expect(kuery.match(/policy_revision_idx < 3/g)).toHaveLength(1);
    expect(kuery).toContain('fleet-agents.policy_base_id:(policy-a or policy-b or policy-c)');
  });

  it('skips the policies at revision 1: none of their agents can be behind', () => {
    expect(buildOutOfSyncKuery([{ id: 'policy-a', revision: 1 }])).toBe('');
  });

  it('skips the policies that have no revision', () => {
    expect(buildOutOfSyncKuery([{ id: 'policy-a' }])).toBe('');
  });

  it('is empty when there is no policy', () => {
    expect(buildOutOfSyncKuery([])).toBe('');
  });

  it('escapes the ids of the policies', () => {
    expect(buildOutOfSyncKuery([{ id: 'a:b', revision: 2 }])).toContain('a\\:b');
  });

  it('checks a limited number of policies', () => {
    const policies = Array.from({ length: MAX_OUT_OF_SYNC_POLICIES + 20 }, (_, index) => ({
      id: `policy-${index}`,
      revision: 2,
    }));

    expect(new Set(ids(buildOutOfSyncKuery(policies).replace(/\(([^()]*)\)/g, '"$1"'))).size).toBe(
      0
    );
    expect(buildOutOfSyncKuery(policies)).not.toContain(`policy-${MAX_OUT_OF_SYNC_POLICIES}`);
  });

  it('keeps the query short enough to be sent, leaving out the last policies', () => {
    // Policies with long ids and as many revisions as policies: the worst case for the length
    const policies = Array.from({ length: MAX_OUT_OF_SYNC_POLICIES }, (_, index) => ({
      id: `${'policy-with-a-long-id-'.repeat(2)}${index}`,
      revision: index + 2,
    }));

    const kuery = buildOutOfSyncKuery(policies);

    expect(kuery.length).toBeGreaterThan(0);
    expect(kuery.length).toBeLessThanOrEqual(MAX_OUT_OF_SYNC_KUERY_LENGTH);
    expect(kuery).toContain(policies[0].id);
    expect(kuery).not.toContain(policies[MAX_OUT_OF_SYNC_POLICIES - 1].id);
  });

  it('fits the policies of a typical fleet that share a revision', () => {
    // 40 policies with agents: a few dozen is already a large number of policies in use
    const policies = Array.from({ length: 40 }, (_, index) => ({
      id: `7890a877-fb2f-450a-9304-f36566fa${String(index).padStart(4, '0')}`,
      revision: 3,
    }));

    const kuery = buildOutOfSyncKuery(policies);

    expect(kuery.length).toBeLessThanOrEqual(MAX_OUT_OF_SYNC_KUERY_LENGTH);
    expect(kuery).toContain(policies[39].id);
  });
});

describe('buildInsightTiles', () => {
  it('has no tile when there is nothing to show', () => {
    expect(buildInsightTiles(noCounts)).toEqual([]);
  });

  it('has a first tile for the healthy agents, that lists them by status', () => {
    const tiles = buildInsightTiles({ ...noCounts, healthy: 100, totalAgents: 283, unhealthy: 5 });

    expect(tiles.map((tile) => tile.id)).toEqual(['healthy', 'unhealthy']);
    expect(tiles[1]).toMatchObject({ id: 'unhealthy', count: 5, total: 283 });
    expect(tiles[0]).toEqual({
      id: 'healthy',
      count: 100,
      total: 283,
      action: { type: 'status', status: 'healthy' },
    });
  });

  it('has no healthy tile when no agent is healthy', () => {
    expect(buildInsightTiles({ ...noCounts, unhealthy: 5 }).map((tile) => tile.id)).toEqual([
      'unhealthy',
    ]);
  });

  it('has a tile for the unhealthy agents that lists them by status', () => {
    const [tile] = buildInsightTiles({ ...noCounts, unhealthy: 72, behindAgents: 100 });

    expect(tile).toEqual({
      id: 'unhealthy',
      count: 72,
      total: 0,
      action: { type: 'status', status: 'unhealthy' },
    });
  });

  it('has a separate tile for the failed and stuck upgrades, which lists both', () => {
    const tiles = buildInsightTiles({
      ...noCounts,
      unhealthy: 72,
      failedUpgrades: 5,
      stuckUpgrades: 4,
    });

    expect(tiles.map((tile) => tile.id)).toEqual(['unhealthy', 'upgradeProblems']);
    expect(tiles[1]).toEqual({
      id: 'upgradeProblems',
      // Failed and stuck upgrades are different agents: the number is the number listed
      count: 9,
      failedUpgrades: 5,
      stuckUpgrades: 4,
      action: { type: 'kuery', kuery: UPGRADE_PROBLEMS_KUERY },
    });
  });

  it('does not mix the unhealthy agents with the upgrade problems', () => {
    expect(buildInsightTiles({ ...noCounts, failedUpgrades: 2 }).map((tile) => tile.id)).toEqual([
      'upgradeProblems',
    ]);
    expect(buildInsightTiles({ ...noCounts, unhealthy: 2 }).map((tile) => tile.id)).toEqual([
      'unhealthy',
    ]);
  });

  it('leaves out the tiles that count nothing', () => {
    const tiles = buildInsightTiles({
      ...noCounts,
      offline: 12,
      oldestOfflineCheckin: '2026-11-01T00:00:00Z',
    });

    expect(tiles.map((tile) => tile.id)).toEqual(['offline']);
    expect(tiles[0]).toMatchObject({
      count: 12,
      oldestCheckin: '2026-11-01T00:00:00Z',
      action: { type: 'kuery', kuery: LONG_OFFLINE_KUERY },
    });
  });

  it('opens the by version view from the upgrade available tile', () => {
    const [tile] = buildInsightTiles({
      ...noCounts,
      behindAgents: 440,
      behindVersions: 2,
      oldestBehindVersion: '8.19.x',
    });

    expect(tile).toMatchObject({
      id: 'upgradeAvailable',
      count: 440,
      versions: 2,
      oldestVersion: '8.19.x',
      action: { type: 'byVersion', behindLatestOnly: true },
    });
  });

  it('lists the out of sync agents with the query that counted them', () => {
    const [tile] = buildInsightTiles({ ...noCounts, outOfSync: 17, outOfSyncKuery: '(a)' });

    expect(tile).toMatchObject({
      id: 'outOfSync',
      count: 17,
      action: { type: 'kuery', kuery: '(a)' },
    });
  });

  it('orders the tiles from the most severe', () => {
    const tiles = buildInsightTiles({
      healthy: 1,
      totalAgents: 8,
      unhealthy: 1,
      failedUpgrades: 0,
      stuckUpgrades: 0,
      outOfSync: 1,
      outOfSyncKuery: '(a)',
      offline: 1,
      behindAgents: 1,
      behindVersions: 1,
    });

    expect(tiles.map((tile) => tile.id)).toEqual([
      'healthy',
      'unhealthy',
      'upgradeAvailable',
      'outOfSync',
      'offline',
    ]);
  });
});
