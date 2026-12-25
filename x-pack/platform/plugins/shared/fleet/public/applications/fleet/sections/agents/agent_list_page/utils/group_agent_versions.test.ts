/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentStatus } from '../../../../../../../common/types';

import {
  buildGroupKuery,
  buildUpgradeKuery,
  buildVersionKuery,
  combineKuery,
  countAgentsBehind,
  groupAgentVersions,
  UNKNOWN_VERSION,
} from './group_agent_versions';

const item = (
  version: string,
  total: number,
  statuses: Partial<Record<AgentStatus, number>> = {}
) => ({
  version,
  total,
  statusSummary: {
    online: 0,
    error: 0,
    inactive: 0,
    offline: 0,
    updating: 0,
    unenrolled: 0,
    degraded: 0,
    enrolling: 0,
    unenrolling: 0,
    orphaned: 0,
    uninstalled: 0,
    ...statuses,
  } as Record<AgentStatus, number>,
});

describe('groupAgentVersions', () => {
  it('returns no groups for an empty summary', () => {
    expect(groupAgentVersions([], '9.2.1')).toEqual([]);
  });

  it('groups patch versions under their minor version, newest first', () => {
    const groups = groupAgentVersions(
      [
        item('9.1.2', 110),
        item('8.19.5', 150),
        item('9.2.1', 760),
        item('9.1.10', 5),
        item('9.1.3', 180),
      ],
      '9.2.1'
    );

    expect(groups.map((group) => group.label)).toEqual(['9.2.x', '9.1.x', '8.19.x']);
    expect(groups[1].patches.map((patch) => patch.key)).toEqual(['9.1.10', '9.1.3', '9.1.2']);
    expect(groups[1].total).toBe(295);
  });

  it('merges snapshot and build suffixes into the base version and keeps the raw versions', () => {
    const [group] = groupAgentVersions(
      [item('9.1.2', 10, { online: 10 }), item('9.1.2-SNAPSHOT', 2, { offline: 2 })],
      '9.2.1'
    );

    expect(group.patches).toHaveLength(1);
    expect(group.patches[0]).toMatchObject({ key: '9.1.2', total: 12 });
    expect(group.patches[0].rawVersions).toEqual(['9.1.2', '9.1.2-SNAPSHOT']);
    expect(group.patches[0].statusSummary).toMatchObject({ online: 10, offline: 2 });
  });

  it('adds the status counts of the patches up to the minor group', () => {
    const [group] = groupAgentVersions(
      [item('9.1.3', 5, { online: 3, error: 2 }), item('9.1.2', 4, { online: 1, updating: 3 })],
      '9.2.1'
    );

    expect(group.statusSummary).toMatchObject({ online: 4, error: 2, updating: 3 });
  });

  it('puts agents without a valid version in an unknown group, last', () => {
    const groups = groupAgentVersions(
      [item(UNKNOWN_VERSION, 40), item('not-a-version', 2), item('9.2.1', 10)],
      '9.2.1'
    );

    const unknown = groups[groups.length - 1];
    expect(unknown).toMatchObject({
      isUnknown: true,
      total: 42,
      includesMissingVersion: true,
      rawVersions: ['not-a-version'],
    });
    expect(unknown.isBehind).toBe(false);
  });

  it('flags the versions behind the latest one', () => {
    const groups = groupAgentVersions(
      [item('9.2.1', 10), item('9.2.0', 3), item('9.1.3', 4), item('9.3.0', 1)],
      '9.2.1'
    );
    const byKey = Object.fromEntries(groups.map((group) => [group.key, group]));

    expect(byKey['9.3']).toMatchObject({ isBehind: false, isLatest: true });
    expect(byKey['9.2']).toMatchObject({ isBehind: true, isLatest: false, behindTotal: 3 });
    expect(byKey['9.2'].patches.map((patch) => [patch.key, patch.isBehind])).toEqual([
      ['9.2.1', false],
      ['9.2.0', true],
    ]);
    expect(byKey['9.1']).toMatchObject({ isBehind: true, behindTotal: 4 });
    expect(countAgentsBehind(groups)).toBe(7);
  });

  it('does not flag anything when the latest version is unknown', () => {
    const groups = groupAgentVersions([item('9.1.3', 4)], undefined);

    expect(groups[0]).toMatchObject({ isBehind: false, isLatest: false, behindTotal: 0 });
    expect(groups[0].patches[0]).toMatchObject({ isBehind: false, isLatest: false });
  });
});

describe('buildVersionKuery', () => {
  it('lists the exact versions', () => {
    expect(buildVersionKuery(['9.1.2', '9.1.2-SNAPSHOT'])).toBe(
      'fleet-agents.local_metadata.elastic.agent.version : ("9.1.2" or "9.1.2-SNAPSHOT")'
    );
  });

  it('matches agents without a version', () => {
    expect(buildVersionKuery([], { includesMissingVersion: true })).toBe(
      'not fleet-agents.local_metadata.elastic.agent.version : *'
    );
  });

  it('combines listed versions and missing versions', () => {
    expect(buildVersionKuery(['x'], { includesMissingVersion: true })).toBe(
      '(fleet-agents.local_metadata.elastic.agent.version : ("x") or not fleet-agents.local_metadata.elastic.agent.version : *)'
    );
  });

  it('escapes quotes and backslashes in versions', () => {
    expect(buildVersionKuery(['a"b\\c'])).toContain('("a\\"b\\\\c")');
  });

  it('returns an empty clause when there is nothing to match', () => {
    expect(buildVersionKuery([])).toBe('');
  });
});

describe('buildGroupKuery', () => {
  it('builds the clause of a minor group from all its patch versions', () => {
    const [group] = groupAgentVersions([item('9.1.3', 1), item('9.1.2', 1)], '9.2.1');

    expect(buildGroupKuery(group)).toBe(
      'fleet-agents.local_metadata.elastic.agent.version : ("9.1.3" or "9.1.2")'
    );
  });

  it('builds the clause of the unknown group', () => {
    const groups = groupAgentVersions([item(UNKNOWN_VERSION, 1)], '9.2.1');

    expect(buildGroupKuery(groups[0])).toBe(
      'not fleet-agents.local_metadata.elastic.agent.version : *'
    );
  });
});

describe('buildUpgradeKuery', () => {
  it('only targets the versions behind the latest one in a minor group', () => {
    const groups = groupAgentVersions(
      [item('9.2.1', 5), item('9.2.0', 3), item('9.2.0-SNAPSHOT', 1)],
      '9.2.1'
    );

    expect(buildUpgradeKuery(groups[0])).toBe(
      'fleet-agents.local_metadata.elastic.agent.version : ("9.2.0" or "9.2.0-SNAPSHOT")'
    );
  });

  it('targets a whole patch group that is behind', () => {
    const [group] = groupAgentVersions([item('9.1.3', 5)], '9.2.1');

    expect(buildUpgradeKuery(group.patches[0])).toBe(
      'fleet-agents.local_metadata.elastic.agent.version : ("9.1.3")'
    );
  });

  it('is empty when nothing is behind', () => {
    const [group] = groupAgentVersions([item('9.2.1', 5)], '9.2.1');

    expect(buildUpgradeKuery(group)).toBe('');
    expect(buildUpgradeKuery(group.patches[0])).toBe('');
  });

  it('is empty when the latest version is unknown', () => {
    const [group] = groupAgentVersions([item('9.1.3', 5)], undefined);

    expect(buildUpgradeKuery(group)).toBe('');
  });
});

describe('combineKuery', () => {
  it('returns the clause when there is no base query', () => {
    expect(combineKuery(undefined, 'a:1')).toBe('a:1');
    expect(combineKuery('  ', 'a:1')).toBe('a:1');
  });

  it('returns the base query when there is no clause', () => {
    expect(combineKuery('b:2', '')).toBe('b:2');
  });

  it('wraps the base query so an `or` in it cannot escape the clause', () => {
    expect(combineKuery('b:2 or c:3', 'a:1')).toBe('(b:2 or c:3) and a:1');
  });
});
