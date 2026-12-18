/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DependencyEdge } from '../../../../common/dependency_map';
import type {
  JoinDependencies,
  JoinEvent,
  JoinMember,
  JoinSettings,
  JoinSignal,
} from '../../../../common/join_candidates';
import { MINUTE_MS } from '../../../../common/time';
import { JOIN_SETTINGS } from './constants';
import { scoreJoinCandidates } from './score_join_candidates';

type ScoreParams = Parameters<typeof scoreJoinCandidates>[0];

const SOURCE = 'source-1';
const NOW = Date.UTC(2026, 11, 8, 12, 0);

const minutesAgo = (minutes: number): number => NOW - minutes * MINUTE_MS;

const service = (name: string, sourceId = SOURCE) => ({
  source_id: sourceId,
  entity: { type: 'service' as const, name },
});

const signalFor = (overrides: Partial<JoinSignal> = {}): JoinSignal => ({
  ...service('checkout'),
  bucket_end: NOW,
  ...overrides,
});

const memberOf = (name: string, overrides: Partial<JoinMember> = {}): JoinMember => ({
  ...service(name),
  last_seen: minutesAgo(5),
  ...overrides,
});

const eventOf = (
  eventId: string,
  members: JoinMember[],
  overrides: Partial<JoinEvent> = {}
): JoinEvent => ({
  event_id: eventId,
  created_at: minutesAgo(20),
  members,
  ...overrides,
});

const edge = (source: string, target: string): DependencyEdge => ({
  source,
  target,
  kind: 'ki',
  corroborated: false,
  observed_at: NOW,
});

const dependencies = (
  edges: DependencyEdge[],
  overrides: Partial<JoinDependencies> = {}
): JoinDependencies => ({ edges, coverage: 'complete', ...overrides });

const withWindows = (windows: Partial<JoinSettings['window_minutes']>): JoinSettings => ({
  ...JOIN_SETTINGS,
  window_minutes: { ...JOIN_SETTINGS.window_minutes, ...windows },
});

const joined = (params: ScoreParams) =>
  scoreJoinCandidates(params).candidates.map(({ event_id: eventId, relation, via }) => ({
    eventId,
    relation,
    via,
  }));

const eventIds = (params: ScoreParams) =>
  scoreJoinCandidates(params).candidates.map(({ event_id: eventId }) => eventId);

describe('scoreJoinCandidates', () => {
  describe('same_entity', () => {
    it.each(['service', 'dependency'] as const)('matches a member about the same %s', (type) => {
      const entity = { type, name: 'db' };
      expect(
        joined({
          signal: signalFor({ entity }),
          openEvents: [eventOf('a', [memberOf('x', { entity })])],
        })
      ).toEqual([{ eventId: 'a', relation: 'same_entity', via: 'db' }]);
    });

    it('never matches an alert rule, which joins only itself', () => {
      const entity = { type: 'alert_rule' as const, name: 'rule-1' };
      expect(
        joined({
          signal: signalFor({ entity }),
          openEvents: [eventOf('a', [memberOf('x', { entity })])],
        })
      ).toEqual([]);
    });

    it('does not match the same name in another source', () => {
      expect(
        joined({
          signal: signalFor(),
          openEvents: [eventOf('a', [memberOf('checkout', { source_id: 'source-2' })])],
        })
      ).toEqual([]);
    });

    it.each([
      [60, 1],
      [61, 0],
    ])('at %s minutes after the last activity it finds %s candidates', (minutes, count) => {
      const event = eventOf('a', [memberOf('checkout', { last_seen: minutesAgo(minutes) })], {
        created_at: minutesAgo(minutes + 10),
      });
      expect(eventIds({ signal: signalFor(), openEvents: [event] })).toHaveLength(count);
    });
  });

  describe('ki_edge', () => {
    it.each([
      ['the signal depends on the member', edge('checkout', 'payments')],
      ['the member depends on the signal', edge('payments', 'checkout')],
    ])('matches when %s', (_label, anEdge) => {
      expect(
        joined({
          signal: signalFor(),
          openEvents: [eventOf('a', [memberOf('payments')])],
          dependencies: dependencies([anEdge]),
        })
      ).toEqual([{ eventId: 'a', relation: 'ki_edge', via: 'payments' }]);
    });

    it('does not follow two hops', () => {
      expect(
        joined({
          signal: signalFor(),
          openEvents: [eventOf('a', [memberOf('db')])],
          dependencies: dependencies([edge('checkout', 'payments'), edge('payments', 'db')]),
        })
      ).toEqual([]);
    });

    it.each([
      [30, 1],
      [31, 0],
    ])('at %s minutes after the last activity it finds %s candidates', (minutes, count) => {
      const event = eventOf('a', [memberOf('payments', { last_seen: minutesAgo(minutes) })]);
      expect(
        eventIds({
          signal: signalFor(),
          openEvents: [event],
          dependencies: dependencies([edge('checkout', 'payments')]),
        })
      ).toHaveLength(count);
    });
  });

  describe('shared_dependency', () => {
    it('matches a target both depend on', () => {
      expect(
        joined({
          signal: signalFor(),
          openEvents: [eventOf('a', [memberOf('search')])],
          dependencies: dependencies([edge('checkout', 'redis'), edge('search', 'redis')]),
        })
      ).toEqual([{ eventId: 'a', relation: 'shared_dependency', via: 'redis' }]);
    });

    it('does not match a caller of both', () => {
      expect(
        joined({
          signal: signalFor(),
          openEvents: [eventOf('a', [memberOf('search')])],
          dependencies: dependencies([edge('gateway', 'checkout'), edge('gateway', 'search')]),
        })
      ).toEqual([]);
    });

    it.each([
      [10, 1],
      [11, 0],
    ])('with %s services depending on the target it finds %s candidates', (callers, count) => {
      const others = Array.from({ length: callers - 2 }, (_, index) =>
        edge(`other-${index}`, 'redis')
      );
      expect(
        eventIds({
          signal: signalFor(),
          openEvents: [eventOf('a', [memberOf('search')])],
          dependencies: dependencies([
            edge('checkout', 'redis'),
            edge('search', 'redis'),
            ...others,
          ]),
        })
      ).toHaveLength(count);
    });
  });

  // A knowledge indicator linking several nodes has the source as entity, so its nodes carry the relations.
  describe('signals that name nodes', () => {
    const sourceEntity = { type: 'source' as const, name: SOURCE };
    const aboutNodes = (...nodes: string[]) => ({ entity: sourceEntity, nodes });

    it.each([
      {
        name: 'the one node a signal names is its same entity when a service member names it too',
        signal: aboutNodes('gateway'),
        member: { nodes: ['gateway'] },
        edges: [],
        expected: [{ eventId: 'a', relation: 'same_entity', via: 'gateway' }],
      },
      {
        name: 'a source-level member naming the node says nothing about the service, so it is a shared node',
        signal: aboutNodes('gateway'),
        member: aboutNodes('gateway'),
        edges: [],
        expected: [{ eventId: 'a', relation: 'shared_node', via: 'gateway' }],
      },
      {
        name: 'a node both name is only a shared node when the signal names several',
        signal: aboutNodes('checkout', 'gateway'),
        member: aboutNodes('gateway'),
        edges: [],
        expected: [{ eventId: 'a', relation: 'shared_node', via: 'gateway' }],
      },
      {
        name: 'a service signal that also names a node has two nodes, so a shared one is a shared node',
        signal: { nodes: ['gateway'] },
        member: { nodes: ['gateway'] },
        edges: [],
        expected: [{ eventId: 'a', relation: 'shared_node', via: 'gateway' }],
      },
      {
        name: 'an edge between a node of each is a KI edge, either direction',
        signal: aboutNodes('checkout', 'gateway'),
        member: aboutNodes('tenant-router'),
        edges: [edge('gateway', 'tenant-router')],
        expected: [{ eventId: 'a', relation: 'ki_edge', via: 'tenant-router' }],
      },
      {
        name: 'a target a node of each depends on is a shared dependency',
        signal: aboutNodes('red-worker', 'report-cache'),
        member: aboutNodes('blue-worker'),
        edges: [edge('red-worker', 'store'), edge('blue-worker', 'store')],
        expected: [{ eventId: 'a', relation: 'shared_dependency', via: 'store' }],
      },
      {
        name: 'a signal with nodes and a member with none are not related by their source',
        signal: aboutNodes('red-worker'),
        member: { entity: sourceEntity },
        edges: [],
        expected: [],
      },
    ])('$name', ({ signal, member, edges, expected }) => {
      expect(
        joined({
          signal: signalFor(signal),
          openEvents: [eventOf('a', [memberOf('x', member)])],
          dependencies: dependencies(edges),
        })
      ).toEqual(expected);
    });

    // A hub that fails is named by its callers, so the pair is asked about and not dropped.
    it('only asks about a single node that more services depend on than the cap allows', () => {
      expect(
        joined({
          signal: signalFor(aboutNodes('gateway')),
          openEvents: [eventOf('a', [memberOf('x', { nodes: ['gateway'] })])],
          dependencies: dependencies([edge('checkout', 'gateway'), edge('payment', 'gateway')]),
          settings: { ...JOIN_SETTINGS, max_shared_dependency_fan_in: 1 },
        })
      ).toEqual([{ eventId: 'a', relation: 'shared_node', via: 'gateway' }]);
    });

    // Without the whole map a hub looks unused, so the cap cannot vouch for the node.
    it.each([
      ['partial', dependencies([], { coverage: 'partial', reason: 'stale' })],
      ['unavailable', dependencies([], { coverage: 'unavailable' })],
      ['not read', undefined],
    ])('only asks about a shared node when the map is %s', (_, deps) => {
      expect(
        joined({
          signal: signalFor(aboutNodes('gateway')),
          openEvents: [eventOf('a', [memberOf('x', { nodes: ['gateway'] })])],
          dependencies: deps,
        })
      ).toEqual([{ eventId: 'a', relation: 'shared_node', via: 'gateway' }]);
    });
  });

  describe('source_wide_event', () => {
    const sourceMember = (overrides: Partial<JoinMember> = {}) =>
      memberOf('x', { entity: { type: 'source' as const, name: SOURCE }, ...overrides });

    it('matches a service signal and a member about the source itself', () => {
      expect(joined({ signal: signalFor(), openEvents: [eventOf('a', [sourceMember()])] })).toEqual(
        [{ eventId: 'a', relation: 'source_wide_event', via: SOURCE }]
      );
    });

    it('does not match a member that names nodes, which is about those nodes', () => {
      expect(
        joined({
          signal: signalFor(),
          openEvents: [eventOf('a', [sourceMember({ nodes: ['gateway'] })])],
        })
      ).toEqual([]);
    });

    it('counts from the source-wide member, so a service it absorbed does not keep it open', () => {
      const event = eventOf('a', [
        sourceMember({ last_seen: minutesAgo(90) }),
        memberOf('payment', { last_seen: minutesAgo(5) }),
      ]);
      expect(joined({ signal: signalFor(), openEvents: [event] })).toEqual([]);
    });

    it('reports the most recent source-wide member when several match', () => {
      const event = eventOf('a', [
        sourceMember({ last_seen: minutesAgo(50) }),
        sourceMember({ last_seen: minutesAgo(2) }),
      ]);
      const [candidate] = scoreJoinCandidates({
        signal: signalFor(),
        openEvents: [event],
      }).candidates;
      expect(candidate).toMatchObject({ relation: 'source_wide_event', minutes_apart: 2 });
    });

    it('drops a stale source-wide match and keeps a same entity match on the same event', () => {
      const event = eventOf('a', [
        sourceMember({ last_seen: minutesAgo(90) }),
        memberOf('checkout', { last_seen: minutesAgo(4) }),
      ]);
      const [candidate] = scoreJoinCandidates({
        signal: signalFor(),
        openEvents: [event],
      }).candidates;
      expect(candidate).toMatchObject({
        relation: 'same_entity',
        via: 'checkout',
        minutes_apart: 4,
      });
      expect(candidate.reasons[0]).not.toContain('about the source itself');
    });

    it('takes minutes apart, via and reason from the one relation it reports', () => {
      const event = eventOf('a', [
        sourceMember({ last_seen: minutesAgo(10) }),
        memberOf('payment', { last_seen: minutesAgo(2) }),
      ]);
      const [candidate] = scoreJoinCandidates({
        signal: signalFor(),
        openEvents: [event],
      }).candidates;
      expect(candidate).toMatchObject({
        relation: 'source_wide_event',
        via: SOURCE,
        minutes_apart: 10,
      });
      expect(candidate.reasons[0]).toContain('about the source itself');
    });
  });

  describe('same_source', () => {
    const sourceEntity = { type: 'source' as const, name: SOURCE };

    it('matches when the signal and a member are both about the source', () => {
      expect(
        joined({
          signal: signalFor({ entity: sourceEntity }),
          openEvents: [eventOf('a', [memberOf('x', { entity: sourceEntity })])],
        })
      ).toEqual([{ eventId: 'a', relation: 'same_source', via: SOURCE }]);
    });

    // source_wide_event is one way: only a service signal joins a source-wide member, not the reverse.
    it('does not match a source-level signal with a service member', () => {
      expect(
        joined({
          signal: signalFor({ entity: sourceEntity }),
          openEvents: [eventOf('a', [memberOf('checkout')])],
        })
      ).toEqual([]);
    });

    it('is off when its window is 0', () => {
      expect(
        joined({
          signal: signalFor({ entity: sourceEntity }),
          openEvents: [eventOf('a', [memberOf('x', { entity: sourceEntity })])],
          settings: withWindows({ same_source: 0 }),
        })
      ).toEqual([]);
    });
  });

  describe('age limit', () => {
    it.each([
      [360, 1],
      [361, 0],
    ])('an event created %s minutes ago finds %s candidates', (minutes, count) => {
      const event = eventOf('a', [memberOf('checkout')], { created_at: minutesAgo(minutes) });
      expect(eventIds({ signal: signalFor(), openEvents: [event] })).toHaveLength(count);
    });

    it('compares milliseconds, so 6h and 59s is over the limit', () => {
      const event = eventOf('a', [memberOf('checkout')], {
        created_at: minutesAgo(360) - 59_000,
      });
      expect(eventIds({ signal: signalFor(), openEvents: [event] })).toEqual([]);
    });

    it('skips an event that started after the signal bucket', () => {
      const event = eventOf('a', [memberOf('checkout')], { created_at: NOW + MINUTE_MS });
      expect(eventIds({ signal: signalFor(), openEvents: [event] })).toEqual([]);
    });

    it('counts from the start of the current episode for an event that reopened', () => {
      const old = { created_at: minutesAgo(24 * 60) };
      expect(
        eventIds({
          signal: signalFor(),
          openEvents: [
            eventOf('reopened', [memberOf('checkout')], { ...old, reopened_at: minutesAgo(5) }),
            eventOf('stale', [memberOf('checkout')], old),
          ],
        })
      ).toEqual(['reopened']);
    });
  });

  describe('order', () => {
    it('ranks a direct edge above a shared target, whatever the event order', () => {
      expect(
        eventIds({
          signal: signalFor(),
          openEvents: [
            eventOf('shared', [memberOf('search')]),
            eventOf('direct', [memberOf('payments')]),
          ],
          dependencies: dependencies([
            edge('checkout', 'redis'),
            edge('search', 'redis'),
            edge('checkout', 'payments'),
          ]),
        })
      ).toEqual(['direct', 'shared']);
    });

    it('breaks a tie by minutes apart, then member count, then event id', () => {
      expect(
        eventIds({
          signal: signalFor(),
          openEvents: [
            eventOf('d', [memberOf('checkout', { last_seen: minutesAgo(10) })]),
            eventOf('c', [memberOf('checkout', { last_seen: minutesAgo(2) })]),
            eventOf('b', [
              memberOf('checkout', { last_seen: minutesAgo(5) }),
              memberOf('other', { last_seen: minutesAgo(5) }),
            ]),
            eventOf('a', [memberOf('checkout', { last_seen: minutesAgo(5) })]),
          ],
        })
      ).toEqual(['c', 'b', 'a', 'd']);
    });

    it('keeps the gap when a member was active after the signal, and compares the window in milliseconds', () => {
      const openEvents = (lastSeen: number) => [
        eventOf('a', [memberOf('checkout', { last_seen: lastSeen })]),
      ];
      const [after] = scoreJoinCandidates({
        signal: signalFor(),
        openEvents: openEvents(NOW + 4 * MINUTE_MS),
      }).candidates;
      expect(after.minutes_apart).toBe(4);
      expect(
        eventIds({
          signal: signalFor(),
          openEvents: openEvents(minutesAgo(30) - 59_000),
          settings: withWindows({ same_entity: 30 }),
        })
      ).toEqual([]);
    });

    it('measures the window from the last activity of the members in the signal source', () => {
      const [candidate] = scoreJoinCandidates({
        signal: signalFor(),
        openEvents: [
          eventOf('a', [
            memberOf('checkout', { last_seen: minutesAgo(50) }),
            memberOf('other', { last_seen: minutesAgo(3) }),
          ]),
        ],
      }).candidates;
      expect(candidate).toMatchObject({ relation: 'same_entity', minutes_apart: 3 });
    });

    it('does not let a member of another source keep an old match inside its window', () => {
      expect(
        eventIds({
          signal: signalFor(),
          openEvents: [
            eventOf('a', [
              memberOf('checkout', { last_seen: minutesAgo(200) }),
              memberOf('search', { source_id: 'source-2', last_seen: minutesAgo(3) }),
            ]),
          ],
        })
      ).toEqual([]);
    });
  });

  describe('topology status', () => {
    it('says a signal that is not about a service has no topology relation', () => {
      expect(
        scoreJoinCandidates({
          signal: signalFor({ entity: { type: 'source', name: SOURCE } }),
          openEvents: [],
        }).topology
      ).toEqual({ status: 'not_applicable', reason: 'signal_names_no_node' });
    });

    it('says the map was not read when no dependencies are given', () => {
      expect(scoreJoinCandidates({ signal: signalFor(), openEvents: [] }).topology).toEqual({
        status: 'not_applicable',
        reason: 'not_read',
      });
    });

    it('keeps the entity relations when the map is unavailable, and says so', () => {
      const result = scoreJoinCandidates({
        signal: signalFor(),
        openEvents: [
          eventOf('same', [memberOf('checkout')]),
          eventOf('edge', [memberOf('payments')]),
        ],
        dependencies: dependencies([edge('checkout', 'payments')], { coverage: 'unavailable' }),
      });
      expect(result.candidates.map(({ event_id: eventId }) => eventId)).toEqual(['same']);
      expect(result.topology).toEqual({ status: 'read', coverage: 'unavailable' });
    });

    it('uses a partial map and carries why it is partial and whether the service is in it', () => {
      const result = scoreJoinCandidates({
        signal: signalFor(),
        openEvents: [eventOf('edge', [memberOf('payments')])],
        dependencies: dependencies([edge('checkout', 'payments')], {
          coverage: 'partial',
          reason: 'stale',
          in_topology: true,
        }),
      });
      expect(result.candidates).toHaveLength(1);
      expect(result.topology).toEqual({
        status: 'read',
        coverage: 'partial',
        reason: 'stale',
        in_topology: true,
      });
    });
  });

  it('does not change its inputs and answers the same twice', () => {
    const params: ScoreParams = {
      signal: signalFor(),
      openEvents: [eventOf('a', [memberOf('payments')]), eventOf('b', [memberOf('checkout')])],
      dependencies: dependencies([edge('checkout', 'payments')]),
    };
    const before = JSON.stringify(params);
    const first = scoreJoinCandidates(params);
    expect(scoreJoinCandidates(params)).toEqual(first);
    expect(JSON.stringify(params)).toBe(before);
  });
});
