/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InsightCounts } from './insight_signals';
import {
  buildHostedKuery,
  buildInsightTiles,
  buildOutOfSyncKuery,
  ENROLLED_STATUSES,
  FAILED_UPGRADES_KUERY,
  ROLLBACK_AVAILABLE_KUERY,
  ROLLED_BACK_UPGRADES_KUERY,
  isStatusInsightTile,
  MAX_OUT_OF_SYNC_KUERY_LENGTH,
  MAX_OUT_OF_SYNC_POLICIES,
  STATUS_TILE_IDS,
  STUCK_UPGRADES_KUERY,
  UPGRADE_PROBLEMS_KUERY,
} from './insight_signals';

const noStatuses = {
  enrolled: 0,
  healthy: 0,
  unhealthy: 0,
  offline: 0,
  updating: 0,
  inactive: 0,
};

const noCounts: InsightCounts = {
  statuses: noStatuses,
  failedUpgrades: 0,
  rolledBackUpgrades: 0,
  stuckUpgrades: 0,
  rollbackAvailable: 0,
  outOfSync: 0,
  outOfSyncKuery: '',
  hostedAgents: 0,
  userManagedAgents: 0,
  hostedKuery: '',
  behindAgents: 0,
  behindVersions: 0,
};

describe('insight queries', () => {
  it('uses stored fields only, never the status that a script computes', () => {
    for (const kuery of [FAILED_UPGRADES_KUERY, STUCK_UPGRADES_KUERY]) {
      expect(kuery).not.toMatch(/status\s*:/);
    }
  });

  it('matches upgrades that failed or got stuck', () => {
    expect(FAILED_UPGRADES_KUERY).toBe('fleet-agents.upgrade_details.state : "UPG_FAILED"');
    expect(STUCK_UPGRADES_KUERY).toBe(
      'fleet-agents.upgrade_started_at < now-2h and not fleet-agents.upgraded_at : * and not fleet-agents.upgrade_details.state : ("UPG_FAILED" or "UPG_ROLLBACK")'
    );
    expect(ROLLED_BACK_UPGRADES_KUERY).toBe('fleet-agents.upgrade_details.state : "UPG_ROLLBACK"');
    expect(ROLLBACK_AVAILABLE_KUERY).toBe('fleet-agents.upgrade.rollbacks.valid_until > now');
  });
});

describe('UPGRADE_PROBLEMS_KUERY', () => {
  it('matches the failed, rolled back or stuck upgrades, wrapped to be added with `and`', () => {
    expect(UPGRADE_PROBLEMS_KUERY).toBe(
      `((${FAILED_UPGRADES_KUERY}) or (${ROLLED_BACK_UPGRADES_KUERY}) or (${STUCK_UPGRADES_KUERY}))`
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
  const statuses = (overrides: Partial<typeof noStatuses>) => ({
    ...noStatuses,
    ...overrides,
  });

  it('has no tile when there is nothing to show', () => {
    expect(buildInsightTiles(noCounts)).toEqual([]);
  });

  it('has a tile for each status, in the order of the dashboard of the fleet', () => {
    const tiles = buildInsightTiles({
      ...noCounts,
      statuses: statuses({
        enrolled: 283,
        healthy: 99,
        unhealthy: 72,
        offline: 88,
        updating: 24,
        inactive: 10,
      }),
    });

    expect(tiles.map((tile) => tile.id)).toEqual([
      'enrolled',
      'healthy',
      'unhealthy',
      'inactive',
      'offline',
      'updating',
    ]);
    expect([...STATUS_TILE_IDS].sort()).toEqual(tiles.map((tile) => tile.id).sort());
  });

  it('counts each status out of the enrolled agents and lists the agents of that status', () => {
    const tiles = buildInsightTiles({
      ...noCounts,
      statuses: statuses({ enrolled: 283, healthy: 99, unhealthy: 72 }),
    });

    expect(tiles.find((tile) => tile.id === 'healthy')).toEqual({
      id: 'healthy',
      count: 99,
      total: 283,
      action: { type: 'status', statuses: ['healthy'] },
    });
    expect(tiles.find((tile) => tile.id === 'unhealthy')).toEqual({
      id: 'unhealthy',
      count: 72,
      total: 283,
      action: { type: 'status', statuses: ['unhealthy'] },
    });
  });

  it('lists all the enrolled agents from the enrolled tile, not the unenrolled ones', () => {
    const [tile] = buildInsightTiles({ ...noCounts, statuses: statuses({ enrolled: 5 }) });

    expect(tile).toMatchObject({
      id: 'enrolled',
      count: 5,
      action: { type: 'status', statuses: ENROLLED_STATUSES },
    });
    expect(ENROLLED_STATUSES).not.toContain('unenrolled');
  });

  it('leaves out the statuses no agent has', () => {
    const tiles = buildInsightTiles({
      ...noCounts,
      statuses: statuses({ enrolled: 10, healthy: 10 }),
    });

    expect(tiles.map((tile) => tile.id)).toEqual(['enrolled', 'healthy']);
  });

  it('has a tile for the failed, rolled back and stuck upgrades, that lists them all', () => {
    const tiles = buildInsightTiles({
      ...noCounts,
      failedUpgrades: 5,
      rolledBackUpgrades: 2,
      stuckUpgrades: 4,
    });

    expect(tiles).toEqual([
      {
        id: 'upgradeProblems',
        // Failed and stuck upgrades are different agents: the number is the number listed
        count: 11,
        failedUpgrades: 5,
        rolledBackUpgrades: 2,
        stuckUpgrades: 4,
        action: { type: 'kuery', kuery: UPGRADE_PROBLEMS_KUERY },
      },
    ]);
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

  it('has the hosted tile only when agents are on hosted policies', () => {
    // Without hosted policies, all the agents are managed by the user, and the tile lists them all
    expect(buildInsightTiles({ ...noCounts, userManagedAgents: 30 })).toEqual([
      { id: 'userManaged', count: 30, total: 30, action: { type: 'kuery', kuery: '' } },
    ]);

    const tiles = buildInsightTiles({
      ...noCounts,
      hostedAgents: 4,
      userManagedAgents: 26,
      hostedKuery: '(h)',
    });

    expect(tiles).toEqual([
      { id: 'userManaged', count: 26, total: 30, action: { type: 'kuery', kuery: 'not (h)' } },
      { id: 'hosted', count: 4, total: 30, action: { type: 'kuery', kuery: '(h)' } },
    ]);
  });

  it('builds the query of the hosted policies, empty when there is none', () => {
    expect(buildHostedKuery([])).toBe('');
    expect(buildHostedKuery(['a', 'b'])).toMatch(/^\(.*policy_base_id.*a.*b.*\)$/);
  });

  it('orders the tiles in groups: the statuses, the policies, the upgrades', () => {
    const tiles = buildInsightTiles({
      statuses: statuses({ enrolled: 8, healthy: 1, unhealthy: 1, offline: 1, updating: 1 }),
      failedUpgrades: 1,
      rolledBackUpgrades: 0,
      stuckUpgrades: 0,
      rollbackAvailable: 3,
      outOfSync: 1,
      outOfSyncKuery: '(a)',
      hostedAgents: 2,
      userManagedAgents: 6,
      hostedKuery: '(h)',
      behindAgents: 1,
      behindVersions: 1,
    });

    expect(tiles.map((tile) => tile.id)).toEqual([
      'enrolled',
      'healthy',
      'unhealthy',
      'offline',
      'userManaged',
      'outOfSync',
      'hosted',
      'upgradeAvailable',
      'rollbackAvailable',
      'updating',
      'upgradeProblems',
    ]);
  });

  it('has a tile for the agents that can be rolled back, that lists them', () => {
    expect(buildInsightTiles({ ...noCounts, rollbackAvailable: 6 })).toEqual([
      {
        id: 'rollbackAvailable',
        count: 6,
        action: { type: 'kuery', kuery: ROLLBACK_AVAILABLE_KUERY },
      },
    ]);
  });

  it('tells the tiles of the statuses from the others', () => {
    const tiles = buildInsightTiles({
      ...noCounts,
      statuses: statuses({ enrolled: 8, healthy: 8 }),
      behindAgents: 1,
      behindVersions: 1,
    });

    expect(tiles.filter(isStatusInsightTile).map((tile) => tile.id)).toEqual([
      'enrolled',
      'healthy',
    ]);
  });
});
