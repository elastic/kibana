/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ClaimGroupResolver, DEFAULT_GROUP } from './claim_groups';

describe('ClaimGroupResolver', () => {
  it('matches the longest prefix when more than one applies', () => {
    const resolver = new ClaimGroupResolver({
      fleet: { prefixes: ['fleet:'] },
      fleetSync: { prefixes: ['fleet:sync'] },
    });
    expect(resolver.getGroup('fleet:sync-integrations-task')).toBe('fleetSync');
    expect(resolver.getGroup('fleet:setup')).toBe('fleet');
  });

  it('falls back to the default group when nothing matches', () => {
    const resolver = new ClaimGroupResolver({
      alerting: { prefixes: ['alerting:'] },
    });
    expect(resolver.getGroup('unrelated_task')).toBe(DEFAULT_GROUP);
  });

  it('memoizes resolved types', () => {
    const resolver = new ClaimGroupResolver({ alerting: { prefixes: ['alerting:'] } });
    expect(resolver.getGroup('alerting:foo')).toBe('alerting');
    // second call should hit the cache path and return the same answer
    expect(resolver.getGroup('alerting:foo')).toBe('alerting');
  });

  it('lists every configured group plus the default group', () => {
    const resolver = new ClaimGroupResolver({
      alerting: { prefixes: ['alerting:'] },
      actions: { prefixes: ['actions:'] },
    });
    expect(resolver.getGroupNames().sort()).toEqual(['actions', 'alerting', DEFAULT_GROUP].sort());
  });

  it('does not duplicate an explicitly configured default group', () => {
    const resolver = new ClaimGroupResolver({
      alerting: { prefixes: ['alerting:'] },
      [DEFAULT_GROUP]: { prefixes: [] },
    });
    expect(resolver.getGroupNames().filter((name) => name === DEFAULT_GROUP)).toHaveLength(1);
  });

  it('filters a list of task types down to the ones in a group', () => {
    const resolver = new ClaimGroupResolver({
      alerting: { prefixes: ['alerting:'] },
      actions: { prefixes: ['actions:'] },
    });
    expect(
      resolver.filterTypesByGroup(
        ['alerting:foo', 'alerting:bar', 'actions:.email', 'workflow:run'],
        'alerting'
      )
    ).toEqual(['alerting:foo', 'alerting:bar']);
    expect(resolver.filterTypesByGroup(['workflow:run'], 'actions')).toEqual([]);
  });

  it('uses the default claim groups when none are given', () => {
    const resolver = new ClaimGroupResolver();
    expect(resolver.getGroup('alerting:siem.eqlRule')).toBe('alerting');
    expect(resolver.getGroup('alerting_v2:dispatcher')).toBe('actions');
    expect(resolver.getGroup('actions:.slack')).toBe('actions');
    expect(resolver.getGroup('workflow:run')).toBe('workflows');
    expect(resolver.getGroup('agent-builder:run-agent')).toBe('agents');
    expect(resolver.getGroup('report:execute')).toBe('reporting');
    expect(resolver.getGroup('fleet:setup')).toBe('fleet');
    expect(resolver.getGroup('entity_store:v2:resilience_task')).toBe('entity_analytics');
    expect(resolver.getGroup('some_unlisted_task')).toBe(DEFAULT_GROUP);
  });
});
